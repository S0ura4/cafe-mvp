import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { NavLink, useLocation } from "react-router-dom";
import type { Perm } from "@app/shared";
import { useAlerts } from "./alerts";
import { dual, ROLE } from "./lib";
import { canPush, enablePush } from "./push";
import { useSession } from "./session";
import { ACCENTS, saveLook, SCREEN_NAME, screenOf, useLook } from "./theme";
import { Icon } from "./ui";

interface Item { to: string; label: string; icon: ReactNode; perm: Perm | Perm[]; mod?: "cafe" | "hotel"; hideIfHotel?: boolean }
const PRIMARY: Item[] = [
  { to: "/dashboard", label: "Dashboard", icon: Icon.home, perm: "reports.view" },
  { to: "/tables", label: "Tables", icon: Icon.tables, perm: ["order.create", "tables.manage"], mod: "cafe" },
  { to: "/kitchen", label: "Kitchen", icon: Icon.kitchen, perm: "kitchen.view", mod: "cafe" },
  { to: "/billing", label: "Billing", icon: Icon.bill, perm: "bill.pay", mod: "cafe" },
  { to: "/rooms", label: "Room board", icon: Icon.bed, perm: ["hotel.front", "hotel.manage"], mod: "hotel" },
  { to: "/reservations", label: "Reservations", icon: Icon.list, perm: ["hotel.front", "hotel.manage"], mod: "hotel" },
  { to: "/housekeeping", label: "Housekeeping", icon: Icon.bed, perm: ["hotel.housekeeping", "hotel.front", "hotel.manage"], mod: "hotel" },
];
const MORE: Item[] = ([
  ["/bills", "Bills & reprints", ["bill.pay", "bill.reprint", "reports.view"]],
  ["/expenses", "Expenses", "day.close"],
  ["/menu", "Menu", "menu.edit", "cafe"],
  ["/qr-menu", "Guest QR codes", ["menu.edit", "settings.manage"], "cafe"],
  ["/stock", "Stock", ["stock.edit", "reports.view"], "cafe"],
  ["/guests", "Guests", ["hotel.front", "hotel.manage"], "hotel"],
  ["/guest-register", "Guest register", ["hotel.front", "hotel.manage"], "hotel"],
  ["/night-audit", "Night audit", ["hotel.manage", "day.close"], "hotel"],
  ["/hotel-setup", "Rooms & rates", "hotel.manage", "hotel"],
  ["/day-close", "Day close", "day.close", undefined, true],
  ["/remarks", "Guest remarks", "reports.view", "cafe"],
  ["/reports", "Reports", "reports.view"],
  ["/customers", "Customers", ["customers.manage"]],
  ["/staff", "Staff", "staff.manage"],
  ["/settings", "Settings", "settings.manage"],
  ["/audit", "Audit log", "audit.view"],
  ["/subscription", "Subscription", "subscription.manage"],
] as [string, string, Perm | Perm[], ("cafe" | "hotel")?, boolean?][]).map(([to, label, perm, mod, hideIfHotel]) => ({ to, label, perm, mod, hideIfHotel, icon: Icon.list }));

function useNavItems() {
  const { outlet, can } = useSession();
  const ok = (i: Item) => can(i.perm) && (!i.mod || (i.mod === "cafe" ? outlet.cafe_enabled : outlet.hotel_enabled)) && !(i.hideIfHotel && outlet.hotel_enabled);
  return { primary: PRIMARY.filter(ok), more: MORE.filter(ok) };
}

/** The hamburger: every page, this screen's colours, notifications and log out. */
export function NavButton() {
  const [open, setOpen] = useState(false);
  const { count } = useAlerts();
  const path = useLocation().pathname;
  useEffect(() => setOpen(false), [path]);
  return (
    <>
      <button className="iconbtn" aria-label={count ? `Open menu, ${count} alerts` : "Open menu"} aria-expanded={open} onClick={() => setOpen(true)}>{Icon.menu}{count > 0 && <i className="badge">{count}</i>}</button>
      {open && createPortal(<Drawer onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function Drawer({ onClose }: { onClose: () => void }) {
  const { me, outlet, setOutlet, logout, live } = useSession();
  const { primary, more } = useNavItems();
  const { count, showAll, sound, setSound } = useAlerts();
  const screen = screenOf(useLocation().pathname);
  const look = useLook(screen);
  const ref = useRef<HTMLDialogElement>(null);
  const [perm, setPerm] = useState(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="drawer" aria-label="Menu" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dr">
        <div className="row sp" style={{ flexWrap: "nowrap" }}>
          <Logo src={outlet.logo} size={44} />
          <div className="grow"><b>{me.user.name}</b><div className="muted small">{ROLE[me.user.role]} · {live ? "Live" : "Reconnecting…"}</div></div>
          <button className="iconbtn" aria-label="Close menu" onClick={onClose}>{Icon.close}</button>
        </div>
        {me.outlets.length > 1 && <select aria-label="Outlet" value={outlet.id} onChange={(e) => setOutlet(e.target.value)}>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>}
        <nav aria-label="All pages">{[...primary, ...more].map((i) => <NavLink key={i.to} to={i.to} onClick={onClose}>{i.icon}{i.label}</NavLink>)}</nav>

        <h3>Look of the {SCREEN_NAME[screen]?.toLowerCase() ?? "other"} screen</h3>
        <div className="tabs">{(["light", "dark"] as const).map((m) => <button key={m} className={`tab ${look.mode === m ? "on" : ""}`} aria-pressed={look.mode === m} onClick={() => saveLook(screen, { ...look, mode: m })}>{m === "light" ? "Light" : "Dark"}</button>)}</div>
        <div className="swatches" role="group" aria-label="Colour">
          <button className={`sw auto ${!look.accent ? "on" : ""}`} aria-pressed={!look.accent} onClick={() => saveLook(screen, { ...look, accent: null })}>Auto</button>
          {ACCENTS.map((a) => <button key={a.value} className={`sw ${look.accent === a.value ? "on" : ""}`} style={{ background: a.value }} aria-label={a.name} aria-pressed={look.accent === a.value} onClick={() => saveLook(screen, { ...look, accent: a.value })} />)}
        </div>
        <p className="hint">Saved on this device. “Auto” follows the outlet’s colour.</p>

        {outlet.cafe_enabled && <>
          <h3>Notifications</h3>
          <label className="check"><input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} />Sound</label>
          {perm === "default" && <button className="btn" onClick={async () => { setPerm(await Notification.requestPermission()); enablePush().catch(() => {}); }}>Ring this phone for table calls</button>}
          {!canPush() && <p className="hint">To ring when closed, add this app to the home screen first (needed on iPhone).</p>}
          {perm === "denied" && <p className="hint">Background notifications are blocked in this browser’s site settings.</p>}
          {count > 0 && <button className="btn" onClick={() => { showAll(); onClose(); }}>Show current alerts ({count})</button>}
        </>}
        <button className="btn" onClick={logout}>{Icon.logout} Log out</button>
      </div>
    </dialog>
  );
}

/** Phone bottom bar: the few places you go all shift, within thumb reach. */
function BottomTabs() {
  const { primary } = useNavItems();
  if (primary.length < 2) return null;
  return <nav className="tabbar noprint" aria-label="Quick">{primary.slice(0, 4).map((i) => <NavLink key={i.to} to={i.to}>{i.icon}<span>{i.label}</span></NavLink>)}</nav>;
}

/** The cafe's or hotel's own logo, on a white tile so it reads on any theme. */
export const Logo = ({ src, size = 32 }: { src?: string | null; size?: number }) => (src ? <img className="outlet-logo" src={src} alt="" style={{ height: size }} /> : null);

/** Every screen lives inside this, so the way around never changes. `ownHeader`: the screen draws its own phone header. */
export function Shell({ children, title, ownHeader }: { children: ReactNode; title?: string; ownHeader?: boolean }) {
  const { me, outlet, setOutlet, logout, live } = useSession();
  const { primary, more } = useNavItems();
  const loc = useLocation();
  const moreOn = more.some((m) => loc.pathname.startsWith(m.to));
  const here = [...primary, ...more].find((i) => loc.pathname.startsWith(i.to))?.label;
  return (
    <>
      <header className="hdr">
        <span className="brand"><Logo src={outlet.logo} />{outlet.name}</span>
        <nav aria-label="Main">
          {primary.map((i) => <NavLink key={i.to} to={i.to} className={({ isActive }) => (isActive ? "on" : "")}>{i.label}</NavLink>)}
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
          <NavButton />
        </div>
      </header>
      {!ownHeader && <header className="topbar noprint">
        <NavButton />
        <div className="grow"><b>{title ?? here ?? outlet.name}</b><div className="muted tiny">{outlet.name}</div></div>
        <Logo src={outlet.logo} size={36} />
      </header>}
      {!live && <div className="banner warn" role="status">Reconnecting… what you see may be a few seconds old.</div>}
      {me.subscription.locked && <div className="banner err">Your subscription has expired. The system is read-only until it is renewed. {me.perms.includes("subscription.manage") ? "Go to Subscription." : "Please ask the owner."}</div>}
      {children}
      <BottomTabs />
    </>
  );
}

export const Page = ({ children }: { children: ReactNode; title?: string }) => <main className="page">{children}</main>;
