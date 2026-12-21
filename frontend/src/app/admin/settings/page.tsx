"use client";

import { useEffect, useState } from "react";
import { AdminGuard } from "@/components/AdminGuard";
import { AdminNav } from "@/components/AdminNav";
import { AlertsForm, AssistantForm, AutofillForm } from "@/components/settings/AlertForms";
import { ContactForm } from "@/components/settings/ContactForm";
import { BkashForm, DeliveryForm } from "@/components/settings/MoneyForms";
import { PolicyForm } from "@/components/settings/PolicyForm";
import { fetchSettings, type AdminSettings } from "@/lib/api";
import { forgetShop } from "@/lib/shop";

const tabs = [["contact", "Contact"], ["money", "Delivery and bKash"], ["policy", "Return policy"], ["alerts", "Emails and AI helpers"]] as const;

/** AdminSettingsPage is where the owner sets what the whole shop uses: contact, charges, return rules, emails and the
 * AI helpers. */
export default function AdminSettingsPage() {
  return <AdminGuard ownerOnly><section className="mx-auto max-w-5xl px-4 py-8 md:px-6"><AdminNav /><SettingsTabs /></section></AdminGuard>;
}

/** SettingsTabs shows one group of settings at a time. */
function SettingsTabs() {
  const [tab, setTab] = useState<(typeof tabs)[number][0]>("contact");
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { fetchSettings().then(setSettings).catch((problem: Error) => setError(problem.message)); }, []);

  /** saved keeps the server's answer and makes the shop pages of this browser tab read it again. */
  function saved(next: AdminSettings) {
    setSettings(next);
    forgetShop();
  }

  return (
    <div className="rounded-xl bg-white p-6 shadow-sm">
      <h1 className="text-3xl font-black">Shop settings</h1>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Settings">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}
            className={`min-h-11 rounded-full border px-4 text-sm font-bold ${tab === key ? "border-neutral-950 bg-neutral-950 text-white" : "border-neutral-300"}`}>{label}</button>
        ))}
      </div>
      {error ? <p role="alert" className="mt-5 text-red-700">{error}</p> : null}
      <div className="mt-6 grid gap-8">
        {tab === "money" ? <><DeliveryForm /><BkashForm /></> : null}
        {!settings && !error && tab !== "money" ? <p className="text-sm">Loading…</p> : null}
        {settings && tab === "contact" ? <ContactForm contact={settings.contact} onSaved={saved} /> : null}
        {settings && tab === "policy" ? <PolicyForm policy={settings.policy} onSaved={saved} /> : null}
        {settings && tab === "alerts" ? <><AlertsForm alerts={settings.alerts} onSaved={saved} /><AssistantForm assistant={settings.assistant} onSaved={saved} /><AutofillForm autofill={settings.autofill} onSaved={saved} /></> : null}
      </div>
    </div>
  );
}
