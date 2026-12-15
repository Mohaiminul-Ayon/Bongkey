"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { AdminGuard, OwnerOnly } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { CourierCashBox } from "@/components/CourierCashBox";
import { PaymentReviewList } from "@/components/PaymentReviewList";
import { fetchAdminPayments, fetchPaymentMethod, savePaymentMethod, type Payment, type PaymentMethod } from "@/lib/api";

const inputClass = "rounded-md border border-neutral-300 px-3 py-2 font-normal";
const filters = [["pending", "Waiting check"], ["approved", "Approved"], ["rejected", "Rejected"], ["", "All"]] as const;

// AdminPaymentsPage is where staff check submitted transactions; only the owner also sees the bKash settings and courier cash.
export default function AdminPaymentsPage() {
  const [status, setStatus] = useState<"" | "pending" | "approved" | "rejected">("pending");
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    fetchAdminPayments(status).then(setPayments).catch((err) => setError(err.message));
  }, [status]);
  useEffect(load, [load]);

  return (
    <AdminGuard>
      <section className="mx-auto max-w-5xl px-4 py-8 md:px-6">
        <AdminNav />
        <h1 className="text-3xl font-black">Payments</h1>
        {error ? <p role="alert" className="mt-4 rounded-md bg-red-50 p-4 text-red-700">{error}</p> : null}

        <OwnerOnly><BkashSettings /></OwnerOnly>

        <div className="mt-5 rounded-xl bg-white p-6 shadow-sm">
          <h2 className="text-xl font-black">Submitted payments</h2>
          <p className="mt-1 text-sm text-neutral-600">Open your bKash app, find the TrxID and amount, then approve. Approving marks the order&apos;s advance as received.</p>
          <div role="tablist" className="mt-4 flex flex-wrap gap-2">
            {filters.map(([value, label]) => (
              <button key={value || "all"} role="tab" aria-selected={status === value} type="button" onClick={() => setStatus(value)}
                className={`rounded-full border px-3 py-1 text-sm font-bold ${status === value ? "border-neutral-950 bg-neutral-950 text-white" : "border-neutral-300"}`}>{label}</button>
            ))}
          </div>
          <div className="mt-4">
            {payments === null ? <p className="text-sm">Loading...</p> : <PaymentReviewList payments={payments} onChanged={load} showOrder />}
          </div>
        </div>
        <OwnerOnly><CourierCashBox /></OwnerOnly>
      </section>
    </AdminGuard>
  );
}

/** BkashSettings lets the owner switch bKash on and set the receiving number and instructions. */
function BkashSettings() {
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchPaymentMethod().then(setMethod).catch((err) => setError(err.message));
  }, []);

  // saveSettings sends the bKash settings; the server checks the number and refuses "on" without one.
  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = { code: "bkash", enabled: form.get("enabled") === "on", account_number: String(form.get("account_number") ?? ""), instructions: String(form.get("instructions") ?? "") };
    setSaving(true);
    setError("");
    setSaved("");
    try {
      await savePaymentMethod(next);
      setMethod(await fetchPaymentMethod());
      setSaved("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  if (!method) return error ? <p role="alert" className="mt-4 rounded-md bg-red-50 p-4 text-red-700">{error}</p> : null;
  return (
    <form key={`${method.enabled}-${method.account_number}`} onSubmit={saveSettings} className="mt-5 grid gap-3 rounded-xl bg-white p-6 shadow-sm">
      <h2 className="text-xl font-black">bKash settings</h2>
      <label className="flex items-center gap-2 font-bold"><input type="checkbox" name="enabled" defaultChecked={method.enabled} />Customers can pay by bKash</label>
      <p className="text-sm text-neutral-600">Fixed rule: orders with lenses pay the full total by bKash before you confirm them (collected by phone while bKash is off). Frame-only orders pay the delivery charge first, or everything if the customer picks bKash. Each payment is one transfer of the exact amount due.</p>
      <label className="grid gap-1 font-bold">Receiving bKash number (personal, "Send Money")
        <input name="account_number" defaultValue={method.account_number} inputMode="tel" placeholder="01XXXXXXXXX" className={`${inputClass} max-w-xs`} />
      </label>
      <label className="grid gap-1 font-bold">Extra instructions for customers (optional)
        <textarea name="instructions" defaultValue={method.instructions} maxLength={1000} rows={3} placeholder="e.g. Please send the advance within 24 hours of our call." className={inputClass} />
      </label>
      {error ? <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={saving} className="site-button button-primary w-fit disabled:opacity-50">{saving ? "Saving..." : "Save settings"}</button>
        {saved ? <span className="text-sm font-bold text-green-800">{saved}</span> : null}
      </div>
    </form>
  );
}
