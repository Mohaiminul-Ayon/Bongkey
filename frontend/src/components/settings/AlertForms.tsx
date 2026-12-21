import { type FormEvent, useState } from "react";
import { SaveRow } from "@/components/settings/SaveRow";
import { fetchAssistantStatus, saveSettings, type AdminSettings } from "@/lib/api";
import { useSave } from "@/lib/useSave";

const input = "w-full max-w-sm rounded-md border border-neutral-300 px-3 py-2 font-normal";

/** AlertsForm sets where the owner gets emails. */
export function AlertsForm({ alerts, onSaved }: { alerts: AdminSettings["alerts"]; onSaved: (settings: AdminSettings) => void }) {
  const state = useSave();
  /** submit saves the address and the new-order switch. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void state.save("Saved.", async () => onSaved(await saveSettings("alerts", { email: String(form.get("email") ?? "").trim(), new_orders: form.get("new_orders") === "on" })));
  }
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <h2 className="text-xl font-black">Emails to you</h2>
      <label className="grid gap-1 text-sm font-bold">Your email<input name="email" type="email" maxLength={254} defaultValue={alerts.email} className={input} />
        <span className="font-normal text-neutral-600">bKash payments, call-backs, return requests and the 9 PM summary go here. Empty turns all of them off. Customers never see it.</span>
      </label>
      <label className="flex items-center gap-2 text-sm font-bold"><input name="new_orders" type="checkbox" className="size-5" defaultChecked={alerts.new_orders} />Email me at once for every new website order</label>
      <SaveRow state={state} label="Save emails" />
    </form>
  );
}

/** AssistantForm switches the voice helper and limits how many conversations it may start in a day. */
export function AssistantForm({ assistant, onSaved }: { assistant: AdminSettings["assistant"]; onSaved: (settings: AdminSettings) => void }) {
  const [warning, setWarning] = useState("");
  const state = useSave();
  /** submit saves, then asks the shop whether she really works, because she also needs a key on the server. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = { on: form.get("on") === "on", daily_limit: Number(form.get("daily_limit")) };
    setWarning("");
    void state.save("Saved.", async () => {
      onSaved(await saveSettings("assistant", next));
      if (next.on && !(await fetchAssistantStatus()).enabled) setWarning("She is on, but the server has no Gemini key yet, so customers cannot talk to her.");
    });
  }
  return (
    <form className="grid gap-4 border-t pt-8" onSubmit={submit}>
      <h2 className="text-xl font-black">Voice helper</h2>
      <label className="flex items-center gap-2 text-sm font-bold"><input name="on" type="checkbox" className="size-5" defaultChecked={assistant.on} />Customers can talk to the Bongkey girl</label>
      <label className="grid gap-1 text-sm font-bold">Conversations a day, at most<input name="daily_limit" type="number" min={1} max={5000} required defaultValue={assistant.daily_limit} className={input} />
        <span className="font-normal text-neutral-600">For the whole shop. It keeps the Gemini bill small.</span>
      </label>
      {warning ? <p role="alert" className="text-sm font-bold text-[#7b531c]">{warning}</p> : null}
      <SaveRow state={state} label="Save voice helper" />
    </form>
  );
}
