"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useRef, useState } from "react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { orderSourceLabel } from "@/components/OrderSource";
import { orderStatusLabel } from "@/components/OrderStatusActions";
import { adminRequest, checkCoupon, createStaffOrder, fetchDeliverySettings, fetchPaymentOptions, submitPayment, type ApiProduct, type DeliverySettings, type StaffOrder } from "@/lib/api";
import { formatPrice } from "@/lib/products";

const inputClass = "w-full rounded-md border border-neutral-300 px-3 py-2 font-normal";
const labelClass = "grid content-start gap-1 text-sm font-bold";

// staffDiscountPercent only guides the form; the server enforces the same limit on its own prices.
const staffDiscountPercent = 10;

// openStatuses are orders still on their way; a second order from the same phone may be the same purchase.
const openStatuses = ["pending", "confirmed", "preparing", "shipped", "delivery_failed"];

type Line = { product: ApiProduct; quantity: number };
type OpenOrder = { id: number; order_number: string; order_status: string };

// NewOrderPage mounts the form only after AdminGuard accepts the session, because it loads private data.
export default function NewOrderPage() {
  return <AdminGuard><NewOrderForm /></AdminGuard>;
}

/** NewOrderForm types in an order agreed by chat or phone. Prices come from the shop; staff may only take a discount off. */
function NewOrderForm() {
  const router = useRouter();
  const [products, setProducts] = useState<ApiProduct[]>([]);
  const [settings, setSettings] = useState<DeliverySettings | null>(null);
  const [bkashOn, setBkashOn] = useState(false);
  const [search, setSearch] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [city, setCity] = useState("");
  const [payWith, setPayWith] = useState<StaffOrder["payment_method"]>("cash_on_delivery");
  const [discount, setDiscount] = useState(0);
  const [code, setCode] = useState("");
  const [coupon, setCoupon] = useState<{ code: string; discount: number } | null>(null);
  const [openOrders, setOpenOrders] = useState<OpenOrder[]>([]);
  const [unpaidOrder, setUnpaidOrder] = useState<{ id: number; order_number: string; problem: string } | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // One key per attempt: pressing again after a lost answer finds the saved order instead of making a second one.
  const attemptKey = useRef("");

  useEffect(() => {
    Promise.all([adminRequest<ApiProduct[]>("/api/admin/products"), fetchDeliverySettings(), fetchPaymentOptions()])
      .then(([list, delivery, options]) => { setProducts(list); setSettings(delivery); setBkashOn(options.bkash); })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load the form."));
  }, []);

  const subtotal = lines.reduce((sum, line) => sum + line.product.price * line.quantity, 0);
  const discountLimit = Math.floor(subtotal * staffDiscountPercent / 100);
  const off = coupon ? coupon.discount : discount;
  const fee = settings && city ? (city === "Dhaka" ? settings.delivery_fee : settings.outside_dhaka_fee) : null;
  const total = fee === null ? null : subtotal - off + fee;
  const payFirst = total === null || fee === null || !bkashOn ? null : payWith === "bkash" ? total : fee;

  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length === 0 ? [] : products.filter((product) => product.is_active && product.stock_quantity > 0
    && !lines.some((line) => line.product.id === product.id)
    && words.every((word) => `${product.name} ${product.sku} ${product.color}`.toLowerCase().includes(word))).slice(0, 8);

  // changeLines replaces the frames; a coupon depends on the subtotal, so it must be applied again.
  function changeLines(next: Line[]) {
    setLines(next);
    setCoupon(null);
  }

  // applyCoupon asks the server for the code's discount on these frames.
  async function applyCoupon() {
    setError("");
    try {
      setCoupon(await checkCoupon(code, subtotal));
      setDiscount(0);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not check the coupon.");
    }
  }

  // findOpenOrders warns about an order this customer already has. It never blocks: people do buy twice.
  async function findOpenOrders(phone: string) {
    const digits = phone.replace(/\D/g, "").slice(-11);
    setOpenOrders([]);
    if (digits.length !== 11) return;
    try {
      const found = await adminRequest<OpenOrder[]>(`/api/admin/orders?search=${digits}`);
      setOpenOrders(found.filter((order) => openStatuses.includes(order.order_status)));
    } catch {
      // The warning is a help only; the order can be saved without it.
    }
  }

  // submit saves the order, then hands in the bKash payment when the customer already sent it.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    if (lines.length === 0 || fee === null) {
      setError("Add at least one frame and choose the district.");
      return;
    }
    setSaving(true);
    setError("");
    attemptKey.current ||= crypto.randomUUID();
    try {
      const order = await createStaffOrder({
        source: text("source") as StaffOrder["source"],
        customer_name: text("name"), customer_phone: text("phone"), shipping_address: text("address"), city, delivery_note: text("note"),
        expected_delivery_fee: fee, payment_method: payWith,
        ...(coupon ? { coupon_code: coupon.code, expected_discount: coupon.discount } : {}),
        staff_discount: coupon ? 0 : discount, discount_reason: coupon ? "" : text("reason"),
        items: lines.map((line) => ({ product_id: line.product.id, quantity: line.quantity })),
      }, attemptKey.current);
      if (text("trx") && payFirst !== null) {
        try {
          await submitPayment(String(order.id), order.guest_access_token, { trx_id: text("trx"), sender_number: text("sender") || text("phone"), amount: payWith === "bkash" ? order.total : fee });
        } catch (reason) {
          setUnpaidOrder({ id: order.id, order_number: order.order_number, problem: reason instanceof Error ? reason.message : "Could not save the payment." });
          return;
        }
      }
      router.push(`/admin/orders/${order.id}`);
    } catch (reason) {
      // An answer below 500 means nothing was saved, so the corrected form is a new attempt.
      const status = (reason as { status?: number }).status;
      if (status && status < 500) attemptKey.current = "";
      setError(reason instanceof Error ? reason.message : "Could not save the order.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mx-auto max-w-5xl px-4 py-8 md:px-6">
      <AdminNav />
      <Link className="inline-flex min-h-11 items-center text-sm font-bold text-[#173c34] underline" href="/admin/orders">← All orders</Link>
      {unpaidOrder ? (
        <div role="alert" className="mt-5 rounded-xl bg-amber-50 p-6 text-[#7b531c]">
          <p className="font-bold">Order {unpaidOrder.order_number} is saved, but its bKash payment is not: {unpaidOrder.problem}</p>
          <p className="mt-2 text-sm">Do not type the order again. Check the money in your bKash app, then open the order and press &quot;Paid another way&quot;.</p>
          <Link className="mt-3 inline-flex min-h-11 items-center font-bold underline" href={`/admin/orders/${unpaidOrder.id}`}>Open the order</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-5 grid gap-5">
          <div className="rounded-xl bg-white p-6 shadow-sm">
            <h1 className="text-3xl font-black">New order</h1>
            <p className="mt-2 text-sm text-neutral-600">For orders agreed on WhatsApp, Facebook or a call. For lenses with power, make a lens code and let the customer order on the website.</p>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className={labelClass}>Came from
                <select name="source" required defaultValue="" className={inputClass}>
                  <option value="">Choose</option>
                  {Object.entries(orderSourceLabel).filter(([value]) => value !== "website").map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className={labelClass}>Phone<input name="phone" type="tel" required maxLength={20} placeholder="01XXXXXXXXX" onBlur={(event) => void findOpenOrders(event.target.value)} className={inputClass} /></label>
              {openOrders.length > 0 ? (
                <p role="status" className="rounded-md bg-amber-50 p-3 text-sm font-bold text-[#7b531c] sm:col-span-2">
                  This phone already has an open order: {openOrders.map((order) => <Link key={order.id} className="mr-3 underline" target="_blank" href={`/admin/orders/${order.id}`}>{order.order_number} ({orderStatusLabel[order.order_status] ?? order.order_status})</Link>)} Check it is not the same purchase.
                </p>
              ) : null}
              <label className={labelClass}>Customer name<input name="name" required maxLength={120} className={inputClass} /></label>
              <label className={labelClass}>District
                <select required value={city} onChange={(event) => setCity(event.target.value)} className={inputClass}>
                  <option value="">Choose the district</option>
                  {settings?.districts.map((district) => <option key={district}>{district}</option>)}
                </select>
              </label>
              <label className={`${labelClass} sm:col-span-2`}>Address<textarea name="address" required rows={2} maxLength={500} className={inputClass} /></label>
              <label className={`${labelClass} sm:col-span-2`}>Delivery note (optional)<input name="note" maxLength={300} className={inputClass} /></label>
            </div>
          </div>

          <div className="rounded-xl bg-white p-6 shadow-sm">
            <h2 className="text-xl font-black">Frames</h2>
            <label className={`${labelClass} mt-4`}>Find a frame
              {/* Enter would otherwise submit the whole order. */}
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} placeholder="Name, colour or SKU" className={inputClass} />
            </label>
            {words.length > 0 && matches.length === 0 ? <p className="mt-2 text-sm text-neutral-600">No frame in stock matches.</p> : null}
            <ul className="mt-2 grid gap-1">
              {matches.map((product) => (
                <li key={product.id}><button type="button" onClick={() => { changeLines([...lines, { product, quantity: 1 }]); setSearch(""); }} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-md border border-neutral-200 px-3 py-2 text-left text-sm">
                  <span><strong>{product.name}</strong> · {product.color} · {product.sku}</span><span>{formatPrice(product.price)} · {product.stock_quantity} in stock</span>
                </button></li>
              ))}
            </ul>
            <div className="mt-4 grid gap-3">
              {lines.map((line) => (
                <div key={line.product.id} className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm">
                  <span><strong>{line.product.name}</strong> · {line.product.color}<br />{formatPrice(line.product.price)} each</span>
                  <span className="flex items-center gap-3">
                    <label className="flex items-center gap-2 font-bold">Pieces<input type="number" required min={1} max={line.product.stock_quantity} value={line.quantity || ""} onChange={(event) => changeLines(lines.map((item) => item.product.id === line.product.id ? { ...item, quantity: Math.max(0, Math.trunc(event.target.valueAsNumber || 0)) } : item))} className="w-20 rounded-md border border-neutral-300 px-3 py-2 font-normal" /></label>
                    <button type="button" onClick={() => changeLines(lines.filter((item) => item.product.id !== line.product.id))} className="min-h-11 px-2 font-bold text-red-700">Remove</button>
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl bg-white p-6 shadow-sm">
            <h2 className="text-xl font-black">Price and payment</h2>
            {coupon ? (
              <p className="mt-4 text-sm">Coupon <strong>{coupon.code}</strong> gives {formatPrice(coupon.discount)} off. <button type="button" onClick={() => setCoupon(null)} className="min-h-11 px-2 font-bold text-red-700">Remove</button></p>
            ) : (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <label className={labelClass}>Special discount (৳)
                  <input type="number" min={0} max={discountLimit} value={discount || ""} placeholder="0" onChange={(event) => setDiscount(Math.max(0, Math.trunc(event.target.valueAsNumber || 0)))} className={inputClass} />
                  <span className="font-normal text-neutral-600">At most {staffDiscountPercent}% of the frames: {formatPrice(discountLimit)}</span>
                </label>
                <label className={labelClass}>Reason<input name="reason" required={discount > 0} disabled={discount === 0} maxLength={200} placeholder="Bought two, old customer…" className={`${inputClass} disabled:opacity-50`} /></label>
                <div className="flex items-end gap-2 sm:col-span-2">
                  <label className={labelClass}>Or a coupon code<input value={code} onChange={(event) => setCode(event.target.value)} maxLength={20} className={inputClass} /></label>
                  <button type="button" disabled={!code.trim() || subtotal === 0} onClick={() => void applyCoupon()} className="min-h-11 rounded-md border border-neutral-300 px-4 text-sm font-bold disabled:opacity-50">Apply</button>
                </div>
              </div>
            )}
            <fieldset className="mt-5 grid gap-2 text-sm">
              <legend className="mb-1 font-bold">Payment</legend>
              <label className="flex min-h-11 items-center gap-2"><input type="radio" name="pay" checked={payWith === "cash_on_delivery"} onChange={() => setPayWith("cash_on_delivery")} />Cash on delivery{bkashOn ? ", delivery charge by bKash first" : ""}</label>
              {bkashOn ? <label className="flex min-h-11 items-center gap-2"><input type="radio" name="pay" checked={payWith === "bkash"} onChange={() => setPayWith("bkash")} />Full payment by bKash first</label> : null}
            </fieldset>
            {payFirst !== null ? (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <p className="text-sm text-neutral-600 sm:col-span-2">If the customer already sent exactly <strong>{formatPrice(payFirst)}</strong>, type it here. If not, leave it empty; they can pay from the Track page.</p>
                <label className={labelClass}>bKash TrxID (optional)<input name="trx" pattern="\s*[A-Za-z0-9]{8,12}\s*" title="8 to 12 letters and numbers" className={inputClass} /></label>
                <label className={labelClass}>Sent from number<input name="sender" type="tel" maxLength={20} placeholder="Empty means the customer's phone" className={inputClass} /></label>
              </div>
            ) : null}
            <div className="mt-5 grid gap-2 border-t pt-4">
              <p className="flex justify-between"><span>Frames</span><strong>{formatPrice(subtotal)}</strong></p>
              {off > 0 ? <p className="flex justify-between text-green-800"><span>Discount</span><strong>−{formatPrice(off)}</strong></p> : null}
              <p className="flex justify-between"><span>Delivery</span><strong>{fee === null ? "Choose the district" : formatPrice(fee)}</strong></p>
              <p className="flex justify-between border-t pt-3 text-xl"><span>Total</span><strong>{total === null ? "—" : formatPrice(total)}</strong></p>
            </div>
            {error ? <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}
            <button type="submit" disabled={saving} className="site-button button-primary mt-5 disabled:opacity-50">{saving ? "Saving…" : "Save order"}</button>
          </div>
        </form>
      )}
    </section>
  );
}
