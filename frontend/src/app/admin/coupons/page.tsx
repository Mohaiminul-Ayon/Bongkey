"use client";

import { FormEvent, useEffect, useState } from "react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { deleteCoupon, fetchCoupons, saveCoupon, type Coupon } from "@/lib/api";
import { formatPrice } from "@/lib/products";

const inputClass = "rounded-md border border-neutral-300 px-3 py-2 font-normal";

/** dhakaToday is today's Bangladesh date (UTC+6, no daylight saving), the same calendar the server uses for coupon dates. */
function dhakaToday() {
  return new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** couponState is the word staff see: switched off, waiting for its start date, finished, used up, or running. */
function couponState(coupon: Coupon, today: string) {
  if (!coupon.active) return { label: "Off", tone: "bg-neutral-100 text-neutral-600" };
  if (today < coupon.starts_on) return { label: "Scheduled", tone: "bg-amber-50 text-[#7b531c]" };
  if (today > coupon.ends_on) return { label: "Expired", tone: "bg-neutral-100 text-neutral-600" };
  if (coupon.usage_limit > 0 && coupon.used >= coupon.usage_limit) return { label: "Used up", tone: "bg-neutral-100 text-neutral-600" };
  return { label: "Running", tone: "bg-green-50 text-green-800" };
}

/** couponRule describes the discount and its limits in one line. */
function couponRule(coupon: Coupon) {
  const parts = [coupon.kind === "percent" ? `${coupon.value}% off${coupon.max_discount ? ` (up to ${formatPrice(coupon.max_discount)})` : ""}` : `${formatPrice(coupon.value)} off`];
  if (coupon.min_subtotal) parts.push(`orders from ${formatPrice(coupon.min_subtotal)}`);
  if (coupon.per_phone_limit) parts.push(`${coupon.per_phone_limit}× per phone`);
  return parts.join(" · ");
}

// AdminCouponsPage lets the owner create, edit, switch off and delete coupon codes customers type at checkout.
export default function AdminCouponsPage() {
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [editing, setEditing] = useState<Coupon | null>(null);
  const [kind, setKind] = useState<Coupon["kind"]>("percent");
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const today = dhakaToday();

  useEffect(() => {
    fetchCoupons().then(setCoupons).catch((err) => setError(err.message));
  }, []);

  // startForm opens the form to edit one coupon, or a new one with null.
  function startForm(coupon: Coupon | null) {
    setEditing(coupon);
    setKind(coupon?.kind ?? "percent");
    setError("");
    setFormKey((key) => key + 1);
    setOpen(true);
    window.scrollTo({ top: 0 });
  }

  // submit sends the form; the backend validates every field, the page only shows its answer.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      const saved = await saveCoupon({
        code: String(form.get("code") ?? ""),
        kind,
        value: Number(form.get("value")),
        // A cap only makes sense for a percentage; the server refuses one on a taka amount.
        max_discount: kind === "percent" ? Number(form.get("max_discount") || 0) : 0,
        min_subtotal: Number(form.get("min_subtotal") || 0),
        starts_on: String(form.get("starts_on") ?? ""),
        ends_on: String(form.get("ends_on") ?? ""),
        usage_limit: Number(form.get("usage_limit") || 0),
        per_phone_limit: Number(form.get("per_phone_limit") || 0),
        active: form.get("active") === "on",
      }, editing?.id);
      setCoupons((list) => editing ? list.map((coupon) => coupon.id === saved.id ? saved : coupon) : [{ ...saved, used: 0 }, ...list]);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the coupon.");
    } finally {
      setSaving(false);
    }
  }

  // remove deletes an unused coupon after a confirmation; a used one must be switched off instead.
  async function remove(coupon: Coupon) {
    if (!window.confirm(`Delete coupon ${coupon.code}? Customers can no longer use it.`)) return;
    try {
      await deleteCoupon(coupon.id);
      setCoupons((list) => list.filter((item) => item.id !== coupon.id));
      if (editing?.id === coupon.id) setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the coupon.");
    }
  }

  return (
    <AdminGuard ownerOnly>
      <section className="mx-auto max-w-5xl px-4 py-8 md:px-6">
        <AdminNav />
        <div className="rounded-xl bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-3xl font-black">Coupons</h1>
            {open ? null : <button type="button" onClick={() => startForm(null)} className="site-button button-primary">Add coupon</button>}
          </div>
          <p className="mt-1 text-sm text-neutral-600">Customers type a code at checkout. It takes money off the products, never the delivery charge.</p>

          {error ? <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}
          {open ? <form key={formKey} aria-label={editing ? `Edit ${editing.code}` : "New coupon"} className="mt-5 grid gap-3 rounded-md border border-neutral-200 p-4" onSubmit={submit}>
            <h2 className="font-black">{editing ? `Edit ${editing.code}` : "New coupon"}</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="grid gap-1 text-sm font-bold">Code<input name="code" required minLength={3} maxLength={20} pattern="[A-Za-z0-9\-]{3,20}" title="3-20 letters, digits or -" defaultValue={editing?.code} placeholder="EID10" className={`${inputClass} uppercase`} /></label>
              <label className="grid gap-1 text-sm font-bold">Type
                <select value={kind} onChange={(event) => setKind(event.target.value as Coupon["kind"])} className={inputClass}>
                  <option value="percent">Percent (%)</option>
                  <option value="amount">Taka amount (৳)</option>
                </select>
              </label>
              <label className="grid gap-1 text-sm font-bold">{kind === "percent" ? "Percent off" : "Taka off"}<input name="value" required type="number" min={1} max={kind === "percent" ? 100 : 1000000} step={1} defaultValue={editing?.value} className={inputClass} /></label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-bold">Starts on<input name="starts_on" required type="date" defaultValue={editing?.starts_on ?? today} className={inputClass} /></label>
              <label className="grid gap-1 text-sm font-bold">Ends on (last day it works)<input name="ends_on" required type="date" defaultValue={editing?.ends_on} className={inputClass} /></label>
            </div>
            <details open={Boolean(editing && (editing.max_discount || editing.min_subtotal || editing.usage_limit || editing.per_phone_limit))}>
              <summary>Limits (optional)</summary>
              <div className="grid gap-3 pt-1">
                <div className="grid gap-3 sm:grid-cols-3">
                  {kind === "percent" ? <label className="grid gap-1 text-sm font-bold">Max discount (৳, optional)<input name="max_discount" type="number" min={0} max={1000000} step={1} defaultValue={editing?.max_discount || ""} placeholder="No cap" className={inputClass} /></label> : null}
                  <label className="grid gap-1 text-sm font-bold">Minimum products total (৳, optional)<input name="min_subtotal" type="number" min={0} step={1} defaultValue={editing?.min_subtotal || ""} placeholder="Any order" className={inputClass} /></label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-sm font-bold">Total uses (optional)<input name="usage_limit" type="number" min={0} step={1} defaultValue={editing?.usage_limit || ""} placeholder="Unlimited" className={inputClass} /></label>
                  <label className="grid gap-1 text-sm font-bold">Uses per phone number (optional)<input name="per_phone_limit" type="number" min={0} step={1} defaultValue={editing?.per_phone_limit || ""} placeholder="Unlimited" className={inputClass} /></label>
                </div>
                <p className="text-sm text-neutral-600">A cancelled order gives its use back. Dates follow Bangladesh time.</p>
              </div>
            </details>
            <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" name="active" defaultChecked={editing?.active ?? true} />On (customers can use it between the dates)</label>
            <div className="flex gap-2">
              <button type="submit" disabled={saving} className="rounded-md bg-neutral-950 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? "Saving..." : editing ? "Save changes" : "Add coupon"}</button>
              <button type="button" onClick={() => { setOpen(false); setError(""); }} className="rounded-md border border-neutral-300 px-4 py-2 text-sm font-bold">Cancel</button>
            </div>
          </form> : null}

          <div className="mt-6 grid gap-3">
            {coupons.length === 0 ? <p className="text-sm text-neutral-600">No coupons yet.</p> : null}
            {coupons.map((coupon) => {
              const state = couponState(coupon, today);
              return (
                <article key={coupon.id} className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-neutral-200 p-4">
                  <div>
                    <strong className="font-mono">{coupon.code}</strong> <span className="font-bold">{couponRule(coupon)}</span>
                    <p className="mt-1 text-sm text-neutral-600">{coupon.starts_on} to {coupon.ends_on} · Used {coupon.used}{coupon.usage_limit ? ` of ${coupon.usage_limit}` : ""}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${state.tone}`}>{state.label}</span>
                    <button type="button" onClick={() => startForm(coupon)} className="rounded-md border border-neutral-300 px-3 py-1 text-sm font-bold">Edit</button>
                    {coupon.used === 0 ? <button type="button" onClick={() => void remove(coupon)} className="rounded-md border border-red-200 px-3 py-1 text-sm font-bold text-red-700">Delete</button> : null}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>
    </AdminGuard>
  );
}
