import type { ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import type { Perm } from "@app/shared";
import { dual, ROLE } from "./lib";
import { useSession } from "./session";

interface Item { to: string; label: string; perm: Perm | Perm[]; mod?: "cafe" | "hotel"; hideIfHotel?: boolean }
const PRIMARY: Item[] = [
  { to: "/dashboard", label: "Dashboard", perm: "reports.view" },
  { to: "/billing", label: "Billing", perm: "bill.pay", mod: "cafe" },
  { to: "/tables", label: "Tables", perm: ["order.create", "tables.manage"], mod: "cafe" },
  { to: "/kitchen", label: "Kitchen", perm: "kitchen.view", mod: "cafe" },
  { to: "/rooms", label: "Room board", perm: ["hotel.front", "hotel.manage"], mod: "hotel" },
  { to: "/reservations", label: "Reservations", perm: ["hotel.front", "hotel.manage"], mod: "hotel" },
  { to: "/housekeeping", label: "Housekeeping", perm: ["hotel.housekeeping", "hotel.front", "hotel.manage"], mod: "hotel" },
];
const MORE: Item[] = [
  { to: "/bills", label: "Bills & reprints", perm: ["bill.pay", "bill.reprint", "reports.view"] },
  { to: "/menu", label: "Menu", perm: "menu.edit", mod: "cafe" },
  { to: "/stock", label: "Stock", perm: ["stock.edit", "reports.view"], mod: "cafe" },
  { to: "/guests", label: "Guests", perm: ["hotel.front", "hotel.manage"], mod: "hotel" },
  { to: "/guest-register", label: "Guest register", perm: ["hotel.front", "hotel.manage"], mod: "hotel" },
  { to: "/night-audit", label: "Night audit", perm: ["hotel.manage", "day.close"], mod: "hotel" },
  { to: "/hotel-setup", label: "Rooms & rates", perm: "hotel.manage", mod: "hotel" },
  { to: "/day-close", label: "Day close", perm: "day.close", hideIfHotel: true },
  { to: "/reports", label: "Reports", perm: "reports.view" },
  { to: "/customers", label: "Customers", perm: ["customers.manage"] },
  { to: "/staff", label: "Staff", perm: "staff.manage" },
  { to: "/settings", label: "Settings", perm: "settings.manage" },
  { to: "/audit", label: "Audit log", perm: "audit.view" },
  { to: "/subscription", label: "Subscription", perm: "subscription.manage" },
];

export function Shell({ children }: { children: ReactNode }) {
  const { me, outlet, can, setOutlet, logout } = useSession();
  const loc = useLocation();
  const ok = (i: Item) => can(i.perm) && (!i.mod || (i.mod === "cafe" ? outlet.cafe_enabled : outlet.hotel_enabled)) && !(i.hideIfHotel && outlet.hotel_enabled);
  const more = MORE.filter(ok);
  const moreOn = more.some((m) => loc.pathname.startsWith(m.to));
  return (
    <>
      <header className="hdr">
        <span className="brand">{outlet.name}</span>
        <nav aria-label="Main">
          {PRIMARY.filter(ok).map((i) => <NavLink key={i.to} to={i.to} className={({ isActive }) => (isActive ? "on" : "")}>{i.label}</NavLink>)}
          {more.length > 0 && (
            <details className="more">
              <summary className={moreOn ? "on" : ""} style={moreOn ? { color: "#fff", background: "var(--hdr2)" } : {}}>More ▾</summary>
              <div className="menu" onClick={(e) => ((e.currentTarget.parentElement as HTMLDetailsElement).open = false, e)}>{more.map((i) => <NavLink key={i.to} to={i.to} className={({ isActive }) => (isActive ? "on" : "")}>{i.label}</NavLink>)}</div>
            </details>
          )}
        </nav>
        <div className="who">
          {me.outlets.length > 1 && <select aria-label="Outlet" value={outlet.id} onChange={(e) => setOutlet(e.target.value)}>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>}
          <span>{ROLE[me.user.role]}: {me.user.name} · {dual(outlet.business_date)}</span>
          <button className="linkbtn" onClick={logout}>Log out</button>
        </div>
      </header>
      {me.subscription.locked && <div className="banner err">Your subscription has expired. The system is read-only until it is renewed{can("subscription.manage") ? " — go to Subscription." : ". Please ask the owner."}</div>}
      {children}
    </>
  );
}

export const Page = ({ children }: { children: ReactNode }) => <main className="page">{children}</main>;

