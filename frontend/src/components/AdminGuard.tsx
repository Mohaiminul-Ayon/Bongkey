"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useState } from "react";
import { adminRequest, clearAdminToken, getAdminToken } from "@/lib/api";

type AdminIdentity = { name: string; role: "owner" | "moderator" };

const AdminContext = createContext<AdminIdentity | null>(null);

/** useAdmin tells a component inside AdminGuard who is signed in. */
export function useAdmin() {
  return useContext(AdminContext);
}

/** OwnerOnly hides what a moderator cannot use. It only keeps the page tidy; the server refuses the requests itself. */
export function OwnerOnly({ children }: { children: React.ReactNode }) {
  return useAdmin()?.role === "owner" ? <>{children}</> : null;
}

// AdminGuard renders admin pages only after the backend accepts the current tab session, and tells the page who it is.
// ownerOnly pages show a moderator a short note instead.
export function AdminGuard({ children, ownerOnly = false }: { children: React.ReactNode; ownerOnly?: boolean }) {
  const [admin, setAdmin] = useState<AdminIdentity | null>(null);
  const [checked, setChecked] = useState(false);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let active = true;
    if (!getAdminToken()) {
      setChecked(true);
      return;
    }
    adminRequest<AdminIdentity>("/api/admin/me")
      .then((identity) => {
        if (active) setAdmin(identity);
      })
      .catch((error: { status?: number }) => {
        // Only a refused session signs out. A server that is asleep or restarting must not.
        if (error.status === 401) clearAdminToken();
        else if (active) setOffline(true);
      })
      .finally(() => {
        if (active) setChecked(true);
      });
    return () => { active = false; };
  }, []);

  if (!checked) return <div className="p-8">Checking admin session...</div>;
  if (offline) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12 text-center">
        <h1 className="text-3xl font-black">The shop&apos;s server did not answer</h1>
        <p className="mt-2 text-neutral-600">You are still signed in. Wait a moment, then try again.</p>
        <button type="button" className="site-button button-primary mt-5" onClick={() => window.location.reload()}>Try again</button>
      </div>
    );
  }
  if (!admin) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12 text-center">
        <h1 className="text-3xl font-black">Admin login required</h1>
        <Link className="mt-5 inline-flex rounded-md bg-neutral-950 px-5 py-3 font-black text-white" href="/admin/login">Go to Login</Link>
      </div>
    );
  }
  if (ownerOnly && admin.role !== "owner") {
    return (
      <div className="mx-auto max-w-xl px-4 py-12 text-center">
        <h1 className="text-3xl font-black">Only the owner can open this page</h1>
        <Link className="mt-5 inline-flex rounded-md bg-neutral-950 px-5 py-3 font-black text-white" href="/admin/dashboard">Back to the dashboard</Link>
      </div>
    );
  }
  return <AdminContext.Provider value={admin}>{children}</AdminContext.Provider>;
}
