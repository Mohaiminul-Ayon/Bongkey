"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { fetchCourierCash, recordCourierPayout, removeCourierPayout, type CourierCash } from "@/lib/api";
import { formatPrice } from "@/lib/products";

const inputClass = "rounded-md border border-neutral-300 px-3 py-2 font-normal";
const dateOnly = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Asia/Dhaka" });

// todayInDhaka is the form's default date (YYYY-MM-DD, Bangladesh time).
const todayInDhaka = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());

/** CourierCashBox lists delivered orders whose cash the courier still holds and records each courier payout. */
export function CourierCashBox() {
  const [cash, setCash] = useState<CourierCash | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  // load reads both lists again and clears the ticks, so a settled order can never stay ticked.
  const load = useCallback(async () => {
    setCash(await fetchCourierCash());
    setChosen([]);
  }, []);
  useEffect(() => { load().catch((err: Error) => setMessage(err.message)); }, [load]);

  // run saves one change and reloads, so the amounts always come from the server.
  async function run(change: () => Promise<unknown>, done: string) {
    setBusy(true);
    setMessage("");
    try {
      await change();
      await load();
      setMessage(done);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  // save records the payout for the ticked orders; the server works out what the courier kept.
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(() => recordCourierPayout({ order_ids: chosen, received: Number(form.get("received")), note: String(form.get("note") ?? ""), paid_on: String(form.get("paid_on") ?? "") }), "Payout saved.");
  }

  const owed = cash?.owed ?? [];
  const total = owed.reduce((sum, order) => sum + order.cash, 0);
  const expected = owed.filter((order) => chosen.includes(order.id)).reduce((sum, order) => sum + order.cash, 0);

  return (
    <div id="courier-cash" className="mt-5 rounded-xl bg-white p-6 shadow-sm">
      <h2 className="text-xl font-black">Cash with couriers{cash ? `: ${formatPrice(total)}` : ""}</h2>
      <p className="mt-1 text-sm text-neutral-600">Delivered orders whose cash has not reached you. When a courier pays, tick the orders on its statement and enter what you received.</p>
      {cash && owed.length === 0 ? <p className="mt-4 text-sm">No courier owes you cash.</p> : null}
      {owed.length > 0 ? (
        <>
          <label className="mt-4 flex items-center gap-2 text-sm font-bold">
            <input type="checkbox" checked={chosen.length === owed.length} onChange={(event) => setChosen(event.target.checked ? owed.map((order) => order.id) : [])} />Tick all
          </label>
          <ul className="mt-2 grid max-h-96 gap-2 overflow-y-auto text-sm">
            {owed.map((order) => (
              <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                <label className="flex flex-wrap items-center gap-2">
                  <input type="checkbox" checked={chosen.includes(order.id)} onChange={(event) => { const ticked = event.target.checked; setChosen((current) => ticked ? [...current, order.id] : current.filter((id) => id !== order.id)); }} />
                  <strong>{order.order_number}</strong>
                  <span className="text-neutral-600">{order.courier || "No courier saved"}{order.delivered_at ? ` · ${dateOnly.format(new Date(order.delivered_at))}` : ""}</span>
                </label>
                <span className="flex items-center gap-3"><strong className="tabular-nums">{formatPrice(order.cash)}</strong><Link className="underline" href={`/admin/orders/${order.id}`}>Open</Link></span>
              </li>
            ))}
          </ul>
          {chosen.length > 0 ? (
            <form onSubmit={save} className="mt-4 flex flex-wrap items-end gap-3 border-t pt-4 text-sm">
              <p className="w-full font-bold">{chosen.length} {chosen.length === 1 ? "order" : "orders"}, {formatPrice(expected)} collected from customers.</p>
              <label className="grid gap-1 font-bold">You received (৳)<input name="received" type="number" required min={0} max={expected} step={1} className={`${inputClass} w-36`} /></label>
              <label className="grid gap-1 font-bold">Received on<input name="paid_on" type="date" required defaultValue={todayInDhaka()} max={todayInDhaka()} className={inputClass} /></label>
              <label className="grid gap-1 font-bold">Statement number or note<input name="note" maxLength={200} className={`${inputClass} w-56`} /></label>
              <button type="submit" disabled={busy} className="site-button button-primary disabled:opacity-50">Save payout</button>
            </form>
          ) : null}
        </>
      ) : null}
      {message ? <p role="status" className="mt-3 text-sm font-bold">{message}</p> : null}
      {cash && cash.payouts.length > 0 ? (
        <>
          <h3 className="mt-6 font-black">Latest payouts</h3>
          <ul className="mt-2 grid gap-2 text-sm">
            {cash.payouts.map((payout) => (
              <li key={payout.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                <span><strong>{dateOnly.format(new Date(payout.paid_on))}</strong>: received {formatPrice(payout.received)} of {formatPrice(payout.expected)}, courier kept {formatPrice(payout.expected - payout.received)}<span className="block text-neutral-600">{payout.orders.join(", ")}{payout.note ? ` · ${payout.note}` : ""}</span></span>
                <button type="button" disabled={busy} onClick={() => { if (window.confirm("Remove this payout? Its orders go back to the waiting list.")) void run(() => removeCourierPayout(payout.id), "Payout removed."); }} className="rounded-md border border-neutral-300 px-3 py-1 font-bold disabled:opacity-50">Undo</button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
