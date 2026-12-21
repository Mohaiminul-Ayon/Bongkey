"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FocusEvent, type PointerEvent } from "react";
import { usePathname } from "next/navigation";
import { Heart, Menu, ShoppingBag, Truck, UserRound, X } from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { MegaMenu, menus, type MenuKey } from "@/components/MegaMenu";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useBanners } from "@/lib/banners";
import { useCart } from "@/lib/cart";
import { initials, useCustomer } from "@/lib/customer";
import { useWishlist } from "@/lib/wishlist";

/** PhoneMenu covers the screen with the shop's links on phones and small tablets. */
function PhoneMenu({ signedIn, onClose }: { signedIn: boolean; onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    const opener = document.activeElement as HTMLElement | null;
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      opener?.focus();
    };
  }, [onClose]);
  return (
    // A press on any link closes the menu, also when it leads to the page already open.
    <div className="phone-menu" role="dialog" aria-modal="true" aria-label="Menu" onClick={(event) => { if ((event.target as Element).closest("a")) onClose(); }}>
      <button ref={closeButton} type="button" className="icon-link" aria-label="Close menu" onClick={onClose}><X aria-hidden="true" /></button>
      <nav aria-label="Shop">{menus.map((item) => <Link key={item.key} className="display" href={item.href}>{item.label}</Link>)}</nav>
      <nav aria-label="Your things">
        <Link href="/track">Track order</Link>
        <Link href="/account">{signedIn ? "Your profile" : "Sign in"}</Link>
        <Link href="/wishlist">Saved frames</Link>
        <Link href="/return-policy">Returns &amp; exchanges</Link>
      </nav>
    </div>
  );
}

/** Header keeps the shop's menus, the bag, and the theme choice visible on every shop page; admin pages use their own
 * sidebar. On the home page it lies over the banner and turns solid once the visitor scrolls. */
export function Header() {
  const { count } = useCart();
  const saved = useWishlist().slugs.length;
  const { customer, ready } = useCustomer();
  const pathname = usePathname();
  const shop = useBanners();
  const home = pathname === "/";
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState<MenuKey | null>(null);
  const [phoneMenu, setPhoneMenu] = useState(false);
  const closePhoneMenu = useCallback(() => setPhoneMenu(false), []);
  // timer delays opening and closing, so crossing the header does not flash menus; quietUntil keeps the menu shut for a
  // moment after a press, while the pointer still rests on it.
  const timer = useRef(0);
  const quietUntil = useRef(0);

  useEffect(() => {
    if (!home) return;
    // The listener belongs to this effect and is removed when the visitor leaves the home page.
    const update = () => setScrolled(window.scrollY > 24);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [home]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (pathname.startsWith("/admin")) return null;

  /** plan changes the open menu after a short wait, replacing any earlier plan. */
  function plan(next: MenuKey | null, wait: number) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMenu(next), wait);
  }

  /** onPointer opens the menu of the link under the mouse, and closes it over the rest of the bar. Touch uses the links. */
  function onPointer(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== "mouse" || performance.now() < quietUntil.current) return;
    const target = event.target as Element;
    const key = target.closest<HTMLElement>("[data-menu-key]")?.dataset.menuKey as MenuKey | undefined;
    if (key) plan(key, menu ? 60 : 110);
    else if (target.closest(".mega")) window.clearTimeout(timer.current);
    else if (menu) plan(null, 220);
  }

  /** shut closes the menu at once. */
  function shut() {
    window.clearTimeout(timer.current);
    setMenu(null);
  }

  /** onBlur closes the menu when the keyboard leaves the header. */
  function onBlur(event: FocusEvent<HTMLElement>) {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) shut();
  }

  return (
    <>
      {/* The empty bar holds its place while the text loads, so the page does not jump. */}
      {shop === null || shop.notice ? <div className="notice">{shop?.notice}</div> : null}
      <header
        className={`site-header${home ? " site-header--home" : ""}`} data-solid={!home || scrolled} data-menu={menu ?? undefined}
        onPointerOver={onPointer} onPointerLeave={(event) => { if (event.pointerType === "mouse") plan(null, 220); }} onBlur={onBlur}
        onKeyDown={(event) => { if (event.key === "Escape") shut(); }}
        onClick={(event) => { if ((event.target as Element).closest("a")) { quietUntil.current = performance.now() + 1500; shut(); } }}
      >
        <nav aria-label="Main navigation" className="header-inner">
          <button type="button" className="icon-link menu-button" aria-label="Open menu" aria-expanded={phoneMenu} onClick={() => setPhoneMenu(true)}><Menu aria-hidden="true" /></button>
          <Link aria-label="Bongkey home" className="header-logo" href="/"><BrandLogo /></Link>
          <div className="header-links">
            {menus.map((item) => (
              <Link
                key={item.key} href={item.href} data-menu-key={item.key} aria-expanded={menu === item.key} aria-controls={menu === item.key ? "shop-menu" : undefined}
                onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setMenu(item.key); }}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowDown") return;
                  event.preventDefault();
                  document.querySelector<HTMLElement>("#shop-menu button")?.focus();
                }}
              >{item.label}</Link>
            ))}
          </div>
          <div className="header-actions">
            <Link aria-label="Track order" title="Track order" className="icon-link track-link" href="/track"><Truck aria-hidden="true" /></Link>
            <ThemeToggle />
            {customer ? (
              <Link aria-label={`Your profile, ${customer.name || customer.email}`} className="icon-link" href="/account">
                <span aria-hidden="true" className="profile-avatar">{initials(customer)}</span>
                <span className="icon-label">{customer.name.split(" ")[0] || "Profile"}</span>
              </Link>
            ) : (
              // Hidden until the first sign-in check finishes, so a signed-in visitor never sees "Sign in" flash.
              // Phones show only the icon; the label keeps the link's name for screen readers.
              <Link aria-label="Sign in" className="icon-link signin-link" data-ready={ready} href="/account">
                <UserRound aria-hidden="true" /><span className="icon-label">Sign in</span>
              </Link>
            )}
            <Link aria-label={`Saved, ${saved} items`} className="icon-link" href="/wishlist">
              <Heart aria-hidden="true" />{saved ? <span aria-hidden="true" className="icon-count">{saved}</span> : null}
            </Link>
            <Link aria-label={`Bag, ${count} items`} className="icon-link" href="/cart">
              <ShoppingBag aria-hidden="true" />
              {/* Keyed on the count so the badge re-mounts and pops each time the bag changes. */}
              {count ? <span key={count} aria-hidden="true" className="icon-count">{count}</span> : null}
            </Link>
          </div>
        </nav>
        {menu ? <MegaMenu menu={menu} /> : null}
      </header>
      {phoneMenu ? <PhoneMenu signedIn={Boolean(customer)} onClose={closePhoneMenu} /> : null}
    </>
  );
}
