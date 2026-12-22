import { useEffect, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { useSession } from "./session";

/** Every accent keeps white button text above 4.5:1. */
export const ACCENTS = [
  { name: "Teal", value: "#0B6E69" }, { name: "Indigo", value: "#3A4DB0" }, { name: "Plum", value: "#7A2E6E" },
  { name: "Terracotta", value: "#A8431F" }, { name: "Forest", value: "#2F6B3A" }, { name: "Slate", value: "#3D4B5C" },
];
export interface Look { mode: "light" | "dark"; accent: string | null }
export const SCREEN_NAME: Record<string, string> = { tables: "Tables", order: "Ordering", kitchen: "Kitchen & bar", billing: "Billing" };
export const screenOf = (path: string) => { const s = path.split("/")[1] ?? ""; return s in SCREEN_NAME ? s : "other"; };

const listeners = new Set<() => void>();
const read = (screen: string) => localStorage.getItem(`look:${screen}`) ?? "";
export function saveLook(screen: string, look: Look) { localStorage.setItem(`look:${screen}`, JSON.stringify(look)); listeners.forEach((f) => f()); }
export function useLook(screen: string): Look {
  const raw = useSyncExternalStore((f) => (listeners.add(f), () => void listeners.delete(f)), () => read(screen));
  const fallback: Look = { mode: "dark", accent: null };
  try { return raw ? { ...fallback, ...JSON.parse(raw) } : fallback; } catch { return fallback; }
}

/** This screen's choice wins over the outlet's brand colour, which wins over the default. */
export function ThemeSync() {
  const { outlet } = useSession();
  const look = useLook(screenOf(useLocation().pathname));
  const accent = look.accent ?? outlet.accent ?? ACCENTS[0]!.value;
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = look.mode;
    root.style.setProperty("--accent", accent);
    return () => { root.style.removeProperty("--accent"); };
  }, [look.mode, accent]);
  return null;
}
