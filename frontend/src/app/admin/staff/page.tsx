"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { addStaff, fetchStaff, newStaffLink, removeStaff, type StaffInvite, type StaffMember } from "@/lib/api";

const inputClass = "rounded-md border border-neutral-300 px-3 py-2 font-normal";
const when = new Intl.DateTimeFormat("en-BD", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Dhaka" });

/** AdminStaffPage mounts the list only after the guard accepts the owner, because it loads staff emails. */
export default function AdminStaffPage() {
  return <AdminGuard ownerOnly><section className="mx-auto max-w-5xl px-4 py-8 md:px-6"><AdminNav /><StaffAccounts /></section></AdminGuard>;
}

/** StaffAccounts lets the owner invite a moderator with a link, send a new link, and end someone's access. */
function StaffAccounts() {
  const [staff, setStaff] = useState<StaffMember[] | null>(null);
  const [link, setLink] = useState<{ name: string; url: string; expires: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => setStaff(await fetchStaff()), []);
  useEffect(() => { load().catch((err: Error) => setError(err.message)); }, [load]);

  // run sends one change and reloads the list; it reports whether the change was saved.
  async function run(change: () => Promise<void>) {
    setBusy(true);
    setError("");
    setLink(null);
    try {
      await change();
      await load();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  // showLink builds the address once. The secret sits after "#", which browsers never send to a server or a log.
  function showLink(name: string, invite: StaffInvite) {
    setCopied(false);
    setLink({ name, url: `${window.location.origin}/admin/set-password#${invite.token}`, expires: invite.expires_at });
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const name = String(form.get("name") ?? "").trim();
    if (await run(async () => showLink(name, await addStaff(name, String(form.get("email") ?? ""))))) element.reset();
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError("Could not copy. Select the link and copy it by hand.");
    }
  }

  return (
    <>
      <h1 className="text-3xl font-black">Staff</h1>
      <p className="mt-1 text-sm text-neutral-600">Moderators handle orders, payments, call-backs, returns and stock numbers. Prices, products, bKash settings, delivery charges, refunds, coupons, courier cash and this page stay with you.</p>
      {error ? <p role="alert" className="mt-4 rounded-md bg-red-50 p-4 text-red-700">{error}</p> : null}

      {link ? (
        <div role="status" className="mt-5 grid gap-3 rounded-xl bg-amber-50 p-6 text-sm text-[#7b531c]">
          <p className="font-bold">Send this link to {link.name} only. It works once, until {when.format(new Date(link.expires))}.</p>
          <input readOnly aria-label={`Link for ${link.name}`} value={link.url} onFocus={(event) => event.currentTarget.select()} className={`${inputClass} w-full`} />
          <div className="flex items-center gap-3"><button type="button" onClick={() => void copy(link.url)} className="site-button button-primary w-fit">Copy link</button>{copied ? <span className="font-bold">Copied</span> : null}</div>
          <p>You see it only now. If it is lost, press &quot;New link&quot; and the old one stops working.</p>
        </div>
      ) : null}

      <form onSubmit={add} className="mt-5 grid gap-3 rounded-xl bg-white p-6 shadow-sm sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="grid gap-1 text-sm font-bold">Name<input name="name" required minLength={2} maxLength={80} autoComplete="off" className={inputClass} /></label>
        <label className="grid gap-1 text-sm font-bold">Email<input name="email" type="email" required autoComplete="off" className={inputClass} /></label>
        <button type="submit" disabled={busy} className="site-button button-primary disabled:opacity-50">Add moderator</button>
      </form>

      {staff === null && !error ? <p role="status" className="mt-4 text-sm">Loading...</p> : null}
      {staff?.length === 0 ? <p className="mt-4 rounded-xl bg-white p-6 text-sm text-neutral-600 shadow-sm">No moderators yet. Only you can sign in.</p> : null}
      <ul className="mt-4 grid gap-3">
        {staff?.map((member) => (
          <li key={member.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-5 shadow-sm">
            <div>
              <strong className="text-lg">{member.name}</strong>
              <p className="break-all text-sm text-neutral-600">{member.email}</p>
              <p className="mt-1 text-sm font-bold">{staffState(member)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} className="site-button button-secondary disabled:opacity-50" onClick={() => void run(async () => showLink(member.name, await newStaffLink(member.id)))}>New link</button>
              <button type="button" disabled={busy} className="rounded-md border border-red-300 px-3 py-2 text-sm font-bold text-red-700 disabled:opacity-50" onClick={() => { if (window.confirm(`Remove ${member.name}? They are signed out at once and cannot sign in again.`)) void run(async () => { await removeStaff(member.id); }); }}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** staffState says whether a moderator can sign in and whether a link is still open. */
function staffState(member: StaffMember) {
  const open = member.invite_expires_at !== null && new Date(member.invite_expires_at) > new Date();
  const until = open ? ` until ${when.format(new Date(member.invite_expires_at!))}` : "";
  if (member.has_password) return open ? `Can sign in. New password link open${until}` : "Can sign in";
  return open ? `Waiting for them to set a password. Link works${until}` : "Link expired. Press New link";
}
