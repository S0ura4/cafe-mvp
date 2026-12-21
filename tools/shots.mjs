// Screenshot every screen as the right role and report console errors / failed requests.
// usage: node shots.mjs <outDir> [baseUrl]
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const out = process.argv[2];
const base = process.argv[3] ?? "http://localhost:3000";
mkdirSync(out, { recursive: true });
const api = async (path, opts = {}, token, outlet) => {
  const r = await fetch(base + "/api" + path, { method: opts.method ?? "GET", body: opts.body ? JSON.stringify(opts.body) : undefined,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(outlet ? { "x-outlet-id": outlet } : {}) } });
  return r.json();
};
const biz = await api("/auth/business/himal");
const tokenFor = async (name, pin) => (await api("/auth/login", { method: "POST", body: { code: "himal", userId: biz.staff.find((s) => s.name === name).id, pin } })).token;
const T = {
  owner: await tokenFor("Sourav Karki", "1111"), manager: await tokenFor("Maya Lama", "2222"), cashier: await tokenFor("Puja Tamang", "3333"), waiter: await tokenFor("Anish Rai", "4444"),
  kitchen: await tokenFor("Kiran Magar", "5555"), reception: await tokenFor("Bikash Adhikari", "6666"), hk: await tokenFor("Sunita Thapa", "7777"), rajan: await tokenFor("Rajan Shahi", "3333"),
};
const me = await api("/me", {}, T.owner);
const K = me.outlets.find((o) => o.code === "KTM1").id, P = me.outlets.find((o) => o.code === "PKR1").id;
const openOrders = await api("/orders/open", {}, T.cashier, K);
const t4 = openOrders.find((o) => o.label === "T4");
const emma = (await api("/reservations?status=in_house", {}, T.reception, P)).find((r) => r.guest === "Emma Clarke");

const shots = [
  { name: "01-login", role: null, url: "/login", w: 420, h: 760 },
  { name: "02-waiter-tables", role: "waiter", outlet: K, url: "/tables", w: 390, h: 844 },
  { name: "03-waiter-order", role: "waiter", outlet: K, url: `/order/${t4?.id}`, w: 390, h: 844 },
  { name: "04-kitchen", role: "kitchen", outlet: K, url: "/kitchen", w: 1024, h: 700 },
  { name: "05-bar", role: "kitchen", outlet: K, url: "/kitchen", w: 1024, h: 700, click: "text=Bar" },
  { name: "06-cashier-billing", role: "cashier", outlet: K, url: `/billing/${t4?.id}`, w: 1280, h: 820 },
  { name: "07-dashboard", role: "owner", outlet: K, url: "/dashboard", w: 1280, h: 900 },
  { name: "08-menu", role: "manager", outlet: K, url: "/menu", w: 1280, h: 820 },
  { name: "09-stock", role: "manager", outlet: K, url: "/stock", w: 1280, h: 700 },
  { name: "10-reports-daily", role: "manager", outlet: K, url: "/reports", w: 1280, h: 820 },
  { name: "11-reports-register", role: "manager", outlet: K, url: "/reports", w: 1280, h: 820, click: "text=Sales register (IRD)" },
  { name: "12-bills", role: "cashier", outlet: K, url: "/bills", w: 1280, h: 820 },
  { name: "13-day-close", role: "manager", outlet: K, url: "/day-close", w: 1280, h: 900 },
  { name: "14-customers", role: "manager", outlet: K, url: "/customers", w: 1280, h: 700 },
  { name: "15-staff", role: "owner", outlet: K, url: "/staff", w: 1280, h: 760 },
  { name: "16-settings", role: "owner", outlet: K, url: "/settings", w: 1280, h: 1000 },
  { name: "17-audit", role: "owner", outlet: K, url: "/audit", w: 1280, h: 760 },
  { name: "18-subscription", role: "owner", outlet: K, url: "/subscription", w: 1280, h: 900 },
  { name: "20-roomboard", role: "reception", outlet: P, url: "/rooms", w: 1280, h: 820, click: "[title^='E. Clarke'], [title^='Emma Clarke']" },
  { name: "21-reservations", role: "reception", outlet: P, url: "/reservations", w: 1280, h: 820 },
  { name: "22-folio", role: "reception", outlet: P, url: `/folio/${emma?.id}?checkout=1`, w: 1280, h: 1300 },
  { name: "23-guests", role: "reception", outlet: P, url: "/guests", w: 1280, h: 700 },
  { name: "24-housekeeping-phone", role: "hk", outlet: P, url: "/housekeeping", w: 390, h: 844 },
  { name: "25-guest-register", role: "reception", outlet: P, url: "/guest-register", w: 1280, h: 760 },
  { name: "26-night-audit", role: "manager", outlet: P, url: "/night-audit", w: 1280, h: 900 },
  { name: "27-hotel-setup-rates", role: "manager", outlet: P, url: "/hotel-setup", w: 1280, h: 900, click: "text=Rate plans" },
  { name: "28-pokhara-billing", role: "rajan", outlet: P, url: "/billing", w: 1280, h: 820 },
];

const browser = await chromium.launch({ executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
const problems = [];
for (const s of shots) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const tag = (m) => problems.push(`[${s.name}] ${m}`);
  page.on("console", (m) => { if (m.type() === "error") tag("console: " + m.text().slice(0, 200)); });
  page.on("pageerror", (e) => tag("pageerror: " + e.message.slice(0, 200)));
  page.on("response", (r) => { if (r.status() >= 400 && r.url().includes("/api/")) tag(`${r.status()} ${r.url().replace(base, "")}`); });
  if (s.role) await page.addInitScript(([t, o]) => { localStorage.setItem("token", t); localStorage.setItem("outlet", o); }, [T[s.role], s.outlet]);
  try {
    await page.goto(base + s.url, { waitUntil: "networkidle", timeout: 20000 });
    await page.waitForTimeout(700);
    if (s.click) { await page.locator(s.click).first().click({ timeout: 4000 }).catch((e) => tag("click failed: " + s.click)); await page.waitForTimeout(700); }
    await page.screenshot({ path: `${out}/${s.name}.png`, fullPage: s.h > 1000 });
  } catch (e) { tag("FAILED: " + e.message.slice(0, 200)); }
  await ctx.close();
}
await browser.close();
console.log(problems.length ? problems.join("\n") : "no console errors or failed requests");
