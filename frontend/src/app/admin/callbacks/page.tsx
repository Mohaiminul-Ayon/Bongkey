"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { createLensQuote, fetchCallbackRequests, fetchLensQuotes, markCallbackDone, switchOffLensQuote, type CallbackRequest, type LensQuote } from "@/lib/api";
import { formatPrice } from "@/lib/products";
import { whatsAppLinkTo } from "@/lib/whatsapp";

const filters = [["open", "To call"], ["done", "Called"], ["", "All"]] as const;
const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" });

// AdminCallbacksPage lists custom-lens call-back requests so staff can call or chat, then mark each one done.
export default function AdminCallbacksPage() {
  const [status, setStatus] = useState<"" | "open" | "done">("open");
  const [list, setList] = useState<CallbackRequest[] | null>(null);
  const [error, setError] = useState("");
  // draft opens the lens code form, filled from a call-back request (or empty for a chat that started on WhatsApp).
  const [draft, setDraft] = useState<QuoteDraft | null>(null);

  const load = useCallback(() => {
    fetchCallbackRequests(status).then(setList).catch((err) => setError(err.message));
  }, [status]);
  useEffect(load, [load]);

  // done marks one request as called and reloads the list.
  async function done(id: number) {
    setError("");
    try {
      await markCallbackDone(id);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update.");
    }
  }

  return (
    <AdminGuard>
      <section className="mx-auto max-w-5xl px-4 py-8 md:px-6">
        <AdminNav />
        <h1 className="text-3xl font-black">Call-backs</h1>
        <p className="mt-1 text-sm text-neutral-600">Customers who asked about a customized lens. Call or message them, agree the lens and price, make a lens code for them, then mark it done.</p>
        <LensQuotes draft={draft} setDraft={setDraft} />
        {error ? <p role="alert" className="mt-4 rounded-md bg-red-50 p-4 text-red-700">{error}</p> : null}
        <div role="tablist" className="mt-4 flex flex-wrap gap-2">
          {filters.map(([value, label]) => (
            <button key={value || "all"} role="tab" aria-selected={status === value} type="button" onClick={() => setStatus(value)}
              className={`rounded-full border px-4 py-1.5 text-sm font-bold ${status === value ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 bg-white"}`}>{label}</button>
          ))}
        </div>
        {list === null ? <p role="status" className="mt-4 text-sm">Loading...</p> : null}
        {list?.length === 0 ? <p className="mt-4 rounded-xl bg-white p-6 text-sm text-neutral-600 shadow-sm">Nothing here.</p> : null}
        <ul className="mt-4 grid gap-3">
          {list?.map((r) => (
            <li key={r.id} className="grid gap-2 rounded-xl bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <strong className="text-lg">{r.name}</strong>
                <span className="text-xs text-neutral-500">{when.format(new Date(r.created_at))}{r.handled_at ? ` · called ${when.format(new Date(r.handled_at))}` : ""}</span>
              </div>
              <p className="whitespace-pre-wrap rounded-md bg-neutral-50 px-3 py-2 text-sm">{r.message}</p>
              {r.product_slug ? <p className="text-sm">Frame: <Link className="font-bold underline" href={`/products/${r.product_slug}`} target="_blank">{r.product_slug}</Link></p> : null}
              <div className="flex flex-wrap items-center gap-2">
                <a className="site-button button-primary" href={`tel:${r.phone}`}>Call {r.phone}</a>
                <a className="site-button button-secondary" target="_blank" rel="noopener noreferrer" href={whatsAppLinkTo(r.phone, `Hi ${r.name}, this is Bongkey about your lens request.`)}>WhatsApp</a>
                <button type="button" onClick={() => { setDraft({ phone: r.phone, product_slug: r.product_slug, description: r.message }); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="site-button button-secondary">Make lens code</button>
                {r.status === "open" ? <button type="button" onClick={() => void done(r.id)} className="site-button button-secondary">Mark done</button> : <span className="text-sm font-bold text-green-800">Done</span>}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </AdminGuard>
  );
}

type QuoteDraft = { phone: string; product_slug: string; description: string };

/** dhakaDate is a Bangladesh calendar date (UTC+6, no daylight saving) some days from today, as the server counts expiry. */
function dhakaDate(daysAhead: number) {
  return new Date(Date.now() + 6 * 60 * 60 * 1000 + daysAhead * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** quoteState is the word staff see for a code: switched off, used by an order, past its last day, or waiting. */
function quoteState(quote: LensQuote) {
  if (!quote.active) return { label: "Off", tone: "bg-neutral-100 text-neutral-600" };
  if (quote.used_by) return { label: `Used · ${quote.used_by}`, tone: "bg-green-50 text-green-800" };
  if (dhakaDate(0) > quote.expires_on) return { label: "Expired", tone: "bg-neutral-100 text-neutral-600" };
  return { label: "Waiting", tone: "bg-amber-50 text-[#7b531c]" };
}

/** quoteMessage is the WhatsApp text that sends a customer their code. */
function quoteMessage(quote: LensQuote) {
  return `Hi, this is Bongkey. Your lens code is ${quote.code}: ${quote.description}, lens price ${formatPrice(quote.price)}. On the frame's page choose Lens, then "I have a lens code". It works once with this number until ${quote.expires_on}.`;
}

type LensQuotesProps = { draft: QuoteDraft | null; setDraft: (draft: QuoteDraft | null) => void };

/** LensQuotes makes one-time lens codes (agreed lens and price for one phone) and lists them with their state. */
function LensQuotes({ draft, setDraft }: LensQuotesProps) {
  const [quotes, setQuotes] = useState<LensQuote[]>([]);
  const [made, setMade] = useState<LensQuote | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchLensQuotes().then(setQuotes).catch((err) => setError(err.message));
  }, []);

  // submit saves the quote; the server checks every field and generates the code.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      const saved = await createLensQuote({
        phone: String(form.get("phone") ?? ""),
        product_slug: String(form.get("product_slug") ?? "").trim(),
        description: String(form.get("description") ?? ""),
        price: Number(form.get("price")),
        expires_on: String(form.get("expires_on") ?? ""),
      });
      setQuotes((list) => [saved, ...list]);
      setMade(saved);
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not make the lens code.");
    } finally {
      setSaving(false);
    }
  }

  // switchOff stops an unused code, for example when the customer changed their mind.
  async function switchOff(quote: LensQuote) {
    setError("");
    try {
      await switchOffLensQuote(quote.id);
      setQuotes((list) => list.map((item) => (item.id === quote.id ? { ...item, active: false } : item)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not switch the code off.");
    }
  }

  const input = "rounded-md border border-neutral-300 px-3 py-2 font-normal";
  return (
    <section aria-labelledby="lens-codes" className="mt-5 grid gap-3 rounded-xl bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="lens-codes" className="text-xl font-black">Lens codes</h2>
        {draft ? null : <button type="button" onClick={() => { setMade(null); setDraft({ phone: "", product_slug: "", description: "" }); }} className="site-button button-secondary">New lens code</button>}
      </div>
      <p className="text-sm text-neutral-600">A lens code holds the lens and price you agreed. The customer enters it on the frame&apos;s page and pays the full total by bKash at checkout. It works once, only with their mobile number.</p>
      {error ? <p role="alert" className="rounded-md bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}

      {made ? (
        <div role="status" className="grid gap-2 rounded-md border border-green-200 bg-green-50 p-4 text-sm">
          <p>Lens code for {made.phone}: <strong className="font-mono text-lg tracking-[.15em]">{made.code}</strong></p>
          <div className="flex flex-wrap gap-2">
            <a className="site-button button-primary" target="_blank" rel="noopener noreferrer" href={whatsAppLinkTo(made.phone, quoteMessage(made))}>Send on WhatsApp</a>
            <button type="button" onClick={() => void navigator.clipboard?.writeText(made.code)} className="site-button button-secondary">Copy code</button>
          </div>
        </div>
      ) : null}

      {draft ? (
        <form key={`${draft.phone}|${draft.product_slug}|${draft.description}`} onSubmit={submit} aria-label="New lens code" className="grid gap-3 rounded-md border border-neutral-200 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-bold">Customer mobile<input name="phone" required type="tel" defaultValue={draft.phone} placeholder="01XXXXXXXXX" className={input} /></label>
            <label className="grid gap-1 text-sm font-bold">Frame link name (optional)<input name="product_slug" defaultValue={draft.product_slug} placeholder="Empty = any frame" className={input} /></label>
          </div>
          <label className="grid gap-1 text-sm font-bold">Agreed lens (the customer sees this)
            <textarea name="description" required minLength={5} maxLength={500} defaultValue={draft.description} placeholder="High-index 1.67, -9.00 both eyes, anti-glare" className={`${input} min-h-20`} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-bold">Lens price (৳)<input name="price" required type="number" min={1} max={1000000} step={1} className={input} /></label>
            <label className="grid gap-1 text-sm font-bold">Last day it works<input name="expires_on" required type="date" min={dhakaDate(0)} max={dhakaDate(60)} defaultValue={dhakaDate(7)} className={input} /></label>
          </div>
          <p className="text-sm text-neutral-600">The frame is paid at its shop price on top. A frame link name limits the code to that frame and its colours. Coupons never take money off this lens price.</p>
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="rounded-md bg-neutral-950 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? "Saving..." : "Make lens code"}</button>
            <button type="button" onClick={() => setDraft(null)} className="rounded-md border border-neutral-300 px-4 py-2 text-sm font-bold">Cancel</button>
          </div>
        </form>
      ) : null}

      {quotes.length ? (
        <ul className="grid gap-2">
          {quotes.map((quote) => {
            const state = quoteState(quote);
            return (
              <li key={quote.id} className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-neutral-200 p-3 text-sm">
                <div className="min-w-0">
                  <p><strong className="font-mono">{quote.code}</strong> · {quote.phone} · {formatPrice(quote.price)} · {quote.product_name || "any frame"}</p>
                  <p className="mt-1 text-neutral-600">{quote.description} · until {quote.expires_on}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-3 py-1 text-xs font-black uppercase ${state.tone}`}>{state.label}</span>
                  {quote.active && !quote.used_by ? <button type="button" onClick={() => void switchOff(quote)} className="rounded-md border border-neutral-300 px-3 py-1 font-bold">Switch off</button> : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
