"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { BrandLogo } from "@/components/BrandLogo";
import { SaveRow } from "@/components/settings/SaveRow";
import { requestEmailCode, resetAdminPassword, setAdminToken, verifyEmailCode } from "@/lib/api";
import { useSave } from "@/lib/useSave";

const input = "rounded-md border border-neutral-300 px-4 py-3 font-normal";

/** ForgotPasswordPage gives the owner or a moderator a new password after a code sent to their email. */
export default function ForgotPasswordPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  // The proof lasts ten minutes, so a refused password can be tried again without a new code.
  const [proof, setProof] = useState("");
  const state = useSave();

  /** sendCode emails a code. The answer is the same for every address, so nobody learns who works here. */
  function sendCode(event: FormEvent) {
    event.preventDefault();
    void state.save("If this is a staff email, a code is on its way.", async () => {
      await requestEmailCode(email.trim());
      setSent(true);
    });
  }

  /** reset checks the code once, sets the password and signs the person in. */
  function reset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void state.save("Password saved. Opening the admin…", async () => {
      if (data.get("password") !== data.get("repeat")) throw new Error("The two passwords are not the same.");
      let checked = proof;
      if (!checked) {
        checked = (await verifyEmailCode(email.trim(), String(data.get("code") ?? "").trim())).email_proof;
        setProof(checked);
      }
      setAdminToken((await resetAdminPassword(checked, String(data.get("password")))).token);
      router.push("/admin/dashboard");
    });
  }

  return (
    <section className="grid min-h-[calc(100vh-230px)] place-items-center px-4 py-12">
      <div className="w-full max-w-md rounded-xl border border-black/10 bg-white p-6 shadow-sm sm:p-8">
        <BrandLogo />
        <h1 className="mt-6 text-2xl font-black">Forgot your password?</h1>
        {sent ? (
          <form key="code" className="mt-4 grid gap-4" onSubmit={reset}>
            <p className="text-sm text-neutral-600">Write the 6-digit code we sent to <strong className="break-all">{email}</strong> and choose a new password.</p>
            {proof ? null : <label className="grid gap-2 text-sm font-black">Code<input name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" className={input} /></label>}
            <label className="grid gap-2 text-sm font-black">New password (12 characters or more)<input name="password" type="password" required minLength={12} maxLength={72} autoComplete="new-password" className={input} /></label>
            <label className="grid gap-2 text-sm font-black">Repeat it<input name="repeat" type="password" required minLength={12} maxLength={72} autoComplete="new-password" className={input} /></label>
            <SaveRow state={state} label="Save password" />
            <button type="button" className="min-h-11 w-fit text-sm font-bold underline" onClick={() => { setSent(false); setProof(""); }}>Send a new code</button>
          </form>
        ) : (
          <form key="email" className="mt-4 grid gap-4" onSubmit={sendCode}>
            <p className="text-sm text-neutral-600">For the owner and moderators. We email you a code.</p>
            <label className="grid gap-2 text-sm font-black">Your email<input type="email" required maxLength={254} autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} className={input} /></label>
            <SaveRow state={state} label="Send code" />
          </form>
        )}
        <Link className="mt-5 inline-block text-sm font-bold underline" href="/admin/login">Back to sign in</Link>
      </div>
    </section>
  );
}
