"use client";

import { createContext, type MutableRefObject } from "react";

/** LensState is what the assistant can see of the open lens panel. Powers are shown as the customer sees them. */
export type LensState = {
  step: "type" | "package" | "power" | "custom" | "code" | "review";
  title: string;
  /** options are the choices on this step: lens types on "type", lenses on "package". */
  options: { id: string; name: string; price?: number; note?: string }[];
  lens?: { name: string; price: number };
  right_eye?: string;
  left_eye?: string;
  prescription_file?: string;
  problem?: string;
  /** next is the main button's label on this step, and whether it can be pressed now. */
  next?: { label: string; ready: boolean };
};

/** LensControl lets the assistant act on the open lens panel the same way the customer's taps do. */
export type LensControl = {
  read: () => LensState;
  chooseType: (kind: "with_power" | "no_power" | "custom" | "code") => string | null;
  chooseLens: (id: string) => string | null;
  setPowers: (right?: number | "unsure", left?: number | "unsure") => string | null;
  enterCode: (code: string) => string | null;
  next: () => string | null;
  back: () => string | null;
  showUpload: () => string | null;
};

/** CheckoutState is what the assistant can see of the checkout form. Personal details are reported only as filled or
 * not, so the customer's name, phone and address never go to the voice service. */
export type CheckoutState = {
  filled: { name: boolean; phone: boolean; phone_valid: boolean; email: boolean; address: boolean };
  district?: string;
  subtotal: number;
  discount: number;
  delivery_fee?: number;
  total?: number;
  coupon?: string;
  coupon_note?: string;
  payment: { method: "cash_on_delivery" | "bkash"; bkash_available: boolean; lens_order: boolean; pay_first?: number };
  prescriptions_missing: string[];
  prices: "checking" | "ready" | "failed";
  /** missing lists what still stops the customer from pressing Place order. */
  missing: string[];
  error?: string;
};

/** CheckoutField is a part of the checkout form the assistant can scroll to and focus for the customer. */
export type CheckoutField = "name" | "phone" | "email" | "address" | "district" | "note" | "prescription" | "coupon" | "payment" | "order_button";

/** CheckoutControl lets the assistant read the checkout and make the choices a voice can make safely. It can never type
 * personal details or place the order: the customer does both. Each action returns a problem to say, or null. */
export type CheckoutControl = {
  read: () => CheckoutState;
  setDistrict: (name: string) => string | null;
  choosePayment: (method: "cash_on_delivery" | "bkash") => string | null;
  applyCoupon: (code: string) => Promise<string | null>;
  showField: (field: CheckoutField) => string | null;
};

/** PageBridge connects on-screen forms to the assistant: each form fills its ref while it is on screen (null when gone),
 * and notify tells the conversation about something the customer did, like attaching a prescription. */
export const PageBridge = createContext<{
  lens: MutableRefObject<LensControl | null>;
  checkout: MutableRefObject<CheckoutControl | null>;
  notify: (text: string) => void;
} | null>(null);
