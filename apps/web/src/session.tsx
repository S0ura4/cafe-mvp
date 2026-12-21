import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { io } from "socket.io-client";
import type { Perm } from "@app/shared";
import { api, qc, store } from "./lib";
import { Loading } from "./ui";

export interface Outlet { id: string; name: string; code: string; cafe_enabled: boolean; hotel_enabled: boolean; business_date: string; service_charge_bp: number; vat_bp: number; void_limit: number; exchange_rate: number; address?: string }
export interface Me {
  user: { id: string; name: string; role: string; outlet_id: string | null };
  perms: Perm[];
  tenant: { id: string; name: string; pan: string | null; vat_registered: boolean; code: string; plan: string };
  outlets: Outlet[]; outletId: string;
  subscription: { until: string | null; locked: boolean };
}

const Ctx = createContext<{ me: Me; outlet: Outlet; can: (p: Perm | Perm[]) => boolean; setOutlet: (id: string) => void; logout: () => void } | null>(null);
export const useSession = () => useContext(Ctx)!;

export function SessionProvider({ children }: { children: ReactNode }) {
  const q = useQuery<Me>({ queryKey: ["/me", store.outlet], queryFn: () => api<Me>("/me"), enabled: !!store.token });
  const me = q.data;
  const outlet = me?.outlets.find((o) => o.id === (store.outlet ?? me.outletId)) ?? me?.outlets[0];

  // live updates: any change on the server refreshes what is on screen
  useEffect(() => {
    if (!store.token || !outlet) return;
    const s = io({ auth: { token: store.token } });
    let t: ReturnType<typeof setTimeout> | undefined;
    s.on("connect", () => s.emit("join", outlet.id));
    s.on("change", () => { clearTimeout(t); t = setTimeout(() => qc.invalidateQueries(), 150); });
    return () => { clearTimeout(t); s.close(); };
  }, [outlet?.id]);

  if (!store.token) return <>{children}</>;
  if (q.isLoading || !me || !outlet) return q.isError ? <div className="empty">Could not load your account. <button className="btn" onClick={() => { store.token = null; location.href = "/login"; }}>Log in again</button></div> : <Loading />;
  const can = (p: Perm | Perm[]) => (Array.isArray(p) ? p : [p]).some((x) => me.perms.includes(x));
  return <Ctx.Provider value={{ me, outlet, can, setOutlet: (id) => { store.outlet = id; qc.clear(); location.reload(); }, logout: () => { store.token = null; store.outlet = null; qc.clear(); location.href = "/login"; } }}>{children}</Ctx.Provider>;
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
