"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { fetchProduct } from "@/lib/api";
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

      router.push(target.path);
      setAnnouncement(`Opened ${target.path}`);
      return { status: "ok", now_on: target.path };
    },
    [pathname, router],
  );

  return { openPage, announcement };
}
