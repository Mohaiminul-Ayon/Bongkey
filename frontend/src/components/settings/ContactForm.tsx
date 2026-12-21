import { type FormEvent } from "react";
import { SaveRow } from "@/components/settings/SaveRow";
import { saveSettings, type AdminSettings } from "@/lib/api";
import { useSave } from "@/lib/useSave";

const input = "w-full rounded-md border border-neutral-300 px-3 py-2 font-normal";
const fields: { key: keyof AdminSettings["contact"]; label: string; hint?: string; max: number; wide?: boolean }[] = [
  { key: "phone", label: "Phone", hint: "In the footer, on invoices and on order slips", max: 20 },
  { key: "whatsapp", label: "WhatsApp number", hint: "Opens from every chat button", max: 20 },
  { key: "email", label: "Email for customers", max: 200 },
  { key: "address", label: "Address", max: 200 },
  { key: "facebook", label: "Facebook link", hint: "Starts with https://", max: 200 },
  { key: "instagram", label: "Instagram link", max: 200 },
  { key: "youtube", label: "YouTube link", max: 200 },
  { key: "tiktok", label: "TikTok link", max: 200 },
  { key: "about", label: "One line about the shop, in the footer", max: 200, wide: true },
];

/** ContactForm edits how customers reach the shop. An empty field is not shown anywhere. */
export function ContactForm({ contact, onSaved }: { contact: AdminSettings["contact"]; onSaved: (settings: AdminSettings) => void }) {
  const state = useSave();
  /** submit sends every field, so a cleared one is cleared in the shop too. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = Object.fromEntries(fields.map(({ key }) => [key, String(form.get(key) ?? "").trim()])) as AdminSettings["contact"];
    void state.save("Saved. The shop shows it now.", async () => onSaved(await saveSettings("contact", next)));
  }
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <p className="text-sm text-neutral-600">An empty field is not shown in the shop.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map(({ key, label, hint, max, wide }) => (
          <label key={key} className={`grid content-start gap-1 text-sm font-bold ${wide ? "sm:col-span-2" : ""}`}>{label}
            <input name={key} className={input} maxLength={max} defaultValue={contact[key]} />
            {hint ? <span className="font-normal text-neutral-600">{hint}</span> : null}
          </label>
        ))}
      </div>
      <SaveRow state={state} />
    </form>
  );
}
