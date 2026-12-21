"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { CircleUser } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAdmin } from "@/components/AdminGuard";
import { BrandLogo } from "@/components/BrandLogo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { clearAdminToken, fetchAdminTodo, type AdminTodo } from "@/lib/api";

type NavLink = { href: string; label: string; owner?: true };

// owner marks pages the server opens only for the owner, so a moderator does not see them.
// tabs are the pages that share one menu link; they show as a strip above the page.
const menu: (NavLink & { tabs?: NavLink[] })[] = [
  { href: "/admin/dashboard", label: "Dashboard" },
  { href: "/admin/orders", label: "Orders" },
  { href: "/admin/payments", label: "Payments" },
  { href: "/admin/callbacks", label: "Call-backs" },
  { href: "/admin/returns", label: "Returns" },
  { href: "/admin/customers", label: "Customers", owner: true },
  { href: "/admin/products", label: "Products", tabs: [
    { href: "/admin/products", label: "All products" },
    { href: "/admin/categories", label: "Categories", owner: true },
    { href: "/admin/shapes", label: "Shapes", owner: true },
    { href: "/admin/lens", label: "Lens types", owner: true },
  ] },
  { href: "/admin/coupons", label: "Coupons", owner: true },
  { href: "/admin/banners", label: "Home page", owner: true, tabs: [
    { href: "/admin/banners", label: "Banners" },
    { href: "/admin/home-page", label: "Sections" },
  ] },
  { href: "/admin/settings", label: "Settings", owner: true, tabs: [
    { href: "/admin/settings", label: "Shop" },
    { href: "/admin/staff", label: "Staff" },
    { href: "/admin/audit", label: "Activity" },
  ] },
];
// How often an open page asks for new work.
const REFRESH_MS = 60_000;

/** isActive is true on a link's own page and the pages under it. */
function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

// waitingCount picks the to-do count shown as a badge beside each queue's link.
const waitingCount: Record<string, (todo: AdminTodo) => number> = {
  "/admin/orders": (todo) => todo.orders_to_confirm,
  "/admin/payments": (todo) => todo.payments_to_check,
  "/admin/callbacks": (todo) => todo.callbacks_open,
  "/admin/returns": (todo) => todo.returns_new,
};

// AdminNav is the admin sidebar: the page links this role may open with waiting-work badges, a shop link, who is signed in
// (opens their password page), and sign-out that clears the local session. A link with several pages adds their tab strip.
// The badges refresh every minute while the page is in view, and the browser tab shows how much work waits.
export function AdminNav() {
  const router = useRouter();
  const pathname = usePathname();
  const admin = useAdmin();
  const [todo, setTodo] = useState<AdminTodo | null>(null);
  useEffect(() => {
    /** refresh skips a hidden tab; opening it again asks at once. */
    const refresh = () => { if (!document.hidden) fetchAdminTodo().then(setTodo).catch(() => undefined); };
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [pathname]);
  // On phones the links are one sideways row, so the current one is brought into view, again once the counts widen the row.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => { row.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [pathname, admin, todo !== null]);
  const waiting = todo ? Object.values(waitingCount).reduce((sum, count) => sum + count(todo), 0) : 0;
  useEffect(() => {
    const plain = document.title.replace(/^\(\d+\) /, "");
    document.title = waiting ? `(${waiting}) ${plain}` : plain;
    // A shop page opened from here must not keep the number.
    return () => { document.title = plain; };
  }, [waiting, pathname]);
  const allowed = (link: NavLink) => !link.owner || admin?.role === "owner";
  const links = menu.filter(allowed);
  const current = links.find((link) => (link.tabs ?? [link]).some((tab) => isActive(pathname, tab.href)));
  const tabs = current?.tabs?.filter(allowed) ?? [];
  return (
    <>
    <nav aria-label="Admin" className="admin-nav">
      <Link className="admin-nav-logo" href="/admin/dashboard"><BrandLogo /></Link>
      <div className="admin-nav-links" ref={row}>
        {links.map((link) => (
          <Link key={link.href} aria-current={link === current ? "page" : undefined} href={link.href}>
            {link.label}
            <NavBadges count={todo ? waitingCount[link.href]?.(todo) ?? 0 : 0} overdue={link.href === "/admin/returns" ? todo?.returns_overdue ?? 0 : 0} />
          </Link>
        ))}
      </div>
      <div className="admin-nav-footer">
        {admin ? <Link aria-label={`${admin.name}, change my password`} className="admin-nav-who" href="/admin/password"><CircleUser aria-hidden="true" size={22} /><span>{admin.name}<small>Change my password</small></span></Link> : null}
        <Link href="/">View shop ↗</Link>
        <div className="admin-nav-row">
          <ThemeToggle />
          <button onClick={() => { clearAdminToken(); router.replace("/admin/login"); }} type="button">Sign out</button>
        </div>
      </div>
    </nav>
    {tabs.length > 1 ? (
      <nav aria-label={`${current?.label} pages`} className="admin-tabs">
        {tabs.map((tab) => <Link key={tab.href} aria-current={isActive(pathname, tab.href) ? "page" : undefined} href={tab.href}>{tab.label}</Link>)}
      </nav>
    ) : null}
    </>
  );
}

/** NavBadges shows how many items wait in a queue, and a red badge for overdue returns. Zero shows nothing. */
function NavBadges({ count, overdue }: { count: number; overdue: number }) {
  if (count === 0 && overdue === 0) return null;
  return (
    <span className="admin-nav-badges">
      {count > 0 ? <span className="admin-nav-badge">{count}<span className="sr-only"> waiting</span></span> : null}
      {overdue > 0 ? <span className="admin-nav-badge" data-alert="">{overdue} late<span className="sr-only"> (overdue)</span></span> : null}
    </span>
  );
}
