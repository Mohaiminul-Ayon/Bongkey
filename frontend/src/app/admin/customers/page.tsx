"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { orderStatusLabel } from "@/components/OrderStatusActions";
import { adminRequest, fetchBuyers, type Buyer } from "@/lib/api";
import { formatPrice } from "@/lib/products";
import { whatsAppLinkTo } from "@/lib/whatsapp";

const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Asia/Dhaka" });
// The server sends this many at most; the search finds the rest.
const listSize = 100;

/** AdminCustomersPage lists everyone who ordered. Only the owner sees it, because it is the whole customer list. */
export default function AdminCustomersPage() {
  return <AdminGuard ownerOnly><section className="mx-auto max-w-7xl px-4 py-8 md:px-6"><AdminNav /><BuyerList /></section></AdminGuard>;
}

/** BuyerList shows one line per phone number, last buyer first, with a search. */
function BuyerList() {
  const [buyers, setBuyers] = useState<Buyer[] | null>(null);
  const [searched, setSearched] = useState("");
  const [open, setOpen] = useState("");
  const [error, setError] = useState("");

  /** load reads the list again; the search stays out of the page's address because it is customer data. */
  function load(search: string) {
    setError("");
    setOpen("");
    fetchBuyers(search).then((list) => { setBuyers(list); setSearched(search); }).catch((problem: Error) => setError(problem.message));
  }
  useEffect(() => load(""), []);

  /** find runs the search from the form. */
  function find(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    load(String(new FormData(event.currentTarget).get("search") ?? "").trim());
  }

  return (
    <div className="rounded-xl bg-white p-6 shadow-sm">
      <h1 className="text-3xl font-black">Customers</h1>
      <p className="mt-2 text-sm text-neutral-600">Everyone who ordered, by phone number. Money leaves out cancelled, returned and lost orders.</p>
      <form className="mt-5 flex flex-wrap items-end gap-3" onSubmit={find}>
        <label className="grid gap-1 text-sm font-bold">Name or phone<input name="search" type="search" maxLength={50} className="w-64 max-w-full rounded-md border border-neutral-300 px-3 py-2 font-normal" /></label>
        <button type="submit" className="site-button button-secondary">Search</button>
      </form>
      {error ? <p role="alert" className="mt-4 text-red-700">{error}</p> : null}
      {!buyers && !error ? <p className="mt-4 text-sm">Loading…</p> : null}
      {buyers?.length === 0 ? <p className="mt-5 text-neutral-600">{searched ? "Nobody matches this search." : "No orders yet."}</p> : null}
      <ul className="mt-5 grid gap-2">
        {buyers?.map((buyer) => (
          <li key={buyer.phone} className="rounded-md border border-black/10 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
              <span className="min-w-44 flex-1"><strong>{buyer.name}</strong><span className="block text-neutral-600">{buyer.phone} · {buyer.city}</span></span>
              <span className="min-w-32"><strong>{formatPrice(buyer.spent)}</strong><span className="block text-neutral-600">{buyer.orders} {buyer.orders === 1 ? "order" : "orders"}{buyer.problems ? `, ${buyer.problems} not completed` : ""}</span></span>
              <span className="text-neutral-600">Last order {day.format(new Date(buyer.last_order))}</span>
              <span className="flex gap-3">
                <a className="inline-flex min-h-11 items-center font-bold underline" href={whatsAppLinkTo(buyer.phone, `Hi ${buyer.name}, this is Bongkey.`)} target="_blank" rel="noopener noreferrer">WhatsApp</a>
                <button type="button" className="min-h-11 font-bold underline" aria-expanded={open === buyer.phone} onClick={() => setOpen(open === buyer.phone ? "" : buyer.phone)}>{open === buyer.phone ? "Hide orders" : "Orders"}</button>
              </span>
            </div>
            {open === buyer.phone ? <BuyerOrders phone={buyer.phone} /> : null}
          </li>
        ))}
      </ul>
      {buyers?.length === listSize ? <p className="mt-4 text-sm text-neutral-600">These are the last {listSize} buyers. Search to find older ones.</p> : null}
    </div>
  );
}

type OrderLine = { id: number; order_number: string; total: number; order_status: string; created_at: string };

/** BuyerOrders lists one customer's latest orders. */
function BuyerOrders({ phone }: { phone: string }) {
  const [orders, setOrders] = useState<OrderLine[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    adminRequest<OrderLine[]>(`/api/admin/orders?${new URLSearchParams({ search: phone })}`, { cache: "no-store" }).then(setOrders).catch((problem: Error) => setError(problem.message));
  }, [phone]);
  if (error) return <p role="alert" className="mt-3 text-red-700">{error}</p>;
  if (!orders) return <p className="mt-3">Loading…</p>;
  return (
    <ul className="mt-3 grid gap-1 border-t pt-3">
      {orders.map((order) => <li key={order.id}><Link className="font-bold underline" href={`/admin/orders/${order.id}`}>{order.order_number}</Link> · {day.format(new Date(order.created_at))} · {formatPrice(order.total)} · {orderStatusLabel[order.order_status] ?? order.order_status}</li>)}
    </ul>
  );
}
