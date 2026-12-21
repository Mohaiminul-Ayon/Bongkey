"use client";

import { useEffect, useState } from "react";
import { fetchShop, type ShopSettings } from "@/lib/api";

// One request per visit: every page reads the owner's settings from the same answer.
let loaded: Promise<ShopSettings> | null = null;

// What pages show when the settings cannot be read: no contact, no promise about days, and only the frames on the home page.
const unknown: ShopSettings = {
  contact: { phone: "", whatsapp: "", email: "", address: "", about: "", facebook: "", instagram: "", youtube: "", tiktok: "" },
  home: [{ key: "frames", show: true, title: "All", accent: "frames", items: [{ title: "All" }] }],
  policy: { exchange_days: 0, problem_days: 0, sections: [] },
};

/** forgetShop makes the next shop page ask the server again; the admin pages call it after a change. */
export function forgetShop() {
  loaded = null;
}

/** useShop reads the owner's contact details, home page and return policy; null while loading. A failed request gives
 * the bare minimum, and the next page tries again. */
export function useShop() {
  const [shop, setShop] = useState<ShopSettings | null>(null);
  useEffect(() => {
    let active = true;
    loaded ??= fetchShop();
    loaded.then((value) => { if (active) setShop(value); }).catch(() => {
      loaded = null;
      if (active) setShop(unknown);
    });
    return () => { active = false; };
  }, []);
  return shop;
}

/** withDays puts the owner's return limits into a text that mentions them. */
export function withDays(text: string, policy: ShopSettings["policy"]) {
  return text.replaceAll("{exchange_days}", String(policy.exchange_days)).replaceAll("{problem_days}", String(policy.problem_days));
}
