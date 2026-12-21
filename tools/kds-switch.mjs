// Switches Kitchen -> Bar -> Kitchen repeatedly and fails if the screen ever blanks or shows the loading state.
// usage: node kds-switch.mjs [baseUrl]
import { chromium } from "playwright-core";
const base = process.argv[2] ?? "http://localhost:3000";
const api = async (p, o = {}, t) => (await fetch(base + "/api" + p, { method: o.method ?? "GET", body: o.body && JSON.stringify(o.body), headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) } })).json();
const biz = await api("/auth/business/himal");
const tok = (await api("/auth/login", { method: "POST", body: { code: "himal", userId: biz.staff.find((s) => s.name === "Kiran Magar").id, pin: "5555" } })).token;
const browser = await chromium.launch({ executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1024, height: 700 } })).newPage();
await page.addInitScript((t) => localStorage.setItem("token", t), tok);
await page.goto(base + "/kitchen", { waitUntil: "load" });
await page.waitForSelector(".kds header");
let bad = 0, samples = 0;
for (let i = 0; i < 6; i++) {
  await page.getByRole("tab", { name: i % 2 ? "Kitchen" : "Bar" }).click();
  for (let j = 0; j < 40; j++) {
    const ok = await page.evaluate(() => !!document.querySelector(".kds header .tabs") && document.querySelectorAll(".kds .col2").length === 3);
    samples++; if (!ok) bad++;
    await page.waitForTimeout(15);
  }
}
await browser.close();
console.log(`${samples} samples, ${bad} blank/loading frames`);
process.exit(bad ? 1 : 0);
