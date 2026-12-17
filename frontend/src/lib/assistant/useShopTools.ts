"use client";

import { useRef, type MutableRefObject } from "react";
import { usePathname } from "next/navigation";
import { fetchPaymentOptions, fetchProduct, fetchProducts, searchAssistantFrames } from "@/lib/api";
import { useCart } from "@/lib/cart";
import type { Product } from "@/lib/products";
import { useWishlist } from "@/lib/wishlist";
import type { CheckoutControl, CheckoutField, LensControl } from "./pageBridge";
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
    const name = link.querySelector(".product-card-name")?.textContent?.trim() || slug;
    frames.push({ position: frames.length + 1, name, slug, visible });
  }
  const onProduct = pathname.startsWith("/products/") ? pathname.split("/")[2] : undefined;
  return { status: "ok", page: pathname, product_open: onProduct, frames: frames.slice(0, 16) };
}

/** scroller is what the customer would scroll now: an open panel's list, else the page. */
function scroller(): HTMLElement | null {
  const dialog = [...document.querySelectorAll<HTMLElement>("[role=dialog]")].pop();
  if (!dialog) return null;
  return [dialog, ...dialog.querySelectorAll<HTMLElement>("*")].find((element) => element.scrollHeight > element.clientHeight + 4 && getComputedStyle(element).overflowY !== "visible") ?? null;
}

/** scrollPage moves the page (or the open panel) like the customer's thumb and says what is in view afterwards. */
async function scrollPage(direction: string, pathname: string): Promise<Result> {
  const box = scroller();
  const height = box ? box.clientHeight : window.innerHeight;
  const top = box ? box.scrollTop : window.scrollY;
  const max = (box ? box.scrollHeight : document.documentElement.scrollHeight) - height;
  const to = direction === "top" ? 0 : direction === "bottom" ? max : direction === "up" ? top - height * 0.8 : direction === "down" ? top + height * 0.8 : NaN;
  if (Number.isNaN(to)) return fail("Direction must be up, down, top or bottom.");
  // An instant jump, not a smooth scroll: smooth scrolling can start late on heavy pages (the footer's film), and the
  // answer must say what is really in view.
  (box ?? window).scrollTo({ top: Math.max(0, Math.min(max, to)), behavior: "instant" });
  const position = () => (box ? box.scrollTop : window.scrollY);
  await settle(50);
  const now = position();
  const frames = (readScreen(pathname).frames as { name: string; slug: string; visible: boolean }[]).filter((frame) => frame.visible);
  return {
    status: "ok",
    at: now <= 2 ? "top" : now >= max - 2 ? "bottom" : "middle",
    ...(box ? { scrolled: "the open panel" } : {}),
    // Numbered like open_page position: 1 = the first frame the customer now sees.
    frames_in_view: frames.map((frame, index) => ({ position: index + 1, name: frame.name, slug: frame.slug })),
  };
}

/** pointTo brings a box, button or heading the customer named into view, focuses a text box so the keyboard opens,
 * and outlines it for a moment. It never clicks or types: the customer does that. */
function pointTo(what: string): Result {
  const want = what.toLowerCase().trim();
  if (!want) return fail("Say what to point at, like email or order number.");
  const scope = [...document.querySelectorAll<HTMLElement>("[role=dialog]")].pop() ?? document.querySelector("main") ?? document.body;
  const items = [...scope.querySelectorAll<HTMLElement>("label, button, a, h1, h2, h3, legend, input, textarea, select")]
    // Hidden boxes (the checkout's bot trap, hidden inputs) are never pointed at.
    .filter((element) => !element.closest("[aria-hidden=true]") && (element as HTMLInputElement).type !== "hidden")
    .filter((element) => element.offsetParent !== null || element.matches("input, textarea, select"))
    .map((element) => ({ element, text: (element.getAttribute("aria-label") ?? element.getAttribute("placeholder") ?? element.innerText ?? "").trim().replace(/\s+/g, " ") }))
    .filter((item) => item.text);
  const found = items.find((item) => item.text.toLowerCase() === want) ?? items.find((item) => item.text.toLowerCase().includes(want));
  if (!found) return fail(`Nothing called "${what}" on this page. On screen: ${[...new Set(items.map((item) => item.text.slice(0, 40)))].slice(0, 12).join(" | ")}`);
  const target = found.element instanceof HTMLLabelElement ? found.element.control ?? found.element : found.element;
  const shown = target.offsetParent !== null ? target : found.element;
  shown.scrollIntoView({ behavior: "smooth", block: "center" });
  if (target.matches("input, textarea, select")) target.focus({ preventScroll: true });
  shown.style.outline = "3px solid #c79a3b";
  shown.style.outlineOffset = "3px";
  setTimeout(() => { shown.style.outline = ""; shown.style.outlineOffset = ""; }, 2500);
  return { status: "ok", pointed: found.text.slice(0, 60), kind: target.matches("input, textarea, select") ? "box to fill in" : target.matches("button, a") ? "button" : "section" };
}

/** onScreenOption is the frame option open on the product page (the colour the customer picked), if any. */
function onScreenOption() {
  return document.querySelector<HTMLElement>(".product-page")?.dataset.option;
}

/** settle waits for the panel to show what an action changed: React applies the click on its next render. */
const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

type Bridge = { lens: MutableRefObject<LensControl | null>; checkout: MutableRefObject<CheckoutControl | null> };

/** waitForCheckout waits for the checkout form to appear after a page change, so the answer can describe it. */
async function waitForCheckout(checkout: MutableRefObject<CheckoutControl | null>) {
  for (let waited = 0; waited < 2000 && !checkout.current; waited += 50) await settle(50);
  return checkout.current;
}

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

// Each tool checks its input; the server checks again for anything it serves.
/** squash keeps only letters and digits, because speech transcripts drop spaces ("MetalPro", "BongkeyStudent"). */
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
/** nameKey is the part of a frame name that tells frames apart: its first two words after "Bongkey". */
const nameKey = (name: string) => squash(name.replace(/^bongkey\s+/i, "").split(/\s+/).slice(0, 2).join(""));

// Tools that change what the customer sees; after one of these in an answer, the screen already matches the words.
const SCREEN_TOOLS = new Set(["open_page", "search_frames", "find_frame", "open_lens_panel", "go_back", "scroll", "wishlist", "go_to_checkout", "add_to_bag"]);

export type ShopTools = { run: ToolRunner; said: (text: string) => void; turnEnd: () => void };

/** useShopTools answers the assistant's tool calls (run), and keeps the screen in step with her words (said): when an
 * answer names a frame that is not on screen and no tool changed the screen in that answer, the frame's page opens, so
 * the customer always sees the frame she is talking about. */
export function useShopTools({ lens, checkout }: Bridge): ShopTools {
  const pathname = usePathname();
  const { openPage, goBack } = useNavigator();
  const cart = useCart();
  const wishlist = useWishlist();
  // Slugs the shop returned in this conversation (search results, the screen, fetched frames), and their names.
  const known = useRef(new Set<string>());
  const names = useRef(new Map<string, string>());

  /** remember stores every slug inside a shop answer, frames and their options alike, with the name beside it. */
  function remember(value: unknown) {
    if (Array.isArray(value)) value.forEach(remember);
    else if (value && typeof value === "object") {
      const { slug, name } = value as { slug?: unknown; name?: unknown };
      if (typeof slug === "string" && typeof name === "string") names.current.set(slug, name);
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

  /** bagLines lists the bag as the assistant reads it: numbered lines and the subtotal. */
  function bagLines(): Result {
    return {
      status: "ok",
      lines: cart.items.map((item, index) => ({ line: index + 1, name: item.product.name, colour: item.product.color, size: item.product.size, lens: !item.lens ? "Frame only" : item.lens.kind === "custom" ? item.lens.description : item.lens.name, lens_price: item.lens?.price, quantity: item.quantity, frame_price: item.product.price })),
      subtotal: cart.subtotal,
    };
  }

  // What the assistant has said in the current answer, and whether the screen already followed it.
  const turn = useRef({ text: "", followed: false });
  const catalog = useRef<Product[] | null>(null);

  /** said follows the assistant's words: the first frame she names off screen opens, once per answer. */
  function said(text: string) {
    const now = turn.current;
    now.text += text;
    if (now.followed) return;
    if (!catalog.current) {
      // The catalog loads on the first words; names said before it arrives are still checked on the next words.
      fetchProducts().then((list) => { catalog.current = list; }).catch(() => undefined);
      return;
    }
    const heard = squash(now.text);
    const named = catalog.current.filter((frame) => heard.includes(nameKey(frame.name)));
    if (named.length !== 1) return;
    const frame = named[0];
    const shown = (readScreen(pathname).frames as { slug: string; visible: boolean }[]).some((item) => item.visible && item.slug === frame.slug);
    if (shown || pathname.startsWith(`/products/${frame.slug}`)) return;
    now.followed = true;
    void openPage({ page: "product", slug: frame.slug }, { known: true, name: frame.name });
  }

  const run: ToolRunner = async (name, args) => {
    if (SCREEN_TOOLS.has(name)) turn.current.followed = true;
    switch (name) {
      case "open_page": {
        // "The second one" opens straight from the screen, in one step, instead of reading the screen first.
        // The position wins over a slug: the model sometimes guesses a slug alongside it, the screen does not guess.
        let slug = args.slug as string | undefined;
        if (args.page === "product" && Number.isInteger(args.position)) {
          const frames = readScreen(pathname).frames as { slug: string; name: string; visible: boolean }[];
          remember(frames);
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
        }, { known: typeof slug === "string" && known.current.has(slug), name: slug ? names.current.get(slug) : undefined })) };
      }
      case "search_frames": {
        // Show while telling: the shop page opens with the same filters at the moment of the search, instead of
        // after the assistant finishes talking about the results. Colour has no shop filter, and unisex is not a
        // shop gender, so those only narrow the spoken results.
        const shown = await openPage({
          page: "shop", type: args.type as string | undefined,
          gender: args.gender === "men" || args.gender === "women" ? args.gender : undefined,
          shape: args.shape as string | undefined, min_price: args.min_price as number | undefined, max_price: args.max_price as number | undefined,
          confirmed: args.confirmed === true,
        });
        // In checkout, ask first: the search would take the customer away from their half-filled form.
        if (shown.status === "need_choice") return { ...shown };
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
        const opened = await openPage({ page: "product", slug: best.slug }, { known: true, name: best.name });
        return { ...opened, slug: best.slug };
      }
      case "get_frame_details": {
        const found = await loadOption(args.slug);
        return found.error ?? { status: "ok", frame: summary(found.frame) };
      }
      case "scroll":
        return scrollPage(String(args.direction ?? ""), pathname);
      case "point_to":
        return pointTo(typeof args.what === "string" ? args.what.slice(0, 60) : "");
      case "get_screen": {
        const screen = readScreen(pathname);
        remember(screen.frames);
        return screen;
      }
      case "add_to_bag": {
        // "Add this one" on a frame page needs no slug: the colour on screen is the one the customer chose.
        const found = await loadOption(args.slug || onScreenOption());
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
        return bagLines();
      case "change_bag": {
        // With one line in the bag the line number is not needed, which saves a get_bag round trip; with more, the
        // answer lists the lines so the next call can pick one.
        if (args.line === undefined && cart.items.length !== 1) return cart.items.length ? { ...bagLines(), status: "need_choice", message: "Which line? Ask the customer if it is not clear." } : fail("The bag is empty.");
        const line = args.line === undefined ? 1 : Number(args.line);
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
      case "wishlist": {
        if (args.action === "read") {
          // Show while telling: the wishlist page opens with the answer, except in checkout (the form stays).
          if (pathname !== "/checkout") void openPage({ page: "wishlist" });
          // The wishlist keeps frame slugs, like the heart on a frame card; names come from the shop list.
          const bySlug = new Map((await fetchProducts()).map((item) => [item.slug, item]));
          const saved = wishlist.slugs.map((slug) => bySlug.get(slug)).filter((item): item is Product => item !== undefined);
          remember(saved.map((item) => ({ slug: item.slug })));
          return { status: "ok", frames: saved.slice(0, 10).map((item) => ({ name: item.name, slug: item.slug, price: item.price, in_stock: inStock(item) })), count: saved.length };
        }
        // Remove by what the customer called it: a slug or a name, matched against the saved frames only.
        if (args.action === "remove" && typeof args.slug === "string" && !wishlist.has(args.slug)) {
          const saved = (await fetchProducts()).filter((item) => wishlist.has(item.slug));
          const { best } = matchFrame(args.slug.replace(/-/g, " "), saved);
          if (!best) return fail("That frame is not in the wishlist. Use wishlist read for the saved frames.");
          wishlist.remove(best.slug);
          return { status: "ok", removed: best.name };
        }
        const found = await loadOption(args.slug || onScreenOption());
        if (found.error) return found.error;
        // The frame's own slug, not a colour option's: the wishlist page lists frames, and would call an option "gone".
        // A colour option's page is the option itself, so its frame is found by the parent id.
        const parent = found.frame.parentProductId;
        const frame = parent ? (await fetchProducts()).find((item) => item.id === parent) ?? found.frame : found.frame;
        const slug = frame.slug;
        if (args.action === "remove") {
          if (!wishlist.has(slug)) return fail(`${frame.name} is not in the wishlist.`);
          wishlist.remove(slug);
          return { status: "ok", removed: frame.name };
        }
        if (args.action !== "add") return fail("Action must be add, remove or read.");
        if (!wishlist.has(slug)) wishlist.toggle(slug);
        return { status: "ok", saved: frame.name };
      }
      case "go_back": {
        // On the lens panel, Back closes the panel (it owns one history step), the same as the phone's Back button.
        if (lens.current) {
          window.history.back();
          await settle(150);
          return { status: "ok", now_on: window.location.pathname, note: "The lens panel closed; the frame page is on screen." };
        }
        return { ...(await goBack(args.confirmed === true)) };
      }
      case "open_lens_panel": {
        // Lenses go on a frame: the one named, else the frame page the customer is on.
        const onFrame = pathname.startsWith("/products/") ? pathname.split("/")[2] : undefined;
        if (!args.slug && !onFrame) return fail("No frame is chosen yet. Help the customer pick a frame first; lenses go on a frame.");
        const found = await loadOption(args.slug || onFrame);
        if (found.error) return found.error;
        const request = { page: "product", slug: found.chosen.slug, lens: true, right_eye: args.right_eye as number | undefined, left_eye: args.left_eye as number | undefined, confirmed: args.confirmed === true };
        const opened = await openPage(request, { known: true, name: found.chosen.name });
        if (opened.status !== "ok") return { ...opened };
        // A panel that was just closed is still giving its browser history step back; that can undo this link once.
        const withPowers = request.right_eye !== undefined || request.left_eye !== undefined;
        let panel = await waitForLens(lens, 1500, withPowers);
        if (!panel) {
          await openPage(request, { known: true, name: found.chosen.name });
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
      case "go_to_checkout": {
        if (!cart.items.length) return fail("The bag is empty. Help the customer choose a frame first.");
        const opened = await openPage({ page: "checkout" });
        if (opened.status !== "ok") return { ...opened };
        const form = await waitForCheckout(checkout);
        return { ...opened, checkout: form?.read() ?? "The checkout is still loading; use checkout read in a moment." };
      }
      case "checkout": {
        const form = checkout.current;
        if (!form) return fail("The checkout is not open. Use go_to_checkout first.");
        const action = String(args.action ?? "read");
        const problem =
          action === "read" ? null
          : action === "set_district" ? form.setDistrict(String(args.district ?? ""))
          : action === "choose_payment" ? form.choosePayment(args.method === "bkash" ? "bkash" : "cash_on_delivery")
          : action === "apply_coupon" ? await form.applyCoupon(String(args.code ?? ""))
          : action === "show_field" ? form.showField(args.field as CheckoutField)
          : `Unknown action ${action}.`;
        await settle();
        const after = checkout.current?.read();
        return problem ? { status: "error", message: problem, checkout: after } : { status: "ok", checkout: after };
      }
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

  return { run, said, turnEnd: () => { turn.current = { text: "", followed: false }; } };
}
