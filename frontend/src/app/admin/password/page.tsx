"use client";

import { useRef, type FormEvent } from "react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { SaveRow } from "@/components/settings/SaveRow";
import { changeAdminPassword, setAdminToken } from "@/lib/api";
import { useSave } from "@/lib/useSave";

const input = "rounded-md border border-neutral-300 px-3 py-2 font-normal";

/** AdminPasswordPage lets the owner or a moderator change their own password. */
export default function AdminPasswordPage() {
  return <AdminGuard><section className="mx-auto max-w-5xl px-4 py-8 md:px-6"><AdminNav /><PasswordForm /></section></AdminGuard>;
}

/** PasswordForm changes the password; every other device is signed out and this one gets a new session. */
function PasswordForm() {
  const form = useRef<HTMLFormElement>(null);
  const state = useSave();
  /** submit checks that both new passwords match before the server checks the rest. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void state.save("Password changed. Other devices are signed out.", async () => {
      if (data.get("password") !== data.get("repeat")) throw new Error("The two new passwords are not the same.");
      setAdminToken((await changeAdminPassword(String(data.get("current")), String(data.get("password")))).token);
      form.current?.reset();
    });
  }
  return (
    <div className="rounded-xl bg-white p-6 shadow-sm">
      <h1 className="text-3xl font-black">My password</h1>
      <form ref={form} className="mt-5 grid max-w-md gap-4" onSubmit={submit}>
        <label className="grid gap-1 text-sm font-bold">Current password<input name="current" type="password" required autoComplete="current-password" className={input} /></label>
        <label className="grid gap-1 text-sm font-bold">New password<input name="password" type="password" required minLength={12} maxLength={72} autoComplete="new-password" className={input} /><span className="font-normal text-neutral-600">At least 12 characters. A few words together are easy to remember.</span></label>
        <label className="grid gap-1 text-sm font-bold">Repeat it<input name="repeat" type="password" required minLength={12} maxLength={72} autoComplete="new-password" className={input} /></label>
        <SaveRow state={state} label="Change password" />
      </form>
    </div>
  );
}
