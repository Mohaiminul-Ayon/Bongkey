import type { OrderTracking } from "@/lib/api";

type OrderTimelineProps = {
  status: string;
  tracking: OrderTracking;
};

// The order's steps in the owner's status order; "preparing" is shown to customers as "Packed".
const steps = [
  ["pending", "Order placed", "placed_at"],
  ["confirmed", "Confirmed", "confirmed_at"],
  ["preparing", "Packed", "preparing_at"],
  ["shipped", "Shipped", "shipped_at"],
  ["delivered", "Delivered", "delivered_at"],
] as const;

/** formatStepDate shows a short Bangladesh date and time, or nothing for older orders without a saved time. */
function formatStepDate(value: string | null) {
  return value ? new Date(value).toLocaleString("en-BD", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
}

// endings are the states where the normal steps no longer apply; the words are for the customer.
const endings: Record<string, string> = {
  returned: "This parcel came back to us. Contact us if you still want it.",
  lost: "The courier could not find this parcel. We are sorting it out and will call you.",
};

/** OrderTimeline shows how far an order has come, when each step happened, and the courier tracking. */
export function OrderTimeline({ status, tracking }: OrderTimelineProps) {
  if (status === "cancelled") {
    return <p className="rounded-md bg-red-50 p-4 font-bold text-red-700">This order was cancelled{tracking.cancelled_at ? ` on ${formatStepDate(tracking.cancelled_at)}` : ""}.</p>;
  }
  if (endings[status]) return <p className="rounded-md bg-amber-50 p-4 font-bold text-[#7b531c]">{endings[status]}</p>;
  // A failed delivery is still a shipped parcel: the courier has it.
  const reached = steps.findIndex(([value]) => value === (status === "delivery_failed" ? "shipped" : status));
  return (
    <div className="grid gap-4">
      <ol className="grid grid-cols-5 gap-1 text-center text-xs" aria-label="Order progress">
        {steps.map(([value, label, field], index) => {
          const done = index <= reached;
          return (
            <li key={value} aria-current={index === reached ? "step" : undefined} className="grid justify-items-center gap-1">
              <span className={`grid h-8 w-8 place-items-center rounded-full border-2 text-sm font-black ${done ? "border-[var(--foreground)] bg-[var(--foreground)] text-[var(--inverse)]" : "border-neutral-300 text-neutral-400"}`}>{done ? "✓" : index + 1}</span>
              <span className={done ? "font-bold" : "text-neutral-500"}>{label}</span>
              <span className="text-neutral-500">{done ? formatStepDate(tracking[field]) : ""}</span>
            </li>
          );
        })}
      </ol>
      {status === "delivery_failed" ? <p className="rounded-md bg-amber-50 p-3 text-sm font-bold text-[#7b531c]">The courier could not hand over the parcel. We will call you to agree a new time.</p> : null}
      {tracking.courier || tracking.tracking_code ? (
        <p className="rounded-md bg-[var(--surface-raised)] p-3 text-sm">
          Courier: <strong>{tracking.courier || "—"}</strong>
          {tracking.tracking_code ? <> · Tracking code: <strong className="font-mono">{tracking.tracking_code}</strong></> : null}
          {tracking.tracking_url ? <> · <a className="font-bold underline" href={tracking.tracking_url} target="_blank" rel="noopener noreferrer">Track with the courier</a></> : null}
        </p>
      ) : null}
    </div>
  );
}
