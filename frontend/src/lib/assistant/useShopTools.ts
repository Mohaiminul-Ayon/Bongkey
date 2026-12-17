"use client";

import { useRef, type MutableRefObject } from "react";
import { usePathname } from "next/navigation";
import { fetchPaymentOptions, fetchProduct, fetchProducts, searchAssistantFrames } from "@/lib/api";
import { useCart } from "@/lib/cart";
import type { Product } from "@/lib/products";
import { useWishlist } from "@/lib/wishlist";
import type { LensControl } from "./lensBridge";
import type { ToolRunner } from "./liveSession";
import { matchFrame } from "./matchFrame";
import { useNavigator } from "./useNavigator";

type Result = Record<string, unknown>;

// Every answer starts with status, so the instructions can tell the assistant what each one means.
const fail = (message: string): Result => ({ status: "error", message });

/** inStock reads a frame option's stock the same way the product page does. */
function inStock(product: Product) {
  return (product.stockQuantity ?? 0) > 0;
}

/** option finds the colour/size option a slug names inside a fetched frame; the frame itself is one of its options. */
function option(frame: Product, slug: string) {
  return frame.variants?.find((item) => item.slug === slug) ?? (frame.slug === slug ? frame : undefined);
}

/** summary keeps only what the assistant should say aloud: no image lists, ids or stock counts. */
function summary(frame: Product) {
  const options = frame.variants?.length ? frame.variants : [frame];
  return {
    name: frame.name, slug: frame.slug, description: frame.description, material: frame.material,
    lens_width: frame.lensWidth, bridge_width: frame.bridgeWidth, temple_length: frame.templeLength,
    options: options.map((item) => ({ slug: item.slug, colour: item.color, size: item.size, price: item.price, old_price: item.oldPrice || undefined, in_stock: inStock(item) })),
  };
}

/** readScreen lists the frames the customer can see, in reading order, so "the first one" means what they mean. */
function readScreen(pathname: string): Result {
  const seen = new Set<string>();
  const frames: { position: number; name: string; slug: string; visible: boolean }[] = [];
  for (const link of document.querySelectorAll<HTMLAnchorElement>("a.product-card-link")) {
    const slug = link.getAttribute("href")?.split("/products/")[1]?.split(/[?#]/)[0];
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const box = link.getBoundingClientRect();
    const visible = box.bottom > 0 && box.top < window.innerHeight && box.width > 0;
    frames.push({ position: frames.length + 1, name: link.textContent?.trim().slice(0, 80) ?? slug, slug, visible });
  }
  const onProduct = pathname.startsWith("/products/") ? pathname.split("/")[2] : undefined;
  return { status: "ok", page: pathname, product_open: onProduct, frames: frames.slice(0, 16) };
}

/** settle waits for the panel to show what an action changed: React applies the click on its next render. */
const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

/** waitForLens waits up to a few seconds for the lens panel to open and load, for example after a page change. */
async function waitForLens(lens: MutableRefObject<LensControl | null>, limit: number, pastType = false) {
  for (let waited = 0; waited < limit; waited += 100) {
    const state = lens.current?.read();
    // With powers the panel moves on from the type step by itself; wait for that so the answer shows the lens list.
    if (state && (state.step !== "type" || (state.options.length && !pastType))) return lens.current;
    await settle(100);
  }
  return lens.current;
}

/** useShopTools answers the assistant's tool calls with the same cart, wishlist and pages the customer uses.
 * Each tool checks its input; the server checks again for anything it serves. */
export function useShopTools(lens: MutableRefObject<LensControl | null>): ToolRunner {
  const pathname = usePathname();
  const { openPage } = useNavigator();
  const cart = useCart();
  const wishlist = useWishlist();
  // Slugs the shop returned in this conversation (search results, the screen, fetched frames).
  const known = useRef(new Set<string>());

  /** remember stores every slug inside a shop answer, frames and their options alike. */
  function remember(value: unknown) {
    if (Array.isArray(value)) value.forEach(remember);
    else if (value && typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) {
        if (key === "slug" && typeof inner === "string") known.current.add(inner);
        else remember(inner);
      }
    }
  }

  /** loadOption fetches the frame for a slug and finds that option; not_found when either is missing. */
  async function loadOption(slug: unknown) {
    if (typeof slug !== "string" || !slug) return { error: fail("A frame slug is needed.") };
    try {
      const frame = await fetchProduct(slug);
      remember(frame.variants ?? []);
      known.current.add(frame.slug);
      const chosen = option(frame, slug);
      return chosen ? { frame, chosen } : { error: { status: "not_found" } };
    } catch (error) {
      if ((error as { status?: number }).status === 404) return { error: { status: "not_found" } };
      throw error;
    }
  }

  return async (name, args) => {
    switch (name) {
      case "open_page": {
        // "The second one" opens straight from the screen, in one step, instead of reading the screen first.
        // The position wins over a slug: the model sometimes guesses a slug alongside it, the screen does not guess.
        let slug = args.slug as string | undefined;
        if (args.page === "product" && Number.isInteger(args.position)) {
          const frames = readScreen(pathname).frames as { slug: string; visible: boolean }[];
          const inView = frames.filter((frame) => frame.visible);
          slug = (inView.length ? inView : frames)[Number(args.position) - 1]?.slug;
          if (!slug) return fail(`There is no frame number ${args.position} on the screen.`);
          known.current.add(slug);
        }
        return { ...(await openPage({
          page: String(args.page ?? ""), slug,
          type: args.type as string | undefined, gender: args.gender as string | undefined, shape: args.shape as string | undefined,
          min_price: args.min_price as number | undefined, max_price: args.max_price as number | undefined,
          sort: args.sort as string | undefined, confirmed: args.confirmed === true,
        }, { known: typeof slug === "string" && known.current.has(slug) })) };
      }
      case "search_frames": {
        // Show while telling: the shop page opens with the same filters at the moment of the search, instead of
        // after the assistant finishes talking about the results. Colour has no shop filter, and unisex is not a
        // shop gender, so those only narrow the spoken results.
        const shown = await openPage({
          page: "shop", type: args.type as string | undefined,
          gender: args.gender === "men" || args.gender === "women" ? args.gender : undefined,
          shape: args.shape as string | undefined, min_price: args.min_price as number | undefined, max_price: args.max_price as number | undefined,
        });
        const result = await searchAssistantFrames(args);
        remember(result);
        return { status: "ok", result, shop_page: shown.status === "ok" ? "opened with these filters" : shown.status };
      }
      case "find_frame": {
        // Opens a frame the customer named, at once: one catalog read, no model round trip in between.
        const said = typeof args.name === "string" ? args.name.slice(0, 120) : "";
        const { best, candidates } = matchFrame(said, await fetchProducts());
        if (!best) return candidates.length ? { status: "need_choice", candidates: candidates.map((item) => ({ name: item.name, slug: item.slug })) } : { status: "not_found" };
        known.current.add(best.slug);
        const opened = await openPage({ page: "product", slug: best.slug }, { known: true });
        return { ...opened, name: best.name, slug: best.slug };
      }
      case "get_frame_details": {
        const found = await loadOption(args.slug);
        return found.error ?? { status: "ok", frame: summary(found.frame) };
      }
      case "get_screen": {
        const screen = readScreen(pathname);
        remember(screen.frames);
        return screen;
      }
      case "add_to_bag": {
        const found = await loadOption(args.slug);
        if (found.error) return found.error;
        const { frame, chosen } = found;
        if (!inStock(chosen)) {
          const others = (frame.variants ?? []).filter((item) => item !== chosen && inStock(item)).map((item) => ({ slug: item.slug, colour: item.color, size: item.size }));
          return { status: "sold_out", in_stock_options: others };
        }
        // Saying "add it" twice must not order a second pair; more pairs go through change_bag.
        if (cart.items.some((item) => item.product.slug === chosen.slug && !item.lens)) {
          cart.openBag();
          return { status: "ok", note: "Already in the bag, nothing added." };
        }
        cart.addItem(chosen);
        cart.openBag();
        return { status: "ok", added: { name: chosen.name, colour: chosen.color, size: chosen.size, price: chosen.price, lens: "Frame only" } };
      }
      case "get_bag":
        return {
          status: "ok",
          lines: cart.items.map((item, index) => ({ line: index + 1, name: item.product.name, colour: item.product.color, size: item.product.size, lens: !item.lens ? "Frame only" : item.lens.kind === "custom" ? item.lens.description : item.lens.name, lens_price: item.lens?.price, quantity: item.quantity, frame_price: item.product.price })),
          subtotal: cart.subtotal,
        };
      case "change_bag": {
        const line = Number(args.line);
        const quantity = Number(args.quantity);
        const item = cart.items[line - 1];
        if (!Number.isInteger(line) || !item) return fail(`There is no line ${args.line}. Use get_bag to read the line numbers.`);
        if (!Number.isInteger(quantity) || quantity < 0 || quantity > 10) return fail("Quantity must be a whole number from 0 to 10.");
        // A lens code is one agreed pair; more of it needs a new code from staff.
        if (item.lens?.kind === "custom" && quantity > 1) return fail("A custom lens is one pair. Offer WhatsApp for a second one.");
        if (quantity === 0) cart.removeItem(item.lineId);
        else cart.updateQuantity(item.lineId, quantity);
        cart.openBag();
        return { status: "ok", removed: quantity === 0 };
      }
      case "add_to_wishlist": {
        const found = await loadOption(args.slug);
        if (found.error) return found.error;
        if (!wishlist.has(found.chosen.slug)) wishlist.toggle(found.chosen.slug);
        return { status: "ok", saved: found.chosen.name };
      }
      case "open_lens_panel": {
        // Lenses go on a frame: the one named, else the frame page the customer is on.
        const onFrame = pathname.startsWith("/products/") ? pathname.split("/")[2] : undefined;
        if (!args.slug && !onFrame) return fail("No frame is chosen yet. Help the customer pick a frame first; lenses go on a frame.");
        const found = await loadOption(args.slug || onFrame);
        if (found.error) return found.error;
        const request = { page: "product", slug: found.chosen.slug, lens: true, right_eye: args.right_eye as number | undefined, left_eye: args.left_eye as number | undefined, confirmed: args.confirmed === true };
        const opened = await openPage(request, { known: true });
        if (opened.status !== "ok") return { ...opened };
        // A panel that was just closed is still giving its browser history step back; that can undo this link once.
        const withPowers = request.right_eye !== undefined || request.left_eye !== undefined;
        let panel = await waitForLens(lens, 1500, withPowers);
        if (!panel) {
          await openPage(request, { known: true });
          panel = await waitForLens(lens, 3000, withPowers);
        }
        return { ...opened, panel: panel?.read() ?? "The lens panel is still loading; use lens_panel read in a moment." };
      }
      case "lens_panel": {
        const panel = lens.current;
        if (!panel) return fail("The lens panel is not open. Use open_lens_panel first.");
        const action = String(args.action ?? "read");
        const power = (value: unknown) => (value === "unsure" ? "unsure" : typeof value === "number" ? value : undefined);
        const problem =
          action === "read" ? null
          : action === "choose_type" ? panel.chooseType(args.kind as "with_power" | "no_power" | "custom" | "code")
          : action === "choose_lens" ? panel.chooseLens(String(args.lens_id ?? ""))
          : action === "set_power" ? panel.setPowers(power(args.right_eye), power(args.left_eye))
          : action === "enter_code" ? panel.enterCode(String(args.code ?? ""))
          : action === "next" ? panel.next()
          : action === "back" ? panel.back()
          : action === "show_upload" ? panel.showUpload()
          : `Unknown action ${action}.`;
        // A code is checked with the server, so give it a moment before reading the result.
        await settle(action === "enter_code" ? 1200 : 120);
        const after = lens.current?.read();
        if (problem) return { status: "error", message: problem, panel: after };
        // A wrong lens code is only known after the server answers, so it shows up as the panel's problem.
        if (action === "enter_code" && after?.problem) return { status: "error", message: after.problem, panel: after };
        return { status: "ok", panel: after ?? "The lens panel closed (the frame and lens went in the bag)." };
      }
      case "go_to_checkout":
        if (!cart.items.length) return fail("The bag is empty. Help the customer choose a frame first.");
        return { ...(await openPage({ page: "checkout" })) };
      case "get_shop_info":
        if (args.topic === "delivery") {
          const settings = cart.deliverySettings;
          if (!settings) return fail("Delivery charges could not load. Offer WhatsApp.");
          return { status: "ok", inside_dhaka_taka: settings.delivery_fee, outside_dhaka_taka: settings.outside_dhaka_fee, cash_on_delivery: "Frame-only orders can be paid in cash on delivery." };
        }
        if (args.topic === "payment") {
          const options = await fetchPaymentOptions();
          return { status: "ok", cash_on_delivery: "for frame-only orders", bkash: options.bkash };
        }
        if (args.topic === "returns") return { ...(await openPage({ page: "return_policy" })), note: "The rules are on the page now; point the customer to them." };
        return fail("Topic must be delivery, payment or returns.");
      default:
        return fail(`Unknown tool ${name}.`);
    }
  };
}
