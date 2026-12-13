import { failReasonLabel } from "@/components/OrderStatusActions";
import { recordOrderCall, type OrderEvent } from "@/lib/api";

const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" });

const eventLabel: Record<string, string> = {
  call_no_answer: "Called, no answer",
  call_wrong_number: "Called, wrong number",
  call_reached: "Called, talked to the customer",
  delivery_failed: "Delivery failed",
  shipped_again: "Shipped again",
  returned: "Parcel came back",
  lost: "Parcel lost by the courier",
  replacement: "Replacement being packed",
  not_in_stock: "Not in stock",
  stock_found: "Back in stock",
  refunded: "Refund sent",
  address_changed: "Delivery details changed",
};

/** missedCalls counts calls that did not reach the customer since the last one that did. */
function missedCalls(events: OrderEvent[]) {
  return events.reduce((missed, event) => event.kind === "call_reached" ? 0 : event.kind.startsWith("call_") ? missed + 1 : missed, 0);
}

type Props = {
  orderId: number;
  status: string;
  events: OrderEvent[];
  busy: boolean;
  run: (action: () => Promise<unknown>) => Promise<void>;
};

/** OrderHistoryBox records a call with one press while staff still need to reach the customer, and lists what happened
 * to the order. Customers never see it. */
export function OrderHistoryBox({ orderId, status, events, busy, run }: Props) {
  const canCall = status === "pending" || status === "delivery_failed";
  if (!canCall && events.length === 0) return null;
  const missed = missedCalls(events);
  return (
    <div className="rounded-xl bg-white p-6 shadow-sm">
      <h2 className="text-xl font-black">Calls and history</h2>
      {canCall ? (
        <>
          <p className="mt-1 text-sm text-neutral-600">Press one after every call, so the next person knows.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {([["reached", "Talked"], ["no_answer", "No answer"], ["wrong_number", "Wrong number"]] as const).map(([result, label]) => (
              <button key={result} type="button" disabled={busy} onClick={() => void run(() => recordOrderCall(orderId, result))} className="rounded-md border border-neutral-300 px-3 py-2 text-sm font-bold disabled:opacity-50">{label}</button>
            ))}
          </div>
        </>
      ) : null}
      {status === "pending" && missed >= 3 ? <p className="mt-3 rounded-md bg-amber-50 p-3 text-sm font-bold text-[#7b531c]">{missed} calls without reaching the customer. Try WhatsApp once, then cancel the order to free its stock.</p> : null}
      {events.length > 0 ? (
        <ol className="mt-4 grid gap-2 text-sm">
          {events.map((event, index) => (
            <li key={index} className="flex flex-wrap justify-between gap-2 border-t pt-2">
              <span><strong>{eventLabel[event.kind] ?? event.kind}</strong>{event.detail ? `: ${failReasonLabel[event.detail] ?? event.detail}` : ""}</span>
              <span className="text-neutral-500">{when.format(new Date(event.created_at))}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
