"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { adminRequest } from "@/lib/api";

/** AuditEntry is one recorded change; changes maps a column to its old and new value. */
type AuditEntry = {
  id: number;
  table: string;
  record_id: string;
  action: "insert" | "update" | "delete";
  changes: Record<string, { from: unknown; to: unknown }>;
  created_at: string;
};

const things: Record<string, string> = {
  products: "Product",
  store_settings: "Delivery charge",
  payment_methods: "bKash setting",
  advance_policies: "Advance rule",
  lens_packages: "Lens type",
  payments: "bKash payment",
  courier_payouts: "Courier payout",
  orders: "Order",
  order_items: "Order line",
};

/** show prints a recorded value plainly; an empty old value means it was not set before. */
function show(value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
}

/** AdminAuditPage shows the owner who did what, and the old and new values of every money or price change. */
export default function AdminAuditPage() {
  const [view, setView] = useState<"people" | "values">("people");
  return (
    <AdminGuard ownerOnly>
      <section className="mx-auto max-w-7xl px-4 py-8 md:px-6">
        <AdminNav />
        <div className="rounded-xl bg-white p-6 shadow-sm">
          <h1 className="text-3xl font-black">Audit log</h1>
          <div role="tablist" className="mt-4 flex flex-wrap gap-2">
            {([["people", "Who did what"], ["values", "What changed"]] as const).map(([value, label]) => (
              <button key={value} role="tab" aria-selected={view === value} type="button" onClick={() => setView(value)}
                className={`rounded-full border px-3 py-1 text-sm font-bold ${view === value ? "border-neutral-950 bg-neutral-950 text-white" : "border-neutral-300"}`}>{label}</button>
            ))}
          </div>
          {view === "people" ? <PeopleLog /> : <ValuesLog />}
        </div>
      </section>
    </AdminGuard>
  );
}

/** AdminAction is one saved change: who, which server route, and the record's id. */
type AdminAction = { id: number; admin_name: string; action: string; record_id: string; created_at: string };

// actionNames words each server route; "#" is replaced by the record's id. An unknown route is shown as it is.
const actionNames: Record<string, string> = {
  "POST /orders": "made staff order #",
  "PATCH /orders/:id/status": "changed the status of order #",
  "PUT /orders/:id/tracking": "saved courier tracking on order #",
  "PUT /orders/:id/email-confirmed": "set the email check on order #",
  "PUT /orders/:id/note": "wrote the team note on order #",
  "POST /orders/:id/calls": "recorded a call on order #",
  "PUT /orders/:id/address": "changed the phone or address on order #",
  "POST /orders/:id/items/:itemId/not-in-stock": "marked a frame not in stock on order #",
  "DELETE /orders/:id/items/:itemId/not-in-stock": "marked a frame found on order #",
  "POST /orders/:id/refund": "recorded a refund on order #",
  "POST /orders/:id/advance-received": "marked the advance received on order #",
  "PATCH /orders/:id/items/:itemId/prescription-status": "checked a prescription on order #",
  "PATCH /orders/:id/items/:itemId/lens-price": "set a lens price on order #",
  "POST /orders/:id/items/:itemId/prescription": "added a prescription to order #",
  "POST /payments/:id/approve": "approved bKash payment #",
  "POST /payments/:id/reject": "rejected bKash payment #",
  "PUT /payment-methods/:code": "changed the bKash settings",
  "POST /callback-requests/:id/done": "finished call-back #",
  "PATCH /returns/:id": "updated return request #",
  "POST /returns/:id/refund": "recorded a refund on return request #",
  "POST /lens-quotes": "made a lens code",
  "POST /lens-quotes/:id/off": "switched off lens code #",
  "POST /products": "added product #",
  "POST /product-autofill": "asked the AI to fill a product",
  "POST /product-voice": "spoke a product note",
  "PUT /product-presets": "saved a product preset",
  "DELETE /product-presets/:id": "deleted product preset #",
  "PUT /products/:id": "edited product #",
  "PUT /products/:id/stock": "corrected the stock of product #",
  "POST /products/:id/variants": "added an option to product #",
  "PATCH /products/:id/status": "showed or hid product #",
  "DELETE /products/:id": "deleted product #",
  "PUT /settings/:id": "changed the shop settings: #",
  "PUT /password": "changed their own password",
  "POST /categories": "added a category",
  "PUT /categories/:id": "edited category #",
  "DELETE /categories/:id": "deleted category #",
  "PUT /frame-shapes/:shape": "changed a shape's photo",
  "POST /lens-packages": "added a lens type",
  "PUT /lens-packages/:id": "edited lens type #",
  "POST /uploads/product-image": "uploaded a product photo",
  "PUT /delivery-settings": "changed the delivery charges",
  "POST /coupons": "made a coupon",
  "PUT /coupons/:id": "edited coupon #",
  "DELETE /coupons/:id": "deleted coupon #",
  "POST /courier-cash": "recorded a courier payout",
  "DELETE /courier-cash/:id": "deleted courier payout #",
  "POST /banners": "added banner #",
  "PUT /banners/:id": "edited banner #",
  "DELETE /banners/:id": "deleted banner #",
  "PUT /banners/order": "changed the order of the banners",
  "POST /uploads/banner-image": "uploaded a banner photo",
  "POST /uploads/banner-video": "uploaded a banner video",
  "PUT /notice": "changed the line above the shop's menu",
  "POST /staff": "added staff account #",
  "POST /staff/:id/link": "made a new link for staff account #",
  "DELETE /staff/:id": "removed staff account #",
};

/** PeopleLog lists each saved change with the name of the person who made it, newest first. */
function PeopleLog() {
  const [actions, setActions] = useState<AdminAction[] | null>(null);
  const [error, setError] = useState("");
  const [more, setMore] = useState(true);

  /** load fetches the next page older than the last line shown. */
  const load = useCallback(async (before?: number) => {
    try {
      const page = await adminRequest<AdminAction[]>(`/api/admin/actions${before ? `?before=${before}` : ""}`, { cache: "no-store" });
      setActions((current) => (before ? [...(current ?? []), ...page] : page));
      setMore(page.length === 100);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the list.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <p className="mt-4 text-sm text-neutral-600">Every change saved by you or a moderator, from the day staff logins started. Lines cannot be edited or deleted.</p>
      {error ? <p role="alert" className="mt-4 text-red-700">{error}</p> : null}
      {actions?.length === 0 ? <p className="mt-4 text-neutral-600">Nothing recorded yet.</p> : null}
      <ul className="mt-5 grid gap-2 text-sm">
        {actions?.map((entry) => {
          const text = (actionNames[entry.action] ?? `${entry.action} #`).replace("#", entry.record_id ? `${/^\d/.test(entry.record_id) ? "#" : ""}${entry.record_id}` : "");
          return (
            <li key={entry.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-md border p-3">
              <span className="text-neutral-600">{new Date(entry.created_at).toLocaleString("en-BD", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}</span>
              <span><strong>{entry.admin_name}</strong> {entry.record_id && / \/orders/.test(entry.action) ? <Link className="underline" href={`/admin/orders/${entry.record_id}`}>{text}</Link> : text}</span>
            </li>
          );
        })}
      </ul>
      {more && actions && actions.length > 0 ? <button type="button" className="site-button button-secondary mt-4" onClick={() => void load(actions[actions.length - 1].id)}>Show older</button> : null}
    </>
  );
}

/** ValuesLog lists the old and new value of each recorded change, newest first. */
function ValuesLog() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [error, setError] = useState("");
  const [more, setMore] = useState(true);

  /** load fetches the next page older than the last entry shown. */
  const load = useCallback(async (before?: number) => {
    try {
      const page = await adminRequest<AuditEntry[]>(`/api/admin/audit${before ? `?before=${before}` : ""}`, { cache: "no-store" });
      setEntries((current) => (before ? [...current, ...page] : page));
      setMore(page.length === 100);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the audit log.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <p className="mt-4 text-sm text-neutral-600">Every change to prices, delivery charges, bKash settings, advance rules, payments and order money. Entries cannot be edited or deleted.</p>
      {error ? <p role="alert" className="mt-4 text-red-700">{error}</p> : null}
      {entries.length === 0 && !error ? <p className="mt-4 text-neutral-600">Nothing recorded yet.</p> : null}
      <ul className="mt-5 grid gap-2 text-sm">
        {entries.map((entry) => (
          <li key={entry.id} className="grid gap-1 rounded-md border p-3 sm:grid-cols-[180px_200px_1fr]">
            <span className="text-neutral-600">{new Date(entry.created_at).toLocaleString("en-BD", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}</span>
            <strong>{things[entry.table] ?? entry.table} #{entry.record_id}{entry.action !== "update" ? ` (${entry.action === "insert" ? "added" : "deleted"})` : ""}</strong>
            <span>
              {Object.entries(entry.changes).map(([column, change]) => (
                <span key={column} className="mr-4 inline-block">{column.replaceAll("_", " ")}: {show(change.from)} → <strong>{show(change.to)}</strong></span>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {more && entries.length > 0 ? (
        <button type="button" className="site-button button-secondary mt-4" onClick={() => void load(entries[entries.length - 1].id)}>Show older</button>
      ) : null}
    </>
  );
}
