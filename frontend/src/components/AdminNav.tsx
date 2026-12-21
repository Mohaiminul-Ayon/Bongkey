"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAdmin } from "@/components/AdminGuard";
import { BrandLogo } from "@/components/BrandLogo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { clearAdminToken, fetchAdminTodo, type AdminTodo } from "@/lib/api";

type NavLink = { href: string; label: string; owner?: true };

// owner marks pages the server opens only for the owner, so a moderator does not see them.
const groups: { name: string; links: NavLink[] }[] = [
  { name: "Orders", links: [
    { href: "/admin/dashboard", label: "Dashboard" },
    { href: "/admin/orders", label: "Orders" },
    { href: "/admin/payments", label: "Payments" },
    { href: "/admin/callbacks", label: "Call-backs" },
    { href: "/admin/returns", label: "Returns" },
    { href: "/admin/customers", label: "Customers", owner: true },
  ] },
  { name: "Products", links: [
    { href: "/admin/products", label: "Products" },
    { href: "/admin/products/new", label: "Add product", owner: true },
    { href: "/admin/categories", label: "Categories", owner: true },
    { href: "/admin/shapes", label: "Shapes", owner: true },
    { href: "/admin/lens", label: "Lens types", owner: true },
    { href: "/admin/coupons", label: "Coupons", owner: true },
  ] },
  { name: "Shop look", links: [
    { href: "/admin/home-page", label: "Home page", owner: true },
    { href: "/admin/banners", label: "Banners", owner: true },
  ] },
  { name: "Settings", links: [
    { href: "/admin/settings", label: "Shop settings", owner: true },
    { href: "/admin/staff", label: "Staff", owner: true },
    { href: "/admin/audit", label: "Audit log", owner: true },
    { href: "/admin/password", label: "My password" },
  ] },
];
// How often an open page asks for new work.
const REFRESH_MS = 60_000;

/** isActive marks the deepest matching link so "Add product" doesn't also light up "Products". */
function isActive(pathname: string, href: string) {
  if (href === "/admin/products") return pathname === href || /^\/admin\/products\/\d+/.test(pathname);
  return pathname === href || pathname.startsWith(`${href}/`);
}

// waitingCount picks the to-do count shown as a badge beside each queue's link.
const waitingCount: Record<string, (todo: AdminTodo) => number> = {
  "/admin/orders": (todo) => todo.orders_to_confirm,
  "/admin/payments": (todo) => todo.payments_to_check,
  "/admin/callbacks": (todo) => todo.callbacks_open,
  "/admin/returns": (todo) => todo.returns_new,
};

// AdminNav is the admin sidebar: the page links this role may open with waiting-work badges, a shop link, who is signed in,
// and sign-out that clears the local session.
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
  // On phones the links are one sideways row, so the current one is brought into view.
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => { row.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [pathname, admin]);
  const waiting = todo ? Object.values(waitingCount).reduce((sum, count) => sum + count(todo), 0) : 0;
  useEffect(() => {
    const plain = document.title.replace(/^\(\d+\) /, "");
    document.title = waiting ? `(${waiting}) ${plain}` : plain;
    // A shop page opened from here must not keep the number.
    return () => { document.title = plain; };
  }, [waiting, pathname]);
  return (
    <nav aria-label="Admin" className="admin-nav">
      <Link className="admin-nav-logo" href="/admin/dashboard"><BrandLogo /></Link>
      <div className="admin-nav-links" ref={row}>
        {groups.map((group) => {
          const links = group.links.filter((link) => !link.owner || admin?.role === "owner");
          return links.length ? (
            <div key={group.name} className="admin-nav-group">
              <span>{group.name}</span>
              {links.map(({ href, label }) => (
                <Link key={href} aria-current={isActive(pathname, href) ? "page" : undefined} href={href}>
                  {label}
                  <NavBadges count={todo ? waitingCount[href]?.(todo) ?? 0 : 0} overdue={href === "/admin/returns" ? todo?.returns_overdue ?? 0 : 0} />
                </Link>
              ))}
            </div>
          ) : null;
        })}
      </div>
      <div className="admin-nav-footer">
        {admin ? <span className="admin-nav-who">{admin.name}<small>{admin.role === "owner" ? "Owner" : "Moderator"}</small></span> : null}
        <Link href="/">View shop ↗</Link>
        <div className="admin-nav-row">
          <ThemeToggle />
          <button onClick={() => { clearAdminToken(); router.replace("/admin/login"); }} type="button">Sign out</button>
        </div>
      </div>
    </nav>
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
