"use client";

import { AdminGuard, OwnerOnly } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import Link from "next/link";
import { adminRequest, fetchAdminTodo, fetchAdminTotals, fetchBestSellers, fetchCategories, fetchDeliverySettings, fetchLowStock, updateDeliverySettings, type AdminTodo, type AdminTotals, type ApiProduct, type BestSellers, type LowStockItem } from "@/lib/api";
import { formatPrice } from "@/lib/products";
import { useEffect, useState } from "react";

type Counts = { products: number; categories: number };

// totalRows are the sales table rows; money rows are shown in taka, the order count as a plain number.
const totalRows: { key: keyof AdminTotals; label: string; note?: string; money?: boolean }[] = [
  { key: "orders", label: "Orders", note: "Without cancelled, returned and lost orders" },
  { key: "sales", label: "Sales", note: "Frames and lenses after coupons, without delivery", money: true },
  { key: "average", label: "Average order", money: true },
  { key: "discount", label: "Discounts given", money: true },
  { key: "delivery", label: "Delivery charges", money: true },
  { key: "received", label: "Received", note: "Confirmed bKash payments and advances", money: true },
  { key: "collected_on_delivery", label: "Cash collected on delivery", note: "Delivered orders' unpaid part", money: true },
  { key: "to_collect", label: "Still to collect", note: "Orders not delivered yet", money: true },
  { key: "refunded", label: "Refunded", note: "Through return tickets on these orders", money: true },
];

// AdminDashboardPage shows the waiting work and catalog counts; the owner also sees sales, best sellers and the delivery charges.
export default function AdminDashboardPage() {
  const [counts, setCounts] = useState<Counts | null>(null);
  const [todo, setTodo] = useState<AdminTodo | null>(null);
  const [lowStock, setLowStock] = useState<LowStockItem[] | null>(null);

  useEffect(() => {
    fetchAdminTodo().then(setTodo).catch(() => setTodo(null));
    Promise.all([adminRequest<ApiProduct[]>("/api/admin/products"), fetchCategories()])
      .then(([products, categories]) => setCounts({ products: products.length, categories: categories.length }))
      .catch(() => setCounts(null));
    // Each frame or option has its own alert level, set on its edit page.
    fetchLowStock().then(setLowStock).catch(() => setLowStock(null));
  }, []);

  return (
    <AdminGuard>
      <section className="mx-auto max-w-7xl px-4 py-8 md:px-6">
        <AdminNav />
        <div className="rounded-xl bg-white p-6 shadow-sm">
          <h1 className="text-3xl font-black">Dashboard</h1>
          <h2 className="mt-6 text-xl font-black">Waiting for you</h2>
          <div className="admin-cards mt-3">
            <Link className="admin-card" href="/admin/orders"><span>Orders to confirm</span><strong>{todo ? todo.orders_to_confirm : "–"}</strong><em>Call, check and confirm</em></Link>
            <Link className="admin-card" href="/admin/payments"><span>bKash to check</span><strong>{todo ? todo.payments_to_check : "–"}</strong><em>Match the TrxID in your bKash app</em></Link>
            <Link className="admin-card" href="/admin/callbacks"><span>Call-backs</span><strong>{todo ? todo.callbacks_open : "–"}</strong><em>Customers asking about a lens</em></Link>
            <Link className="admin-card" href="/admin/returns"><span>New returns</span><strong>{todo ? todo.returns_new : "–"}</strong><em data-alert={todo && todo.returns_overdue > 0 ? "" : undefined}>{todo && todo.returns_overdue > 0 ? `${todo.returns_overdue} overdue` : "Call and agree a solution"}</em></Link>
            {/* Delivery problems appear only while there is one, so a quiet day stays short. */}
            {todo && todo.stale_orders > 0 ? <Link className="admin-card" href="/admin/orders?queue=stale"><span>Stuck new orders</span><strong>{todo.stale_orders}</strong><em data-alert="">No answer 3 times, or older than 2 days</em></Link> : null}
            {todo && todo.out_of_stock > 0 ? <Link className="admin-card" href="/admin/orders?queue=out_of_stock"><span>Not in stock</span><strong>{todo.out_of_stock}</strong><em data-alert="">Call the customer, or send the refund</em></Link> : null}
            {todo && todo.deliveries_failed > 0 ? <Link className="admin-card" href="/admin/orders?status=delivery_failed"><span>Failed deliveries</span><strong>{todo.deliveries_failed}</strong><em data-alert="">Call, then ship again or take it back</em></Link> : null}
            {todo && todo.late_parcels > 0 ? <Link className="admin-card" href="/admin/orders?queue=late"><span>Late parcels</span><strong>{todo.late_parcels}</strong><em data-alert="">Shipped over 5 days ago, ask the courier</em></Link> : null}
            {todo && todo.courier_cash > 0 ? <OwnerOnly><Link className="admin-card" href="/admin/payments#courier-cash"><span>Cash with couriers</span><strong>{formatPrice(todo.courier_cash)}</strong><em>Record it when the courier pays</em></Link></OwnerOnly> : null}
          </div>
          <OwnerOnly><SalesReport /></OwnerOnly>
          <h2 className="mt-8 text-xl font-black">Catalog</h2>
          <div className="admin-cards mt-3">
            <Link className="admin-card" href="/admin/products"><span>Products</span><strong>{counts ? counts.products : "–"}</strong><em data-alert={lowStock && lowStock.length > 0 ? "" : undefined}>{lowStock ? `${lowStock.length} low on stock` : "Manage the catalog"}</em></Link>
            <OwnerOnly><Link className="admin-card" href="/admin/categories"><span>Categories</span><strong>{counts ? counts.categories : "–"}</strong><em>Maintain categories</em></Link></OwnerOnly>
          </div>
          {lowStock && lowStock.length > 0 ? (
            <div className="mt-8 rounded-lg border border-black/10 p-5">
              <h2 className="text-xl font-black">Low stock</h2>
              <ul className="mt-3 grid gap-2 text-sm">
                {lowStock.map((item) => (
                  <li key={item.id} className="flex flex-wrap justify-between gap-2 border-b pb-2 last:border-0">
                    <Link className="font-bold underline" href={`/admin/products/${item.id}/edit`}>{item.name} · {item.sku}{item.color ? ` · ${item.color}` : ""}{item.size ? ` · ${item.size}` : ""}</Link>
                    <span className={item.stock_quantity === 0 ? "font-black text-red-700" : "font-bold"}>{item.stock_quantity} left (alert at {item.low_stock_threshold})</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <OwnerOnly><DeliveryCharge /></OwnerOnly>
        </div>
      </section>
    </AdminGuard>
  );
}

// SalesReport shows the owner the sales table and the best sellers.
function SalesReport() {
  const [totals, setTotals] = useState<AdminTotals[] | null>(null);
  const [best, setBest] = useState<{ last_30_days: BestSellers; this_month: BestSellers } | null>(null);
  const [bestPeriod, setBestPeriod] = useState<"last_30_days" | "this_month">("last_30_days");

  useEffect(() => {
    fetchBestSellers().then(setBest).catch(() => setBest(null));
    fetchAdminTotals().then((data) => setTotals([data.today, data.last_7_days, data.this_month])).catch(() => setTotals(null));
  }, []);

  return (
    <>
      <h2 className="mt-8 text-xl font-black">Sales</h2>
      <p className="mt-1 text-sm text-neutral-600">Orders placed in each period, Bangladesh time.</p>
      <div className="mt-3 overflow-x-auto rounded-lg border border-black/10">
        <table className="w-full min-w-[520px] text-sm">
          <thead><tr className="border-b bg-[#f7f5ef] text-left"><th className="p-3"></th><th className="p-3 text-right">Today</th><th className="p-3 text-right">Last 7 days</th><th className="p-3 text-right">This month</th></tr></thead>
          <tbody>
            {totalRows.map((row) => (
              <tr key={row.key} className="border-b last:border-0">
                <th scope="row" className="p-3 text-left font-bold">{row.label}{row.note ? <span className="block text-xs font-normal text-neutral-600">{row.note}</span> : null}</th>
                {[0, 1, 2].map((period) => <td key={period} className="p-3 text-right font-bold tabular-nums">{totals ? (row.money ? formatPrice(totals[period][row.key]) : totals[period][row.key]) : "–"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-black">Best sellers</h2>
        <div className="flex gap-2" role="tablist" aria-label="Best sellers period">
          {([["last_30_days", "Last 30 days"], ["this_month", "This month"]] as const).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={bestPeriod === key} onClick={() => setBestPeriod(key)} className={`rounded-full border border-black/10 px-3 py-1 text-sm font-bold ${bestPeriod === key ? "bg-[#173c34] text-white" : ""}`}>{label}</button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-sm text-neutral-600">Top 5 by pairs sold, same orders as the sales table. Money is the frame or lens part only, before coupons.</p>
      <BestSellerLists best={best ? best[bestPeriod] : null} />
    </>
  );
}

// DeliveryCharge lets the owner change both district-derived delivery charges for new orders.
function DeliveryCharge() {
  const [deliveryFee, setDeliveryFee] = useState("");
  const [outsideDhakaFee, setOutsideDhakaFee] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchDeliverySettings()
      .then((data) => { setDeliveryFee(String(data.delivery_fee)); setOutsideDhakaFee(String(data.outside_dhaka_fee)); })
      .catch(() => setMessage("Could not load delivery charge. Reload to retry."));
  }, []);

  // saveDeliveryFee sends both validated integers to the protected admin endpoint.
  async function saveDeliveryFee() {
    const fee = Number(deliveryFee);
    const outsideFee = Number(outsideDhakaFee);
    if ([deliveryFee, outsideDhakaFee].some((value) => value.trim() === "") || [fee, outsideFee].some((value) => !Number.isSafeInteger(value) || value < 0 || value > 1000000)) {
      setMessage("Enter a whole number from 0 to 1000000.");
      return;
    }
    setBusy(true);
    try {
      const data = await updateDeliverySettings(fee, outsideFee);
      setDeliveryFee(String(data.delivery_fee));
      setOutsideDhakaFee(String(data.outside_dhaka_fee));
      setMessage("Delivery charges saved.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save delivery charge.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-8 max-w-md rounded-lg border border-black/10 p-5">
      <h2 className="text-xl font-black">Delivery charge</h2>
      <p className="mt-1 text-sm text-muted-foreground">New COD orders use Dhaka district or outside Dhaka pricing.</p>
      <div className="mt-4 grid gap-3">
        <label className="grid gap-1 text-sm font-bold">Dhaka district fee<input aria-label="Dhaka delivery charge in taka" className="w-full rounded-md border border-black/20 px-3 py-2" min="0" max="1000000" step="1" onChange={(event) => { setDeliveryFee(event.target.value); setMessage(""); }} type="number" value={deliveryFee} /></label>
        <label className="grid gap-1 text-sm font-bold">Outside Dhaka fee<input aria-label="Outside Dhaka delivery charge in taka" className="w-full rounded-md border border-black/20 px-3 py-2" min="0" max="1000000" step="1" onChange={(event) => { setOutsideDhakaFee(event.target.value); setMessage(""); }} type="number" value={outsideDhakaFee} /></label>
        <button className="rounded-md bg-[#173c34] px-4 py-2 font-black text-white disabled:opacity-50" disabled={busy || deliveryFee === "" || outsideDhakaFee === ""} onClick={saveDeliveryFee} type="button">{busy ? "Saving..." : "Save"}</button>
      </div>
      {message && <p role="status" className="mt-3 text-sm font-bold">{message}</p>}
    </div>
  );
}

// pairs writes a count with "pair" or "pairs".
function pairs(count: number) {
  return `${count} ${count === 1 ? "pair" : "pairs"}`;
}

// BestSellerLists shows the top frames and lens packages side by side, with lens codes and frame-only pairs set apart.
function BestSellerLists({ best }: { best: BestSellers | null }) {
  if (!best) return <p className="mt-3 text-sm text-neutral-600">–</p>;
  return (
    <div className="mt-3 grid gap-4 md:grid-cols-2">
      <div className="rounded-lg border border-black/10 p-4">
        <h3 className="font-black">Frames</h3>
        {best.frames.length === 0 ? <p className="mt-2 text-sm text-neutral-600">No frames sold yet.</p> : (
          <ol className="mt-2 grid gap-2 text-sm">
            {best.frames.map((frame, index) => (
              <li key={`${index}-${frame.name}`} className="flex justify-between gap-3 border-b pb-2 last:border-0">
                <span><strong>{index + 1}. {frame.name}</strong>{frame.colours > 1 ? <span className="block text-xs text-neutral-600">Best colour: {frame.top_colour} ({pairs(frame.top_colour_pairs)})</span> : null}</span>
                <span className="text-right font-bold tabular-nums">{pairs(frame.pairs)}<span className="block text-xs font-normal text-neutral-600">{formatPrice(frame.sales)}</span></span>
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="rounded-lg border border-black/10 p-4">
        <h3 className="font-black">Lens packages</h3>
        {best.lenses.length === 0 ? <p className="mt-2 text-sm text-neutral-600">No lens packages sold yet.</p> : (
          <ol className="mt-2 grid gap-2 text-sm">
            {best.lenses.map((lens, index) => (
              <li key={`${index}-${lens.name}`} className="flex justify-between gap-3 border-b pb-2 last:border-0">
                <strong>{index + 1}. {lens.name}</strong>
                <span className="text-right font-bold tabular-nums">{pairs(lens.pairs)}<span className="block text-xs font-normal text-neutral-600">{formatPrice(lens.sales)}</span></span>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-3 grid gap-1 border-t pt-3 text-sm">
          <div className="flex justify-between"><span>{best.custom_lenses.name}</span><span className="font-bold tabular-nums">{pairs(best.custom_lenses.pairs)} · {formatPrice(best.custom_lenses.sales)}</span></div>
          <div className="flex justify-between"><span>Frame only (no lens)</span><span className="font-bold tabular-nums">{pairs(best.frame_only_pairs)}</span></div>
        </div>
      </div>
    </div>
  );
}
