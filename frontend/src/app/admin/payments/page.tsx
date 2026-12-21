"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AdminGuard, OwnerOnly } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { CourierCashBox } from "@/components/CourierCashBox";
import { PaymentReviewList } from "@/components/PaymentReviewList";
import { fetchAdminPayments, type Payment } from "@/lib/api";

const filters = [["pending", "Waiting check"], ["approved", "Approved"], ["rejected", "Rejected"], ["", "All"]] as const;

// AdminPaymentsPage is where staff check submitted transactions; only the owner also sees the courier cash.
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

        <div className="mt-5 rounded-xl bg-white p-6 shadow-sm">
          <h2 className="text-xl font-black">Submitted payments</h2>
          <p className="mt-1 text-sm text-neutral-600">Open your bKash app, find the TrxID and amount, then approve. Approving marks the order&apos;s advance as received.<OwnerOnly> The bKash number is in <Link className="underline" href="/admin/settings">Shop settings</Link>.</OwnerOnly></p>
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
