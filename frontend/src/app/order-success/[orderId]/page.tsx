"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { BkashPaymentBox } from "@/components/BkashPaymentBox";
import { Button } from "@/components/Button";
import { CheckoutSteps } from "@/components/CheckoutSteps";
import { OrderTimeline } from "@/components/OrderTimeline";
import { ReturnRequestForm } from "@/components/ReturnRequestForm";
import { downloadInvoice, downloadOrderSlip, fetchOrder, requestEmailCode, requestReturn, verifyEmailCode, type OrderTracking } from "@/lib/api";
import { formatPrice } from "@/lib/products";
import { whatsAppLink, whatsAppNumber } from "@/lib/whatsapp";

type Order = {
  id: number;
  order_number: string;
  invoice_number: string;
  customer_name: string;
  customer_phone: string;
  shipping_address: string;
  city: string;
  subtotal: number;
  discount: number;
  coupon_code: string;
  delivery_fee: number;
  total: number;
  order_status: string;
  lens_order: boolean;
  pay_in_advance: boolean;
  lens_price_pending: boolean;
  lens_agreed?: boolean;
  tracking: OrderTracking;
};

/** orderChatLink opens a chat that already names the order, so the moderator can find it in admin. */
function orderChatLink(order: Order) {
  return whatsAppLink(order.lens_price_pending
    ? `Hi Bongkey, my order is ${order.order_number}. I'd like to discuss my lens and its price.`
    : `Hi Bongkey, my order is ${order.order_number}. I have a question about my lens order.`);
}

/** OrderSuccessPage loads private order details using this session's guest token. */
export default function OrderSuccessPage() {
  const params = useParams<{ orderId: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [accessToken, setAccessToken] = useState("");

  /** saveFile downloads the order slip or, once the order is confirmed, the invoice, without a token URL. */
  async function saveFile(kind: "slip" | "invoice") {
    setBusy(true);
    setError("");
    try {
      await (kind === "slip" ? downloadOrderSlip(params.orderId, accessToken) : downloadInvoice(params.orderId, accessToken));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not download the file.");
    } finally {
      setBusy(false);
    }
  }

  /** sendRecoveryCode starts a fresh email check without exposing the order. */
  async function sendRecoveryCode() {
    setBusy(true);
    setError("");
    try {
      await requestEmailCode(email.trim());
      setCodeSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send email code.");
    } finally {
      setBusy(false);
    }
  }

  /** recoverOrder loads private details only after the email proof matches this order. */
  async function recoverOrder() {
    setBusy(true);
    setError("");
    try {
      const { email_proof } = await verifyEmailCode(email.trim(), code.trim());
      setOrder(await fetchOrder(params.orderId, email_proof));
      setAccessToken(email_proof);
    } catch {
      setError("Email verification failed or this email does not belong to this order.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let token: string | null;
    try {
      sessionStorage.removeItem("bongkey_last_order");
      token = sessionStorage.getItem(`bongkey_order_access_${params.orderId}`);
    } catch {
      setError("Order access is unavailable in this browser session. Please contact support.");
      return;
    }
    if (!token) {
      setError("Order access is unavailable in this browser session. Please contact support.");
      return;
    }
    setAccessToken(token);
    fetchOrder(params.orderId, token)
      .then(setOrder)
      .catch(() => setError("Could not load this order. Please contact support if the problem continues."));
  }, [params.orderId]);

  return (
    <section className="store-flow store-flow--narrow">
      <div className="rounded-xl bg-white p-6 shadow-sm">
        <CheckoutSteps current={3} />
        <h1 className="mt-2 text-4xl font-black text-neutral-950">Thank you for ordering from Bongkey.</h1>
        {order ? (
          <div className="mt-6 grid gap-3 text-sm">
            <div className="rounded-md bg-[var(--surface-raised)] p-4">
              <p className="font-black">Order: {order.order_number}</p>
              <p className="mt-1 font-black">Invoice: {order.invoice_number}</p>
            </div>
            {/* The payment step comes first: it is what the customer does here. */}
            {order.lens_order ? (
              <div className="mt-4 rounded-md bg-amber-50 p-4 font-semibold text-[#7b531c]">
                <p>{order.lens_agreed ? "Your lens is already agreed. Pay by bKash below and we start making it." : <>Next: we check your prescription{order.lens_price_pending ? " and confirm the final lens price by phone" : ""}, then you pay the advance by bKash below. We start making your lenses only after that.</>}</p>
                {order.lens_price_pending ? <p className="mt-2">The total shown is an estimate until we confirm the lens price.</p> : null}
                {whatsAppNumber ? <a className="site-button button-primary mt-3 inline-block" href={orderChatLink(order)} target="_blank" rel="noopener noreferrer">Chat on WhatsApp about order {order.order_number}</a> : <p className="mt-2">We will contact you on your phone number.</p>}
              </div>
            ) : null}
            {accessToken && !["cancelled", "returned", "lost"].includes(order.order_status) ? <BkashPaymentBox orderId={params.orderId} token={accessToken} orderNumber={order.order_number} total={order.total} lensOrder={order.lens_order} /> : null}
            {!order.pay_in_advance ? <p className="mt-4 rounded-md bg-amber-50 p-4 font-semibold text-[#7b531c]">Payment method: Cash on delivery. We call you to confirm the order; your invoice comes after that.</p> : null}
            <p className="mt-3"><strong>Name:</strong> {order.customer_name}</p>
            <p><strong>Phone:</strong> {order.customer_phone}</p>
            <p><strong>Address:</strong> {order.shipping_address}, {order.city}</p>
            <div className="mt-3 border-t pt-4">
              <div className="flex justify-between"><span>Subtotal</span><strong>{formatPrice(order.subtotal)}</strong></div>
              {order.discount > 0 ? <div className="mt-2 flex justify-between text-green-800"><span>{order.coupon_code ? `Coupon ${order.coupon_code}` : "Discount"}</span><strong>−{formatPrice(order.discount)}</strong></div> : null}
              <div className="mt-2 flex justify-between"><span>Delivery</span><strong>{formatPrice(order.delivery_fee)}</strong></div>
              <div className="mt-2 flex justify-between text-xl"><span className="font-black">Total</span><strong>{formatPrice(order.total)}</strong></div>
            </div>
            <div className="mt-4"><OrderTimeline status={order.order_status} tracking={order.tracking} /></div>
            {accessToken ? <ReturnRequestForm orderNumber={order.order_number} status={order.order_status} deliveredAt={order.tracking.delivered_at}
              send={(form) => requestReturn(params.orderId, accessToken, form)} /> : null}
            <div className="flex flex-wrap gap-3">
              <button type="button" disabled={busy || !accessToken} onClick={() => void saveFile("slip")} className="site-button button-primary w-fit disabled:opacity-50">Download order slip</button>
              {["confirmed", "preparing", "shipped", "delivery_failed", "delivered"].includes(order.order_status) ? (
                <button type="button" disabled={busy || !accessToken} onClick={() => void saveFile("invoice")} className="site-button button-secondary w-fit disabled:opacity-50">Download invoice PDF</button>
              ) : null}
            </div>
            {error ? <p role="alert" className="text-red-700">{error}</p> : null}
          </div>
        ) : error || codeSent ? (
          <div className="mt-5 space-y-3">
            {error ? <p role="alert" className="text-red-700">{error}</p> : null}
            <p className="text-sm text-neutral-600">Enter the email you verified during checkout to view this order again.</p>
            <label className="grid gap-2 text-sm font-bold">Verified email<input type="email" value={email} onChange={(event) => { setEmail(event.target.value); setCodeSent(false); setCode(""); }} className="rounded-md border border-neutral-300 px-4 py-3 font-normal" /></label>
            <button type="button" disabled={busy || !email.trim()} onClick={sendRecoveryCode} className="rounded-md border border-[#173c34] px-3 py-2 text-sm font-bold text-[#173c34] disabled:opacity-50">Send email code</button>
            {codeSent ? <p role="status" className="text-sm text-neutral-600">We sent a 6-digit code. Also check your Spam folder.</p> : null}
            {codeSent ? <div className="flex flex-wrap gap-3"><input aria-label="Email verification code" inputMode="numeric" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} className="w-32 rounded-md border border-neutral-300 px-3 py-2" placeholder="6-digit code" /><button type="button" disabled={busy || code.length !== 6} onClick={recoverOrder} className="site-button button-primary disabled:opacity-50">View order</button></div> : null}
          </div>
        ) : (
          <p className="mt-5 text-neutral-600">Loading invoice summary...</p>
        )}
        <Button className="mt-6" href="/products">Continue shopping</Button>
      </div>
    </section>
  );
}
