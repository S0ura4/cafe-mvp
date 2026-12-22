import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { api, store } from "./lib";
import { useSession } from "./session";
import { Icon } from "./ui";

interface Ticket { id: string; status: "new" | "cooking" | "ready"; station: string; orderId: string; mine: boolean; table: string; items: string; ageMin: number; level: 0 | 1 | 2 }
interface Alert { key: string; kind: "new" | "ready" | "late"; title: string; body: string; to: string }

const Ctx = createContext<{ count: number; showAll: () => void; sound: boolean; setSound: (v: boolean) => void }>({ count: 0, showAll: () => {}, sound: true, setSound: () => {} });
export const useAlerts = () => useContext(Ctx);

let audio: AudioContext | null = null;
// browsers only allow sound after the person has touched the page once
if (typeof window !== "undefined") window.addEventListener("pointerdown", () => { audio ??= new AudioContext(); void audio.resume(); }, { capture: true });
function chime(kind: Alert["kind"]) {
  if (!audio) return;
  const tones = { new: [660, 880], ready: [880, 1175], late: [520, 390, 520] }[kind];
  tones.forEach((f, i) => {
    const o = audio!.createOscillator(), g = audio!.createGain(), at = audio!.currentTime + i * 0.18;
    o.frequency.value = f; g.gain.setValueAtTime(0.25, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.16);
    o.connect(g).connect(audio!.destination); o.start(at); o.stop(at + 0.17);
  });
}

/** What this person needs to hear about. The kitchen cooks; the waiter who took the order carries. */
function alertsFor(tickets: Ticket[], role: string, onKitchenScreen: boolean): Alert[] {
  const cook = role === "kitchen" || onKitchenScreen;
  const boss = role === "manager" || role === "owner";
  return tickets.flatMap((t): Alert[] => {
    const at = t.station === "bar" ? "Bar" : "Kitchen";
    if (t.status === "ready") {
      if (!(t.mine || (boss && t.level > 0))) return [];
      return [{ key: `${t.id}:ready:${t.level}`, kind: t.level ? "late" : "ready", title: t.level ? `${t.table}: food waiting to be served` : `${t.table} is ready`, body: t.items, to: `/order/${t.orderId}` }];
    }
    if (t.level > 0 && (cook || t.mine || boss))
      return [{ key: `${t.id}:late:${t.level}`, kind: "late", title: `${t.table} delayed · ${t.ageMin} min`, body: `${at}: ${t.items}`, to: cook ? "/kitchen" : `/order/${t.orderId}` }];
    if (t.status === "new" && cook) return [{ key: `${t.id}:new`, kind: "new", title: `New ${at.toLowerCase()} order · ${t.table}`, body: t.items, to: "/kitchen" }];
    return [];
  });
}

const remember = (k: string, set: Set<string>) => sessionStorage.setItem(k, JSON.stringify([...set].slice(-300)));
const recall = (k: string) => new Set<string>(JSON.parse(sessionStorage.getItem(k) ?? "[]"));

export function AlertProvider({ children }: { children: ReactNode }) {
  const { me, outlet, can } = useSession();
  const nav = useNavigate();
  const path = useLocation().pathname;
  const enabled = outlet.cafe_enabled && can(["kitchen.view", "order.create", "bill.pay"]);
  const q = useQuery<Ticket[]>({ queryKey: ["/alerts", outlet.id], queryFn: () => api<Ticket[]>("/alerts"), enabled: enabled && !!store.token, refetchInterval: 15_000, refetchIntervalInBackground: true });
  const [sound, setSoundState] = useState(localStorage.getItem("alert-sound") !== "off");
  const [dismissed, setDismissed] = useState(() => recall("alerts-dismissed"));
  const announced = useRef(recall("alerts-announced"));

  const alerts = enabled ? alertsFor(q.data ?? [], me.user.role, path.startsWith("/kitchen")) : [];
  const shown = alerts.filter((a) => !dismissed.has(a.key)).sort((a, b) => Number(b.kind === "late") - Number(a.kind === "late"));
  const fresh = alerts.filter((a) => !announced.current.has(a.key));

  useEffect(() => {
    if (!fresh.length) return;
    fresh.forEach((a) => announced.current.add(a.key));
    remember("alerts-announced", announced.current);
    const worst = fresh.find((a) => a.kind === "late") ?? fresh[0]!;
    if (sound) chime(worst.kind);
    if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(worst.kind === "late" ? [200, 100, 200] : 150);
    if (document.hidden && typeof Notification !== "undefined" && Notification.permission === "granted") {
      void navigator.serviceWorker?.ready.then((r) => r.showNotification(worst.title, { body: worst.body, tag: worst.key, icon: "/icon.svg" }));
    }
  }, [fresh.map((a) => a.key).join()]);

  const dismiss = (keys: string[]) => setDismissed((d) => { const next = new Set([...d, ...keys]); remember("alerts-dismissed", next); return next; });
  // one at a time, so the screen stays usable; news fades by itself, a delay waits to be acknowledged
  const top = shown[0];
  useEffect(() => {
    if (!top || top.kind === "late") return;
    const t = setTimeout(() => dismiss([top.key]), 8000);
    return () => clearTimeout(t);
  }, [top?.key]);
  const value = {
    count: alerts.length, sound,
    setSound: (v: boolean) => { localStorage.setItem("alert-sound", v ? "on" : "off"); setSoundState(v); },
    showAll: () => { sessionStorage.removeItem("alerts-dismissed"); setDismissed(new Set()); },
  };
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="alerts noprint" aria-live="assertive">
        {top && (
          <div key={top.key} className={`alert ${top.kind}`} role="alert">
            <span className="ai">{top.kind === "late" ? Icon.clock : top.kind === "ready" ? Icon.bell : Icon.kitchen}</span>
            <button className="abody" onClick={() => { dismiss([top.key]); nav(top.to); }}><b>{top.title}</b><span>{top.body}</span></button>
            <button className="ax" aria-label="Dismiss" onClick={() => dismiss([top.key])}>{Icon.close}</button>
          </div>
        )}
        {shown.length > 1 && <button className="aclear" onClick={() => dismiss(shown.map((a) => a.key))}>+{shown.length - 1} more · clear all</button>}
      </div>
    </Ctx.Provider>
  );
}
