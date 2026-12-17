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

/** LensBridge connects the open lens panel to the assistant: the panel fills control while it is on screen (null when
 * closed), and calls fileAdded when the customer attaches a prescription so the assistant can confirm it. */
export const LensBridge = createContext<{ control: MutableRefObject<LensControl | null>; fileAdded: (fileName: string) => void } | null>(null);
