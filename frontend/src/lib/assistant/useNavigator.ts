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
    async (request: OpenPageRequest, options: { known?: boolean } = {}): Promise<OpenPageResult> => {
      const target = pagePath(request);
      if (!target.ok) return { status: "error", now_on: pathname, message: target.message };

      const leavingCheckout = pathname === "/checkout" && target.path.split("?")[0] !== "/checkout";
      // The shopper may be mid-order: the assistant must ask before taking them away.
      if (leavingCheckout && !request.confirmed) {
        return { status: "need_choice", now_on: pathname, message: "Ask the customer before leaving checkout." };
      }

      // A slug the shop itself just returned (search, screen) is known to exist; skipping the check saves a round trip.
      if (request.page === "product" && !options.known) {
        try {
          await fetchProduct(request.slug!);
        } catch (error) {
          const status = (error as { status?: number }).status;
          if (status === 404) return { status: "not_found", now_on: pathname, message: "No such product." };
          return { status: "error", now_on: pathname, message: "Could not check the product." };
        }
      }

      closeBag();
      router.push(target.path);
      setAnnouncement(`Opened ${target.path}`);
      return { status: "ok", now_on: target.path };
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
      // The Navigation API lists only this shop's entries, so canGoBack is false when Back would leave the site.
      // shortcut: browsers without it (older Safari, Firefox) get the home page instead of the previous page.
      const navigation = (window as unknown as { navigation?: { canGoBack: boolean } }).navigation;
      if (!navigation?.canGoBack) {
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
