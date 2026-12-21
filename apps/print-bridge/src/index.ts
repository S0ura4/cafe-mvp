/**
 * Print bridge (backlog C11). Runs on a PC or Android device at the site.
 * It logs in as a staff member, pulls queued kitchen tickets and receipts from the server,
 * and sends them to the thermal printer, so the browser never needs a print dialog.
 *
 *   BRIDGE_API=http://server:3000 BRIDGE_CODE=himal BRIDGE_STAFF="Puja Tamang" BRIDGE_PIN=3333 \
 *   PRINTER_HOST=192.168.1.50 PRINTER_PORT=9100 pnpm --filter @app/print-bridge start
 *
 * Without PRINTER_HOST it runs in dry-run mode and shows each ticket on screen.
 */
import net from "node:net";
import { encode } from "./escpos.js";

const API = process.env.BRIDGE_API ?? "http://localhost:3000";
const HOST = process.env.PRINTER_HOST;
const PORT = Number(process.env.PRINTER_PORT ?? 9100);
const EVERY = Number(process.env.BRIDGE_POLL_MS ?? 2000);

async function call(path: string, token?: string, body?: unknown, outlet?: string) {
  const r = await fetch(`${API}/api${path}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(outlet ? { "x-outlet-id": outlet } : {}) } });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

async function login() {
  const code = process.env.BRIDGE_CODE ?? "himal", name = process.env.BRIDGE_STAFF, pin = process.env.BRIDGE_PIN;
  if (!name || !pin) throw new Error("Set BRIDGE_STAFF and BRIDGE_PIN (a cashier or kitchen login)");
  const biz = await call(`/auth/business/${code}`);
  const u = biz.staff.find((s: any) => s.name === name);
  if (!u) throw new Error(`No staff named ${name}`);
  return (await call("/auth/login", undefined, { code, userId: u.id, pin })).token as string;
}

function send(data: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host: HOST!, port: PORT, timeout: 5000 }, () => s.end(data, resolve));
    s.on("error", reject);
    s.on("timeout", () => { s.destroy(); reject(new Error("printer timed out")); });
  });
}

export async function printJob(job: { kind: string; title: string; body: string }) {
  if (!HOST) { console.log(`\n=== ${job.title} (${job.kind}) ===\n${job.body}\n`); return; }
  await send(encode(job.title, job.body, { cut: true }));
}

async function main() {
  const token = await login();
  console.log(`Print bridge connected to ${API}. ${HOST ? `Printing to ${HOST}:${PORT}` : "Dry-run mode: no PRINTER_HOST set."}`);
  for (;;) {
    try {
      const jobs = await call("/print/pending", token);
      for (const j of jobs) {
        try { await printJob(j); await call(`/print/${j.id}/done`, token, { ok: true }); }
        catch (e) { console.error(`Could not print ${j.title}: ${(e as Error).message}`); await call(`/print/${j.id}/done`, token, { ok: false }); }
      }
    } catch (e) { console.error("Waiting for server:", (e as Error).message); }
    await new Promise((r) => setTimeout(r, EVERY));
  }
}
if (process.argv[1]?.endsWith("index.ts")) main();
