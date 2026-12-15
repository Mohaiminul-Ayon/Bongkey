"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { BrandLogo } from "@/components/BrandLogo";
import { Button } from "@/components/Button";
import { acceptStaffInvite, clearAdminToken } from "@/lib/api";

const inputClass = "rounded-md border border-neutral-300 px-4 py-3 font-normal outline-none focus:border-[#173c34]";

/** SetPasswordPage is where a moderator's link opens: they choose their own password, which nobody else sees. */
export default function SetPasswordPage() {
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // The secret is taken out of the address bar, so it does not stay in this browser's history.
  useEffect(() => {
    const secret = window.location.hash.slice(1);
    if (secret) {
      window.history.replaceState(null, "", window.location.pathname);
      setToken(secret);
    } else {
      setToken((current) => current ?? "");
    }
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password !== String(form.get("repeat") ?? "")) {
      setError("The two passwords are not the same.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = await acceptStaffInvite(token ?? "", password);
      clearAdminToken();
      setEmail(saved.email);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid min-h-[calc(100vh-230px)] place-items-center px-4 py-12">
      <div className="w-full max-w-md rounded-xl border border-black/10 bg-white p-6 shadow-sm sm:p-8">
        <BrandLogo />
        <h1 className="mt-6 text-2xl font-black">Set your password</h1>
        {email ? (
          <div role="status" className="mt-4 grid gap-4 text-sm">
            <p>Your password is saved. Sign in with <strong className="break-all">{email}</strong>.</p>
            <Link className="site-button button-primary w-fit" href="/admin/login">Go to sign in</Link>
          </div>
        ) : token === "" ? (
          <p className="mt-4 text-sm text-neutral-600">Open the full link the owner sent you. If it no longer works, ask for a new one.</p>
        ) : (
          <form className="mt-4 grid gap-4" onSubmit={submit}>
            <p className="text-sm text-neutral-600">For your Bongkey staff account. At least 12 characters; a few words together are easy to remember. Do not share it, not even with the owner.</p>
            {error ? <p role="alert" className="rounded-md bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}
            <label className="grid gap-2 text-sm font-black">New password<input name="password" type="password" required minLength={12} maxLength={72} autoComplete="new-password" className={inputClass} /></label>
            <label className="grid gap-2 text-sm font-black">Repeat it<input name="repeat" type="password" required minLength={12} maxLength={72} autoComplete="new-password" className={inputClass} /></label>
            <Button className="mt-2 w-full" type="submit" disabled={busy || token === null}>{busy ? "Saving..." : "Save password"}</Button>
          </form>
        )}
      </div>
    </section>
  );
}
