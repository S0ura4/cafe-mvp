import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { io } from "socket.io-client";
import type { Perm } from "@app/shared";
import { api, qc, store } from "./lib";
import { disablePush, enablePush } from "./push";
import { Loading } from "./ui";

export interface Outlet { id: string; name: string; code: string; cafe_enabled: boolean; hotel_enabled: boolean; business_date: string; service_charge_bp: number; vat_bp: number; void_limit: number; exchange_rate: number; address?: string; accent?: string | null; late_after_min: number; logo?: string | null; menu_slug: string; guest_phone?: string | null; review_url?: string | null }
export interface Me {
  user: { id: string; name: string; role: string; outlet_id: string | null };
  perms: Perm[];
  tenant: { id: string; name: string; pan: string | null; vat_registered: boolean; code: string; plan: string };
  outlets: Outlet[]; outletId: string;
  subscription: { until: string | null; locked: boolean };
}

const Ctx = createContext<{ me: Me; outlet: Outlet; can: (p: Perm | Perm[]) => boolean; setOutlet: (id: string) => void; logout: () => void; live: boolean } | null>(null);
export const useSession = () => useContext(Ctx)!;

export function SessionProvider({ children }: { children: ReactNode }) {
  const q = useQuery<Me>({ queryKey: ["/me", store.outlet], queryFn: () => api<Me>("/me"), enabled: !!store.token });
  const me = q.data;
  const outlet = me?.outlets.find((o) => o.id === (store.outlet ?? me.outletId)) ?? me?.outlets[0];

  const [live, setLive] = useState(true);
  // live updates: any change on the server refreshes what is on screen
  useEffect(() => {
    if (!store.token || !outlet) return;
    const s = io({ auth: { token: store.token } });
    let t: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { clearTimeout(t); t = setTimeout(() => qc.invalidateQueries(), 150); };
    // on every (re)connect, fetch again: changes made while we were away sent no event to us
    s.on("connect", () => { s.emit("join", outlet.id); setLive(true); refresh(); });
    s.on("disconnect", () => setLive(false));
    s.on("connect_error", () => setLive(false));
    s.on("change", refresh);
    // a phone that was asleep or offline reconnects and refetches at once
    const wake = () => { if (document.visibilityState === "visible") { if (!s.connected) s.connect(); refresh(); } };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => { clearTimeout(t); document.removeEventListener("visibilitychange", wake); window.removeEventListener("online", wake); s.close(); };
  }, [outlet?.id]);

  useEffect(() => { if (me) enablePush().catch(() => {}); }, [me?.user.id]);

  if (!store.token) return <>{children}</>;
  if (q.isLoading || !me || !outlet) return q.isError ? <div className="empty">Could not load your account. <button className="btn" onClick={() => { store.token = null; location.href = "/login"; }}>Log in again</button></div> : <Loading />;
  const can = (p: Perm | Perm[]) => (Array.isArray(p) ? p : [p]).some((x) => me.perms.includes(x));
  return <Ctx.Provider value={{ me, outlet, can, setOutlet: (id) => { store.outlet = id; qc.clear(); location.reload(); }, logout: async () => { await Promise.race([disablePush().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]); store.token = null; store.outlet = null; qc.clear(); location.href = "/login"; }, live }}>{children}</Ctx.Provider>;
}

export function homeFor(role: string, outlet: Outlet) {
  if (role === "owner" || role === "manager" || role === "root") return "/dashboard";
  if (role === "cashier") return outlet.cafe_enabled ? "/billing" : "/rooms";
  if (role === "waiter") return "/tables";
  if (role === "kitchen") return "/kitchen";
  if (role === "receptionist") return outlet.hotel_enabled ? "/rooms" : "/billing";
  if (role === "housekeeping") return "/housekeeping";
  return "/dashboard";
}
