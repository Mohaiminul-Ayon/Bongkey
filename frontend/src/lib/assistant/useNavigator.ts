"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { fetchProduct } from "@/lib/api";
import { useCart } from "@/lib/cart";
import { pagePath, type OpenPageRequest } from "./navigator";

export type OpenPageResult = {
  status: "ok" | "not_found" | "need_choice" | "error";
  now_on: string;
  message?: string;
  /** opened is the frame now on screen, so the assistant names the frame the customer actually sees. */
  opened?: string;
};

/** useNavigator runs the assistant's open_page tool with client-side navigation, so the conversation never reloads. */
export function useNavigator() {
  const router = useRouter();
  const pathname = usePathname();
  // The bag panel covers the page; it closes on every page change so the customer sees what the assistant opened.
  const { closeBag } = useCart();
  // announcement is read by a later aria-live region so screen-reader users hear the page change.
  const [announcement, setAnnouncement] = useState("");

  /** openPage checks the request, guards checkout and product existence, then moves to the page. */
  const openPage = useCallback(
    async (request: OpenPageRequest, options: { known?: boolean; name?: string } = {}): Promise<OpenPageResult> => {
      const target = pagePath(request);
      if (!target.ok) return { status: "error", now_on: pathname, message: target.message };

      const leavingCheckout = pathname === "/checkout" && target.path.split("?")[0] !== "/checkout";
      // The shopper may be mid-order: the assistant must ask before taking them away.
      if (leavingCheckout && !request.confirmed) {
        return { status: "need_choice", now_on: pathname, message: "Ask the customer before leaving checkout." };
      }

      // A slug the shop itself just returned (search, screen) is known to exist; skipping the check saves a round trip.
      let opened = options.name;
      if (request.page === "product" && !options.known) {
        try {
          opened = (await fetchProduct(request.slug!)).name;
        } catch (error) {
          const status = (error as { status?: number }).status;
          if (status === 404) return { status: "not_found", now_on: pathname, message: "No such product." };
          return { status: "error", now_on: pathname, message: "Could not check the product." };
        }
      }

      closeBag();
      // The same shop list again stays where it is: a push would jump it back to the top, away from the frames in view.
      const same = request.page === "shop" && window.location.pathname + window.location.search === target.path;
      if (!same) router.push(target.path);
      setAnnouncement(`Opened ${target.path}`);
      return { status: "ok", now_on: target.path, ...(request.page === "product" && opened ? { opened } : {}) };
    },
    [pathname, router, closeBag],
  );

  /** goBack returns to the previous page of this visit, like the browser's Back button, with the same checkout guard.
   * It never leaves the shop: that would end the conversation. */
  const goBack = useCallback(
    async (confirmed: boolean): Promise<OpenPageResult> => {
      if (pathname === "/checkout" && !confirmed) {
        return { status: "need_choice", now_on: pathname, message: "Ask the customer before leaving checkout." };
      }
      // Back may only move within this page load: an earlier load of the shop (a typed address, a reload) or another
      // site would reload the page and end the conversation. The Navigation API says which entry is which.
      // shortcut: browsers without it (older Safari, Firefox) get the home page instead of the previous page.
      type Entry = { index: number; sameDocument: boolean };
      const navigation = (window as unknown as { navigation?: { currentEntry: Entry | null; entries: () => Entry[] } }).navigation;
      const index = navigation?.currentEntry?.index ?? -1;
      const previous = index > 0 ? navigation?.entries()[index - 1] : undefined;
      if (!previous?.sameDocument) {
        if (pathname === "/") return { status: "error", now_on: pathname, message: "This is the first page of the visit; there is no page before it." };
        closeBag();
        router.push("/");
        return { status: "ok", now_on: "/" };
      }
      const before = window.location.href;
      closeBag();
      router.back();
      // Back is asynchronous; wait briefly so the answer names the page the customer now sees.
      for (let waited = 0; waited < 1500 && window.location.href === before; waited += 25) await new Promise((resolve) => setTimeout(resolve, 25));
      const now = window.location.pathname + window.location.search;
      setAnnouncement(`Opened ${now}`);
      return { status: "ok", now_on: now };
    },
    [pathname, router, closeBag],
  );

  return { openPage, goBack, announcement };
}
