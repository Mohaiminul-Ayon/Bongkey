import { type FormEvent, useEffect, useState } from "react";
import { SaveRow } from "@/components/settings/SaveRow";
import { fetchDeliverySettings, fetchPaymentMethod, savePaymentMethod, updateDeliverySettings, type DeliverySettings, type PaymentMethod } from "@/lib/api";
import { useSave } from "@/lib/useSave";

const input = "w-full rounded-md border border-neutral-300 px-3 py-2 font-normal";

/** DeliveryForm sets the two delivery charges for new orders. */
export function DeliveryForm() {
  const [fees, setFees] = useState<DeliverySettings | null>(null);
  const [failed, setFailed] = useState(false);
  const state = useSave();
  useEffect(() => { fetchDeliverySettings().then(setFees).catch(() => setFailed(true)); }, []);

  /** submit sends both charges together; the server checks them again. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void state.save("Delivery charges saved.", () => updateDeliverySettings(Number(form.get("inside")), Number(form.get("outside"))));
  }

  if (failed) return <p role="alert" className="text-red-700">Could not load the delivery charges. Reload to retry.</p>;
  if (!fees) return <p className="text-sm">Loading…</p>;
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <h2 className="text-xl font-black">Delivery charge</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-bold">Inside Dhaka district (৳)<input name="inside" type="number" min={0} max={1000000} step={1} required defaultValue={fees.delivery_fee} className={input} /></label>
        <label className="grid gap-1 text-sm font-bold">Outside Dhaka (৳)<input name="outside" type="number" min={0} max={1000000} step={1} required defaultValue={fees.outside_dhaka_fee} className={input} /></label>
      </div>
      <p className="text-sm text-neutral-600">New orders use these. Orders already placed keep their charge.</p>
      <SaveRow state={state} label="Save charges" />
    </form>
  );
}

/** BkashForm switches bKash on and sets the receiving number and instructions. */
export function BkashForm() {
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [failed, setFailed] = useState("");
  const state = useSave();
  useEffect(() => { fetchPaymentMethod().then(setMethod).catch((error: Error) => setFailed(error.message)); }, []);

  /** submit sends the settings; the server checks the number and refuses "on" without one. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void state.save("bKash settings saved.", () => savePaymentMethod({ code: "bkash", enabled: form.get("enabled") === "on", account_number: String(form.get("account_number") ?? ""), instructions: String(form.get("instructions") ?? "") }));
  }

  if (failed) return <p role="alert" className="text-red-700">{failed}</p>;
  if (!method) return <p className="text-sm">Loading…</p>;
  return (
    <form className="grid gap-4 border-t pt-8" onSubmit={submit}>
      <h2 className="text-xl font-black">bKash</h2>
      <label className="flex items-center gap-2 font-bold"><input type="checkbox" name="enabled" className="size-5" defaultChecked={method.enabled} />Customers can pay by bKash</label>
      <p className="text-sm text-neutral-600">Fixed rule: orders with lenses pay the full total by bKash before you confirm them (collected by phone while bKash is off). Frame-only orders pay the delivery charge first, or everything if the customer picks bKash.</p>
      <label className="grid gap-1 text-sm font-bold">Receiving bKash number (personal, &quot;Send Money&quot;)
        <input name="account_number" defaultValue={method.account_number} inputMode="tel" placeholder="01XXXXXXXXX" className={`${input} max-w-xs`} />
      </label>
      <label className="grid gap-1 text-sm font-bold">Extra instructions for customers (optional)
        <textarea name="instructions" defaultValue={method.instructions} maxLength={1000} rows={3} placeholder="e.g. Please send the advance within 24 hours of our call." className={input} />
      </label>
      <SaveRow state={state} label="Save bKash" />
    </form>
  );
}
