import { adToBs, formatBs } from "@app/calendar";
import { keepPreviousData, QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "./ui";

// ---------- session storage ----------
export const store = {
  get token() { return localStorage.getItem("token"); },
  set token(v: string | null) { v ? localStorage.setItem("token", v) : localStorage.removeItem("token"); },
  get outlet() { return localStorage.getItem("outlet"); },
  set outlet(v: string | null) { v ? localStorage.setItem("outlet", v) : localStorage.removeItem("outlet"); },
  get code() { return localStorage.getItem("bizcode") ?? "himal"; },
  set code(v: string) { localStorage.setItem("bizcode", v); },
};

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; outlet?: string | null; raw?: boolean } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers: { "content-type": "application/json", ...(store.token ? { authorization: `Bearer ${store.token}` } : {}), ...((opts.outlet ?? store.outlet) ? { "x-outlet-id": (opts.outlet ?? store.outlet)! } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (opts.raw) {
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).error ?? "Request failed");
    return res as unknown as T;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && store.token) { store.token = null; location.href = "/login"; }
    throw new ApiError(res.status, data.error ?? "Something went wrong");
  }
  return data as T;
}

export const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000, refetchOnWindowFocus: true } } });

/** Screens people act on also poll, in case a live update is ever missed. */
const LIVE = /^\/(floor|orders|kitchen|alerts|billing\/next)/;

/** GET with caching. Re-fetches when the outlet changes and when the server says something changed. */
export function useGet<T = any>(path: string | null, opts: { enabled?: boolean; refetch?: number; outlet?: string; keepPrevious?: boolean } = {}) {
  return useQuery<T>({ queryKey: [path, opts.outlet ?? store.outlet], queryFn: () => api<T>(path!, { outlet: opts.outlet }), enabled: !!path && opts.enabled !== false, refetchInterval: opts.refetch ?? (path && LIVE.test(path) ? 15_000 : false), placeholderData: opts.keepPrevious ? keepPreviousData : undefined });
}

/** Mutation that shows errors as a toast and refreshes data afterwards. */
export function useAct<TBody = any, TOut = any>(fn: (b: TBody) => Promise<TOut>, o: { ok?: string; onDone?: (r: TOut) => void } = {}) {
  const toast = useToast();
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => { client.invalidateQueries(); if (o.ok) toast(o.ok, "ok"); o.onDone?.(r); },
    onError: (e: Error) => toast(e.message, "err"),
  });
}
export const post = <T = any>(path: string, body: unknown = {}, method = "POST") => api<T>(path, { method, body });

// ---------- formatting ----------
export const num = (p: number) => (p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const rs = (p: number) => `Rs. ${num(p)}`;
export const rsInt = (p: number) => `Rs. ${Math.round(p / 100).toLocaleString("en-IN")}`;
export const parseRs = (s: string) => Math.round(Number(s.replace(/,/g, "")) * 100);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const adObj = (s: string) => { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y!, m! - 1, d!); };
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const addDays = (s: string, n: number) => { const d = adObj(s); d.setDate(d.getDate() + n); return ymd(d); };
export const dShort = (s: string) => { const d = adObj(s); return `${d.getDate()} ${MON[d.getMonth()]}`; };
export const dLong = (s: string) => { const d = adObj(s); return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
export const bs = (s: string) => formatBs(adToBs(adObj(s)));
/** Both calendars together: "2083-09-06 BS (21 Dec 2026)" */
export const dual = (s: string) => `${bs(s)} BS (${dLong(s)})`;
export const nights = (a: string, b: string) => Math.round((adObj(b).getTime() - adObj(a).getTime()) / 86400000);
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export const METHOD: Record<string, string> = { cash: "Cash", card: "Card", fonepay: "Fonepay QR", esewa_khalti: "eSewa / Khalti", credit: "Customer credit", deposit: "Advance deposit", room: "Charged to room" };
export const ROLE: Record<string, string> = { root: "Root (platform admin)", owner: "Owner", manager: "Manager", cashier: "Cashier", waiter: "Waiter", kitchen: "Kitchen", receptionist: "Receptionist", housekeeping: "Housekeeping" };

export async function download(path: string, name: string) {
  const res = await api<Response>(path, { raw: true });
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}
