"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import type { StatusDetails } from "@/lib/api";

export const orderStatusLabel: Record<string, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  preparing: "Preparing",
  shipped: "Shipped",
  delivered: "Delivered",
  delivery_failed: "Delivery failed",
  returned: "Returned to us",
  lost: "Lost in transit",
  cancelled: "Cancelled",
};

/** failReasonLabel names why a courier could not hand over a parcel. */
export const failReasonLabel: Record<string, string> = {
  not_home: "Not home or phone off",
  refused: "Customer refused it",
  wrong_address: "Wrong address or phone",
  other: "Something else",
};

// nextSteps mirrors the backend state machine; the server still checks every change.
const nextSteps: Record<string, { status: string; label: string; danger?: boolean }[]> = {
  pending: [{ status: "confirmed", label: "Mark Confirmed" }, { status: "cancelled", label: "Cancel order", danger: true }],
  confirmed: [{ status: "preparing", label: "Mark Preparing" }, { status: "cancelled", label: "Cancel order", danger: true }],
  preparing: [{ status: "shipped", label: "Mark Shipped" }],
  shipped: [{ status: "delivered", label: "Mark Delivered" }, { status: "delivery_failed", label: "Delivery failed", danger: true }, { status: "lost", label: "Parcel lost", danger: true }],
  delivery_failed: [{ status: "shipped", label: "Ship again" }, { status: "returned", label: "Parcel is back", danger: true }, { status: "lost", label: "Parcel lost", danger: true }],
  lost: [{ status: "preparing", label: "Send a replacement" }, { status: "returned", label: "Found, parcel is back", danger: true }],
};

// question is asked before steps that move stock or cannot be undone; other steps need none.
function question(from: string, to: string, orderNumber: string) {
  if (to === "cancelled") return `Cancel ${orderNumber} and restore its stock?`;
  if (to === "lost") return `Mark the parcel of ${orderNumber} as lost by the courier?`;
  if (from === "lost" && to === "preparing") return `Pack a replacement for ${orderNumber}? The frames are taken from stock again.`;
  return "";
}

const dark = "rounded-md bg-neutral-950 px-3 py-2 text-sm font-bold text-white disabled:opacity-50";
const red = "rounded-md border border-red-300 px-3 py-2 text-sm font-bold text-red-700 disabled:opacity-50";

type Props = {
  order: { id: number; order_number: string; order_status: string; payment_status: string };
  /** items are the order lines staff check when a parcel comes back; without them that step links to the order page. */
  items?: { id: number; product_name: string; lens_kind: string; quantity: number }[];
  /** onHold means a frame is missing, so the order can only be cancelled. */
  onHold?: boolean;
  busy: boolean;
  /** onChange performs the status change; the parent owns the request and the error message. */
  onChange: (status: string, details?: StatusDetails) => void;
};

/** OrderStatusActions shows the next fulfilment steps for one order. A failed delivery asks why, and a parcel that
 * came back asks which frames can be sold again. Confirm waits while a bKash payment is due, so staff don't press a
 * button the server will refuse. */
export function OrderStatusActions({ order, items, onHold = false, busy, onChange }: Props) {
  const [asking, setAsking] = useState<"" | "delivery_failed" | "returned">("");
  const waitingForPayment = order.payment_status === "advance_due";
  const steps = onHold ? [{ status: "cancelled", label: "Cancel order", danger: true }] : nextSteps[order.order_status] ?? [];
  const shown = steps.filter((step) => !(step.status === "confirmed" && waitingForPayment));

  // choose opens the matching small form, or asks first where a mistake is costly.
  function choose(status: string) {
    if (status === "delivery_failed" || status === "returned") {
      setAsking(status);
      return;
    }
    const text = onHold ? `Cancel ${order.order_number}? The missing frame stays out of stock, and you return everything the customer paid.` : question(order.order_status, status, order.order_number);
    if (text && !window.confirm(text)) return;
    onChange(status);
  }

  // answer sends the chosen reason or the frames that are fit to sell.
  function answer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onChange(asking, asking === "returned" ? { sellable_items: form.getAll("sellable").map(Number) } : { reason: String(form.get("reason")) });
    setAsking("");
  }

  if (asking) {
    return (
      <form onSubmit={answer} className="grid w-full gap-3 rounded-md border border-neutral-300 p-4 text-sm">
        {asking === "delivery_failed" ? (
          <fieldset className="grid gap-2">
            <legend className="mb-2 font-black">Why did the delivery fail?</legend>
            {Object.entries(failReasonLabel).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2"><input type="radio" name="reason" value={value} required />{label}</label>
            ))}
          </fieldset>
        ) : (
          <fieldset className="grid gap-2">
            <legend className="mb-2 font-black">Open the parcel and tick what you can sell again</legend>
            {items?.map((item) => (
              <label key={item.id} className="flex items-start gap-2">
                <input type="checkbox" name="sellable" value={item.id} className="mt-1" />
                <span>{item.product_name} × {item.quantity}{item.lens_kind !== "none" ? <span className="block text-neutral-600">Has the customer&apos;s lenses. Tick it only if you can sell the frame without them.</span> : null}</span>
              </label>
            ))}
            <p className="text-neutral-600">Ticked frames go back in stock. Leave damaged ones unticked. This step cannot be undone.</p>
          </fieldset>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className={dark}>Save</button>
          <button type="button" onClick={() => setAsking("")} className="rounded-md border border-neutral-300 px-3 py-2 text-sm font-bold">Back</button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {shown.map((step) => step.status === "returned" && !items ? (
        <Link key={step.status} href={`/admin/orders/${order.id}`} className={red}>{step.label}</Link>
      ) : (
        <button key={step.status} type="button" disabled={busy} onClick={() => choose(step.status)} className={step.danger ? red : dark}>{step.label}</button>
      ))}
      {order.order_status === "pending" && waitingForPayment && !onHold ? <span className="text-sm font-semibold text-[#7b531c]">Confirm after the bKash payment is approved</span> : null}
      {steps.length === 0 ? <span className="text-sm font-semibold text-neutral-500">No further fulfillment action</span> : null}
    </div>
  );
}
