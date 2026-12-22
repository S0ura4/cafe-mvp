import { api, post } from "./lib";

export const canPush = () => typeof Notification !== "undefined" && "serviceWorker" in navigator && "PushManager" in window;
const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Tie this phone to whoever is logged in on it. Safe to call on every start. */
export async function enablePush() {
  if (!canPush() || Notification.permission !== "granted") return;
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes((await api<{ key: string }>("/push/key")).key) }));
  await post("/push/subscribe", sub.toJSON());
}
export async function disablePush() {
  if (!canPush()) return;
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (!sub) return;
  await post("/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}
