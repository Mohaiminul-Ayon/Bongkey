"use client";

import { FormEvent, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/Button";
import { CheckoutSteps } from "@/components/CheckoutSteps";
import { ProductVisual } from "@/components/ProductVisual";
import { PageBridge, type CheckoutControl } from "@/lib/assistant/pageBridge";
import { checkCoupon, createOrder, fetchLensPackages, fetchPaymentOptions, fetchProduct, fetchProducts, type LensPackage, type OrderPayload } from "@/lib/api";
import { useCart, type CartItem } from "@/lib/cart";
import { useCustomer } from "@/lib/customer";
import { formatPower, lensPayload, lensPrice, lensPriceKnown, lensSummary, needsPrescription, quotedLensPrice } from "@/lib/lens";
import { acceptedPrescriptionTypes, keepPrescription, prescriptionFor, prescriptionProblem } from "@/lib/prescriptionFiles";
import { formatPrice, type Product } from "@/lib/products";
import { useShop } from "@/lib/shop";

const checkoutAttemptStorageKey = "bongkey_checkout_attempt";
let volatileCheckoutAttempt: { key: string; signature: string } | null = null;

/** fetchCartVariants reads live rows for variant cart lines, which the root-only catalog list omits; a missing variant counts as removed. */
async function fetchCartVariants(items: CartItem[]) {
  const found = await Promise.all(items.filter((item) => item.product.parentProductId).map((item) =>
    fetchProduct(item.product.slug, "reload").catch((error: unknown) => {
      if ((error as { status?: number }).status === 404) return null;
      throw error;
    })));
  return found.filter((product): product is Product => product !== null);
}

/** fetchCartLensTypes reads today's lens types for every frame that has a lens line, keyed by product slug. */
async function fetchCartLensTypes(items: CartItem[]) {
  const slugs = [...new Set(items.filter((item) => item.lens?.kind === "package").map((item) => item.product.slug))];
  const lists = await Promise.all(slugs.map((slug) => fetchLensPackages(slug)));
  return new Map<string, LensPackage[]>(slugs.map((slug, i) => [slug, lists[i]]));
}

/** validBangladeshMobile mirrors the server check: 01, an operator digit 3-9 and 8 digits, with an optional +88 / 88. */
function validBangladeshMobile(value: string) {
  return /^(?:88)?01[3-9]\d{8}$/.test(value.replace(/\D/g, ""));
}

/** checkoutIdempotencyKey reuses a pending key only while the business payload is unchanged; the fill time and the
 * hidden bot field are not part of the order. */
function checkoutIdempotencyKey(payload: OrderPayload) {
  const { fill_ms: _fillMs, website: _website, ...stablePayload } = payload;
  const signature = JSON.stringify(stablePayload);
  try {
    const saved = JSON.parse(sessionStorage.getItem(checkoutAttemptStorageKey) ?? "null") as { key?: string; signature?: string } | null;
    if (saved?.key && saved.signature === signature) return saved.key;
  } catch {
    // Invalid or unavailable storage falls back to a fresh in-memory request key.
  }
  if (volatileCheckoutAttempt?.signature === signature) return volatileCheckoutAttempt.key;
  const key = crypto.randomUUID();
  volatileCheckoutAttempt = { key, signature };
  try {
    sessionStorage.setItem(checkoutAttemptStorageKey, JSON.stringify({ key, signature }));
  } catch {
    // The current submission remains protected even when browser storage is unavailable.
  }
  return key;
}

/** clearCheckoutAttempt ends key reuse after the server has accepted the order. */
function clearCheckoutAttempt() {
  volatileCheckoutAttempt = null;
  try {
    sessionStorage.removeItem(checkoutAttemptStorageKey);
  } catch {
    // A successful checkout does not depend on browser storage cleanup.
  }
}

/** CheckoutPage submits the cart and keeps guest order access in this browser session. */
export default function CheckoutPage() {
  const policy = useShop()?.policy;
  const router = useRouter();
  const { items, ready, subtotal, deliverySettings, refreshDeliverySettings, clearCart, refreshProducts } = useCart();
  const [district, setDistrict] = useState("");
  const deliveryFee = deliverySettings && district ? (district === "Dhaka" ? deliverySettings.delivery_fee : deliverySettings.outside_dhaka_fee) : null;
  // coupon is the code the server accepted for this bag's subtotal; the order is priced again when it is placed.
  const [coupon, setCoupon] = useState<{ code: string; discount: number } | null>(null);
  const [couponNote, setCouponNote] = useState("");
  const discount = coupon?.discount ?? 0;
  const total = deliveryFee === null ? null : subtotal - discount + deliveryFee;
  const [priceCheck, setPriceCheck] = useState<"checking" | "ready" | "failed">("checking");
  const [priceChanges, setPriceChanges] = useState<string[]>([]);
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  // Counts failed submits, so the same message shown twice still scrolls into view.
  const [failures, setFailures] = useState(0);
  // The phone's Place order bar sits at the bottom, so bring each failure's message into view.
  useEffect(() => {
    if (failures) errorRef.current?.scrollIntoView({ block: "center" });
  }, [failures]);
  const [placedOrderNumber, setPlacedOrderNumber] = useState("");
  const [placedOrderId, setPlacedOrderId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState("");
  const { customer } = useCustomer();
  // A signed-in customer's profile fills the contact fields; they can still change them for this order.
  useEffect(() => {
    if (customer) setEmail((current) => current || customer.email);
  }, [customer]);
  // When the form appeared; the server treats a form sent within 3 seconds as a possible bot sign.
  const [formShownAt] = useState(() => Date.now());
  const [bkashOn, setBkashOn] = useState(false);
  const [payWith, setPayWith] = useState<"cash_on_delivery" | "bkash">("cash_on_delivery");
  // Prescription files stay in this tab's memory (picked here or in the lens panel) and are sent only with the
  // order; the counter re-renders after a change because the files live outside React state.
  const [, setPrescriptionChanges] = useState(0);
  const fileFor = (item: CartItem) => prescriptionFor(item.product.slug, item.lens);
  const hasLens = items.some((item) => item.lens);
  const pricePending = items.some((item) => item.lens && !lensPriceKnown(item.lens));
  // Lens-code lines were agreed with our team before ordering, so there is no prescription left to check.
  const lensAgreed = hasLens && items.every((item) => !item.lens || item.lens.kind === "custom");
  // Mirrors the server's fixed rule: any lens in the bag means the full total first. A cash-on-delivery frame
  // order pays the delivery charge first, only while bKash is on, because the customer needs a way to pay it.
  const codDueNow = deliveryFee === null || !bkashOn ? 0 : deliveryFee;

  /** checkCurrentPrices replaces saved cart prices with the live catalog so the shown total matches what the server charges. */
  async function checkCurrentPrices() {
    setPriceCheck("checking");
    try {
      // Prices and delivery charges are confirmed together so the summary matches what the server will accept.
      const [products, variants, lensTypes] = await Promise.all([fetchProducts({}, "reload"), fetchCartVariants(items), fetchCartLensTypes(items), refreshDeliverySettings()]);
      setPriceChanges(refreshProducts([...products, ...variants], lensTypes));
      setPriceCheck("ready");
    } catch {
      setPriceCheck("failed");
    }
  }

  useEffect(() => {
    // If this fails, only cash on delivery is offered; the server refuses bKash while it is off anyway.
    fetchPaymentOptions().then((options) => setBkashOn(options.bkash)).catch(() => setBkashOn(false));
  }, []);

  // A lens from a lens code is already a special price, so the server leaves it out of the coupon; so does the preview.
  const couponSubtotal = subtotal - items.reduce((sum, item) => sum + quotedLensPrice(item.lens) * item.quantity, 0);

  /** applyCoupon asks the server for a code's discount on the bag total without quoted lenses; a refusal removes the coupon. */
  async function applyCoupon(code: string) {
    try {
      setCoupon(await checkCoupon(code, couponSubtotal));
      setCouponNote("");
      return true;
    } catch (err) {
      setCoupon(null);
      setCouponNote(err instanceof Error ? err.message : "Could not check this coupon.");
      return false;
    }
  }

  // A percentage or a minimum order depends on the subtotal, so a changed bag re-checks the applied coupon.
  useEffect(() => {
    if (coupon) void applyCoupon(coupon.code);
    // Only the coupon's subtotal matters; applyCoupon itself updates the coupon.
  }, [couponSubtotal]);

  useEffect(() => {
    if (ready) void checkCurrentPrices();
    // Run once after the saved cart loads; later cart edits already use refreshed products.
  }, [ready]);

  /** choosePrescription keeps one file per line after a quick size check; the server checks the content again. */
  function choosePrescription(item: CartItem, file: File | undefined) {
    const problem = file ? prescriptionProblem(file) : "";
    setError(problem);
    if (problem || !item.lens) return;
    keepPrescription(item.product.slug, item.lens, file);
    setPrescriptionChanges((count) => count + 1);
    if (file) bridge?.notify(`The customer attached a prescription file named "${file.name}" for ${item.product.name} at checkout.`);
  }

  /** showError shows a submit failure and scrolls it into view. */
  function showError(message: string) {
    setError(message);
    setFailures((count) => count + 1);
  }

  /** submitOrder stores the returned token only after the server accepts the order. */
  async function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (items.length === 0) {
      showError("Your cart is empty.");
      return;
    }
    if (priceCheck !== "ready") {
      showError("Current prices are not confirmed yet. Please wait or retry the price check.");
      return;
    }
    if (items.some((item) => !Number.isSafeInteger(item.product.id) || (item.product.id ?? 0) <= 0)) {
      showError("An item in your cart is no longer available. Remove it and add it again from the shop.");
      return;
    }
    if (items.some((item) => needsPrescription(item.lens) && !fileFor(item))) {
      showError("Upload a prescription for each pair with power.");
      return;
    }
    const form = new FormData(event.currentTarget);
    if (!validBangladeshMobile(String(form.get("phone") ?? ""))) {
      showError("Enter a Bangladesh mobile number like 01712345678.");
      return;
    }
    if (deliveryFee === null || !deliverySettings?.districts.includes(district)) {
      showError("Select a Bangladesh district and confirm the delivery charge before ordering.");
      return;
    }
    setLoading(true);
    try {
      const payload: OrderPayload = {
        customer_name: String(form.get("name") ?? ""),
        customer_phone: String(form.get("phone") ?? ""),
        customer_email: email.trim(),
        shipping_address: String(form.get("address") ?? ""),
        city: district,
        delivery_note: String(form.get("note") ?? ""),
        expected_delivery_fee: deliveryFee,
        ...(hasLens ? {} : { payment_method: bkashOn ? payWith : "cash_on_delivery" }),
        ...(coupon ? { coupon_code: coupon.code, expected_discount: coupon.discount } : {}),
        items: items.map((item) => ({
          product_id: item.product.id!,
          quantity: item.quantity,
          lens_option: item.lens ? "" : item.lensOption,
          ...lensPayload(item.lens),
        })),
        website: String(form.get("bk_extra_url") ?? ""),
        fill_ms: Date.now() - formShownAt,
      };
      const files = new Map<number, File>();
      items.forEach((item, index) => {
        const file = fileFor(item);
        if (file && item.lens) files.set(index, file);
      });
      const order = await createOrder(payload, checkoutIdempotencyKey(payload), files);
      clearCheckoutAttempt();
      try {
        // Keep guest order access in this browser alongside verified-email recovery.
        sessionStorage.removeItem("bongkey_last_order");
        sessionStorage.setItem(`bongkey_order_access_${order.id}`, order.guest_access_token);
      } catch {
        clearCart();
        setPlacedOrderNumber(order.order_number);
        setPlacedOrderId(order.id);
        return;
      }
      clearCart();
      router.push(`/order-success/${order.id}`);
    } catch (err) {
      void refreshDeliverySettings().catch(() => undefined);
      // The coupon changed since "Apply" (new discount, expired, used up): show its current state before a retry.
      // Prices are refreshed too: a changed price moves the subtotal, and the subtotal effect re-checks with it.
      if (coupon && (err as { couponChanged?: boolean }).couponChanged) {
        void checkCurrentPrices();
        void applyCoupon(coupon.code);
      }
      showError(err instanceof Error ? err.message : "Could not place your order. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  const needsFiles = items.some((item) => needsPrescription(item.lens));

  // The shop assistant reads the form and makes the choices a voice can make safely (district, payment, coupon), through
  // the same state as the customer's taps. It reports personal fields only as filled or not, and never submits.
  const bridge = useContext(PageBridge);
  const formRef = useRef<HTMLFormElement>(null);
  const field = (name: string) => (formRef.current?.elements.namedItem(name) as HTMLInputElement | null)?.value.trim() ?? "";
  const control: CheckoutControl = {
    read: () => {
      const phone = field("phone");
      const filesMissing = items.filter((item) => needsPrescription(item.lens) && !fileFor(item)).map((item) => item.product.name);
      const filled = { name: field("name").length > 0, phone: phone.length > 0, phone_valid: validBangladeshMobile(phone), email: email.trim().length > 0, address: field("address").length > 0 };
      const missing = [
        ...(filled.name ? [] : ["name"]), ...(filled.phone_valid ? [] : [filled.phone ? "a valid phone number" : "phone"]),
        ...(filled.address ? [] : ["address"]), ...(district ? [] : ["district"]),
        ...filesMissing.map((name) => `prescription for ${name}`),
        ...(priceCheck === "ready" ? [] : ["current prices (still checking)"]),
      ];
      return {
        filled, district: district || undefined, subtotal, discount, delivery_fee: deliveryFee ?? undefined, total: total ?? undefined,
        coupon: coupon?.code, coupon_note: couponNote || undefined,
        payment: { method: hasLens || !bkashOn ? (hasLens ? "bkash" : "cash_on_delivery") : payWith, bkash_available: bkashOn, lens_order: hasLens, pay_first: hasLens ? total ?? undefined : codDueNow || undefined },
        prescriptions_missing: filesMissing, prices: priceCheck, missing, error: error || undefined,
      };
    },
    setDistrict: (name) => {
      const wanted = name.toLowerCase().replace(/[^a-z]/g, "");
      const districts = deliverySettings?.districts ?? [];
      const found = districts.find((item) => item.toLowerCase().replace(/[^a-z]/g, "") === wanted);
      if (!found) {
        const near = districts.filter((item) => item.toLowerCase().startsWith(wanted.slice(0, 3)));
        return `No district named ${name}.${near.length ? ` Similar: ${near.slice(0, 5).join(", ")}.` : ""} Ask the customer again.`;
      }
      setDistrict(found);
      return null;
    },
    choosePayment: (method) => {
      if (hasLens) return "Orders with lenses are paid in full by bKash before we make them; there is no choice to make.";
      if (method === "bkash" && !bkashOn) return "bKash is off right now; cash on delivery is the way to pay.";
      setPayWith(method);
      return null;
    },
    applyCoupon: async (code) => (code.trim() ? ((await applyCoupon(code.trim())) ? null : "The coupon was not accepted; the reason is on the page.") : "Say the coupon code."),
    showField: (target) => {
      const form = formRef.current;
      const visible = (element: Element | null | undefined) => (element instanceof HTMLElement && element.offsetParent !== null ? element : null);
      const element =
        target === "district" ? form?.elements.namedItem("city")
        : target === "prescription" ? form?.querySelector("#checkout-prescriptions")
        : target === "coupon" ? form?.querySelector("#coupon-code") ?? form?.querySelector("#checkout-payment")
        : target === "payment" ? form?.querySelector("#checkout-payment")
        : target === "order_button" ? [...document.querySelectorAll('button[type="submit"]')].map(visible).find(Boolean)
        : form?.elements.namedItem(target);
      if (!(element instanceof HTMLElement)) return `There is no ${target} on this checkout.`;
      element.scrollIntoView({ behavior: "smooth", block: "center" });
      // Focus only text boxes, so the phone keyboard opens where the customer types; never press Place order.
      if (element.matches("input, textarea, select")) element.focus({ preventScroll: true });
      return null;
    },
  };
  // Refreshed every render so the assistant always reads the current form; cleared when checkout closes.
  useEffect(() => { if (bridge) bridge.checkout.current = control; });
  useEffect(() => () => { if (bridge) bridge.checkout.current = null; }, [bridge]);
  const totalLabel = total === null ? "Select district" : formatPrice(total);
  const fieldClass = "rounded-md border border-neutral-300 px-4 py-3 font-normal outline-none focus:border-[#173c34]";

  return (
    <section className="store-flow mx-auto max-w-6xl px-4 pt-8 md:px-6 lg:pb-12">
      <CheckoutSteps current={2} />
      <h1>Checkout</h1>

      {priceCheck === "checking" ? <p role="status" className="mt-3 text-sm text-neutral-600">Checking current prices...</p> : null}
      {priceCheck === "failed" ? <div role="alert" className="mt-3 rounded-md bg-red-50 p-3 text-sm font-bold text-red-700">Could not confirm current prices. <button type="button" onClick={() => void checkCurrentPrices()} className="underline">Try again</button></div> : null}
      {priceChanges.length > 0 ? (
        <div role="alert" className="mt-3 rounded-md bg-amber-50 p-3 text-sm font-semibold text-[#7b531c]">
          <p>Your bag was updated. Please review the new total before placing the order.</p>
          <ul className="mt-1 list-disc pl-5">{priceChanges.map((change) => <li key={change}>{change}</li>)}</ul>
        </div>
      ) : null}

      {/* On phones the summary sits above the form, folded, so the total is visible before typing. */}
      <details className="order-side mt-5 lg:hidden">
        <summary className="flex cursor-pointer items-center justify-between gap-3 p-4 text-sm font-semibold">
          <span>Order summary ({items.length} {items.length === 1 ? "item" : "items"})</span><span>{total === null ? `${formatPrice(subtotal)} + delivery` : totalLabel}</span>
        </summary>
        <div className="border-t border-[var(--border)] p-4"><OrderSummary items={items} subtotal={subtotal} coupon={coupon} deliveryFee={deliveryFee} total={total} pricePending={pricePending} /></div>
      </details>

      <div className="mt-6 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-14">
        <form ref={formRef} id="checkout-form" className="grid content-start gap-8" onSubmit={submitOrder}>
          {error ? <p ref={errorRef} role="alert" className="rounded-md bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}
          {placedOrderNumber ? <p role="status" className="rounded-md bg-amber-50 p-3 text-sm font-bold text-[#7b531c]">Order {placedOrderNumber} was placed, but this browser could not save access. <a className="underline" href="/track">Track it with your order number and phone</a>.</p> : null}
          {/* Hidden from people, screen readers and autofill; bots that fill every field reveal themselves. */}
          <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
            <label>Leave this empty<input name="bk_extra_url" type="text" tabIndex={-1} autoComplete="off" defaultValue="" /></label>
          </div>

          <CheckoutSection number={1} title="Contact">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-2 text-sm font-black">Name<input key={`name-${customer?.name ?? ""}`} name="name" required defaultValue={customer?.name} autoComplete="name" className={fieldClass} placeholder="Your full name" /></label>
              <label className="grid gap-2 text-sm font-black">Phone<input key={`phone-${customer?.phone ?? ""}`} name="phone" required defaultValue={customer?.phone} autoComplete="tel" inputMode="tel" className={fieldClass} placeholder="01XXXXXXXXX" /></label>
            </div>
            <label className="grid gap-2 text-sm font-black">Email (optional)<input name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" className={fieldClass} placeholder="you@example.com" /></label>
            <p className="-mt-2 text-sm text-neutral-600">We email your order number here, and your invoice after we confirm the order by phone. No email? Leave it empty; we call your phone.</p>
          </CheckoutSection>

          <CheckoutSection number={2} title="Delivery">
            <label className="grid gap-2 text-sm font-black">Address<textarea name="address" required autoComplete="street-address" className={`${fieldClass} min-h-24`} placeholder="House, road, area, landmark" /></label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-2 text-sm font-black">District<select name="city" required value={district} onChange={(event) => setDistrict(event.target.value)} className={fieldClass}><option value="">Select district</option>{deliverySettings?.districts.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
              <p className="self-end pb-3 text-sm text-neutral-600">{deliveryFee === null ? (deliverySettings ? `Dhaka ${formatPrice(deliverySettings.delivery_fee)}, outside Dhaka ${formatPrice(deliverySettings.outside_dhaka_fee)}` : "") : `Delivery: ${formatPrice(deliveryFee)}`}</p>
            </div>
            <label className="grid gap-2 text-sm font-black">Delivery note (optional)<input name="note" className={fieldClass} placeholder="Preferred delivery time or special instruction" /></label>
          </CheckoutSection>

          {needsFiles ? (
            <CheckoutSection id="checkout-prescriptions" number={3} title="Prescriptions">
              <p className="-mt-1 text-sm text-neutral-600">Upload one file for each item below: a PDF or a clear photo, up to 5 MB.</p>
              {items.filter((item) => needsPrescription(item.lens)).map((item) => (
                <PrescriptionCard key={item.lineId} item={item} file={fileFor(item)} onChoose={(file) => choosePrescription(item, file)} />
              ))}
            </CheckoutSection>
          ) : null}

          <CheckoutSection id="checkout-payment" number={needsFiles ? 4 : 3} title="Payment">
            <CouponField coupon={coupon} note={couponNote} onApply={applyCoupon} onRemove={() => { setCoupon(null); setCouponNote(""); }} />
            {hasLens ? (
              <div className="grid gap-2 rounded-md border border-[var(--border)] p-4 text-sm leading-6">
                <p className="font-black">bKash before we make your lenses (no cash on delivery)</p>
                {total !== null ? <p className="font-bold">{pricePending ? "Estimated: " : ""}Pay the full {formatPrice(total)} by bKash in one transfer.</p> : null}
                <p>{lensAgreed ? "Your lens is already agreed. Pay by bKash on the order page and we start making it." : <>We check your prescription{pricePending ? " and confirm the final lens price by phone" : ""}. Then you pay by bKash on the order page. Nothing is made before that.</>}</p>
                <p className="text-neutral-600">Glasses with lenses are made for you, so they can&apos;t be exchanged. If the power does not match your prescription, tell us{policy?.problem_days ? ` within ${policy.problem_days} days of delivery` : ""} and we remake them free.</p>
              </div>
            ) : (
              <fieldset className="grid gap-3">
                <legend className="sr-only">Payment method</legend>
                <label className={`flex items-start gap-3 rounded-md border p-4 text-sm ${!bkashOn || payWith === "cash_on_delivery" ? "border-[var(--foreground)]" : "border-[var(--border)]"}`}>
                  <input type="radio" name="pay_with" className="mt-1" checked={!bkashOn || payWith === "cash_on_delivery"} onChange={() => setPayWith("cash_on_delivery")} />
                  <span><strong>Cash on delivery</strong><span className="block text-neutral-600">{codDueNow > 0 && total !== null
                    ? <>First pay {formatPrice(codDueNow)} (delivery charge) by bKash on the next page; we confirm the order after that. Pay {formatPrice(total - codDueNow)} when you receive it.</>
                    : codDueNow > 0 ? "First pay the delivery charge by bKash on the next page, the rest when you receive it." : "Pay when you receive the order."}</span></span>
                </label>
                {bkashOn ? (
                  <label className={`flex items-start gap-3 rounded-md border p-4 text-sm ${payWith === "bkash" ? "border-[var(--foreground)]" : "border-[var(--border)]"}`}>
                    <input type="radio" name="pay_with" className="mt-1" checked={payWith === "bkash"} onChange={() => setPayWith("bkash")} />
                    <span><strong>bKash now</strong><span className="block text-neutral-600">Send the total by bKash on the next page. We ship after we check your payment.</span></span>
                  </label>
                ) : null}
              </fieldset>
            )}
          </CheckoutSection>

          <p className="text-xs text-neutral-600">By placing this order you accept our <Link href="/return-policy" className="font-bold underline">return &amp; exchange policy</Link>. We may call to confirm your order before dispatch.</p>
          {/* Wide screens only; the wrapper hides it, because .site-button's display would override a hidden class. */}
          {!placedOrderNumber ? <div className="hidden lg:block"><Button className="w-full" variant="now" type="submit" disabled={loading || deliveryFee === null || priceCheck !== "ready"}>{loading ? "Placing order..." : deliveryFee === null ? "Select district to continue" : `Place order · ${totalLabel}`}</Button></div> : null}
        </form>

        <aside className="order-side hidden content-start gap-4 p-6 lg:sticky lg:top-24 lg:grid">
          <h2 className="text-lg font-semibold">Order summary</h2>
          <OrderSummary items={items} subtotal={subtotal} coupon={coupon} deliveryFee={deliveryFee} total={total} pricePending={pricePending} />
        </aside>
      </div>

      {/* Phones: the button follows the reader to the end of the checkout section and stops before the footer. */}
      {!placedOrderNumber ? (
        <div className="order-bar sticky bottom-0 z-30 mt-8 border-t border-[var(--border)] bg-[var(--background)] py-3 lg:hidden">
          {/* A plain button: it sits outside the form and submits it through the form attribute. */}
          <button className="site-button button-now w-full" type="submit" form="checkout-form" disabled={loading || deliveryFee === null || priceCheck !== "ready"}>
            {loading ? "Placing order..." : deliveryFee === null ? "Select district to continue" : `Place order · ${totalLabel}`}
          </button>
        </div>
      ) : <div className="h-8 lg:hidden" />}
    </section>
  );
}

/** CheckoutSection is one numbered part of the checkout form (contact, delivery, prescriptions, payment). */
function CheckoutSection({ id, number, title, children }: { id?: string; number: number; title: string; children: React.ReactNode }) {
  return (
    <fieldset id={id} className="grid gap-4">
      <legend className="mb-4 flex items-center gap-3 text-lg font-semibold">
        <span aria-hidden="true" className="grid size-8 place-items-center rounded-full bg-[var(--pop)] text-base text-[var(--on-pop)]">{number}</span>{title}
      </legend>
      {children}
    </fieldset>
  );
}

type OrderSummaryProps = { items: CartItem[]; subtotal: number; coupon: { code: string; discount: number } | null; deliveryFee: number | null; total: number | null; pricePending: boolean };

/** OrderSummary lists the bag with photos and the totals; shown in the side column on wide screens and folded on phones. */
function OrderSummary({ items, subtotal, coupon, deliveryFee, total, pricePending }: OrderSummaryProps) {
  return (
    <div className="grid gap-4 text-sm">
      {items.length === 0 ? <p className="text-neutral-600">Your bag is empty.</p> : items.map((item) => (
        <div key={item.lineId} className="grid grid-cols-[72px_minmax(0,1fr)_auto] items-start gap-3">
          <div className="relative"><ProductVisual product={item.product} />
            <span className="absolute -right-2 -top-2 grid size-5 place-items-center rounded-full bg-[var(--foreground)] text-[11px] text-[var(--inverse)]">{item.quantity}</span></div>
          <div className="min-w-0">
            <p className="font-semibold">{item.product.name}</p>
            <p className="text-neutral-500">{[item.product.color, item.product.size].filter(Boolean).join(" · ")} · {lensSummary(item.lens)}</p>
            {item.lens && !lensPriceKnown(item.lens) ? <p className="text-[#7b531c]">Lens price confirmed after prescription check</p> : null}
          </div>
          <p className="font-semibold">{formatPrice((item.product.price + lensPrice(item.lens)) * item.quantity)}</p>
        </div>
      ))}
      <div className="grid gap-2 border-t border-[var(--border)] pt-4">
        <div className="flex justify-between"><span className="text-neutral-600">Subtotal</span><span className="font-semibold">{formatPrice(subtotal)}</span></div>
        {coupon ? <div className="flex justify-between text-green-800"><span>Coupon {coupon.code}</span><span className="font-semibold">−{formatPrice(coupon.discount)}</span></div> : null}
        <div className="flex justify-between"><span className="text-neutral-600">Delivery</span><span className="font-semibold">{deliveryFee === null ? "Select district" : formatPrice(deliveryFee)}</span></div>
        <div className="flex justify-between text-lg"><span className="font-semibold">{pricePending ? "Estimated total" : "Total"}</span><span className="font-semibold">{total === null ? "—" : formatPrice(total)}</span></div>
        {pricePending ? <p className="text-[#7b531c]">The final total is confirmed by phone before you pay.</p> : null}
      </div>
    </div>
  );
}

type CouponFieldProps = { coupon: { code: string; discount: number } | null; note: string; onApply: (code: string) => Promise<boolean>; onRemove: () => void };

/** CouponField applies one coupon code. It sits inside the order form, so Enter applies the code instead of placing the order. */
function CouponField({ coupon, note, onApply, onRemove }: CouponFieldProps) {
  const [code, setCode] = useState("");
  const [checking, setChecking] = useState(false);
  async function apply() {
    if (!code.trim() || checking) return;
    setChecking(true);
    if (await onApply(code)) setCode("");
    setChecking(false);
  }
  if (coupon) {
    return (
      <p role="status" className="flex items-center justify-between gap-3 rounded-md bg-green-50 p-3 text-sm text-green-800">
        <span><strong>{coupon.code}</strong> applied: {formatPrice(coupon.discount)} off</span>
        <button type="button" onClick={onRemove} className="inline-flex min-h-11 items-center font-bold underline">Remove</button>
      </p>
    );
  }
  return (
    <div className="grid gap-2">
      <label htmlFor="coupon-code" className="text-sm font-black">Coupon code (optional)</label>
      <div className="flex gap-2">
        <input id="coupon-code" value={code} onChange={(event) => setCode(event.target.value)} autoComplete="off" autoCapitalize="characters"
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void apply(); } }}
          aria-describedby={note ? "coupon-note" : undefined}
          className="min-w-0 flex-1 rounded-md border border-neutral-300 px-4 py-3 uppercase outline-none focus:border-[#173c34]" placeholder="Your code" />
        <button type="button" onClick={() => void apply()} disabled={!code.trim() || checking} className="site-button button-secondary shrink-0">{checking ? "Checking..." : "Apply"}</button>
      </div>
      {note ? <p id="coupon-note" role="alert" className="text-sm font-semibold text-red-700">{note}</p> : null}
    </div>
  );
}

type PrescriptionCardProps = { item: CartItem; file?: File; onChoose: (file: File | undefined) => void };

/** PrescriptionCard shows one lens line's frame, lens and powers, and a clear upload box that names the chosen file. */
function PrescriptionCard({ item, file, onChoose }: PrescriptionCardProps) {
  const lens = item.lens;
  const required = needsPrescription(lens);
  const eye = (sph: number | null) => (sph === null ? "not sure" : formatPower(sph));
  return (
    <div className="rounded-lg border border-black/10 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-black">{item.product.name}</p>
          <p className="mt-1 text-sm text-neutral-600">{lens?.kind === "package" ? lens.name : ""}</p>
        </div>
        {item.quantity > 1 ? <span className="shrink-0 rounded-full bg-neutral-100 px-3 py-1 text-xs font-black">{item.quantity} pairs</span> : null}
      </div>
      {lens?.kind === "package" && lens.power === "with_power" ? (
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          <span className="rounded-md bg-neutral-100 px-2 py-1"><span className="text-neutral-500">Right</span> <strong>{eye(lens.sphRight)}</strong></span>
          <span className="rounded-md bg-neutral-100 px-2 py-1"><span className="text-neutral-500">Left</span> <strong>{eye(lens.sphLeft)}</strong></span>
        </div>
      ) : null}
      <label className={`mt-3 flex cursor-pointer items-center justify-between gap-3 rounded-md border-2 border-dashed px-4 py-3 text-sm focus-within:ring-2 focus-within:ring-[#173c34] ${file ? "border-green-600 bg-green-50" : "border-neutral-300 hover:border-[#173c34]"}`}>
        <span className="min-w-0">
          {file ? <span className="block truncate font-black text-green-800">✓ {file.name}</span> : <span className="block font-black">Upload prescription <span className={required ? "text-red-700" : "font-semibold text-neutral-500"}>{required ? "(required)" : "(optional)"}</span></span>}
          {item.quantity > 1 ? <span className="block text-neutral-600">One file covers all {item.quantity} pairs.</span> : null}
        </span>
        <span className="shrink-0 rounded-md border border-neutral-300 bg-white px-3 py-1 font-bold">{file ? "Change" : "Choose file"}</span>
        <input type="file" className="sr-only" accept={acceptedPrescriptionTypes} required={required && !file} onChange={(event) => onChoose(event.target.files?.[0])} />
      </label>
    </div>
  );
}
