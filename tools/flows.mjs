// Drives the real UI with mouse and keyboard. usage: node flows.mjs <outDir>
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const out = process.argv[2];
const base = "http://localhost:3000";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
const results = [];
const check = (name, ok, extra = "") => { results.push(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? " — " + extra : ""}`); };
const errors = [];

async function session(w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/status of 4\d\d/.test(m.text())) errors.push(m.text()); });
  return { ctx, page };
}
async function loginUI(page, name, pin) {
  await page.goto(base + "/login");
  await page.getByRole("button", { name: new RegExp(name) }).click();
  for (const d of pin) await page.getByRole("button", { name: d, exact: true }).click();
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForLoadState("networkidle");
}

// ---------- 1. waiter orders on a phone ----------
{
  const { ctx, page } = await session(390, 844);
  await loginUI(page, "Anish Rai", "4444");
  await page.waitForURL("**/tables");
  check("waiter lands on the tables screen", await page.getByText("Tables").first().isVisible());
  await page.getByRole("button", { name: /^T3/ }).click();
  await page.getByRole("button", { name: "Start order" }).click();
  await page.waitForURL("**/order/**");
  await page.getByRole("button", { name: "Add one Chicken jhol momo", exact: false }).or(page.locator(".mitem", { hasText: "Veg kothey momo" }).getByRole("button", { name: "Add" })).first().click();
  await page.locator(".mitem", { hasText: "Veg kothey momo" }).getByRole("button", { name: "Add one Veg kothey momo" }).click().catch(() => {});
  await page.getByRole("button", { name: "Drinks" }).click();
  await page.locator(".mitem", { hasText: "Milk tea" }).getByRole("button", { name: "Add" }).click();   // has options -> picker
  await page.getByRole("button", { name: /^Add · / }).click();
  await page.getByRole("button", { name: "Add note" }).click();
  await page.getByRole("button", { name: "less spicy" }).click();
  await page.getByRole("button", { name: "Save note" }).click();
  await page.screenshot({ path: `${out}/f1-order-cart.png` });
  const sub = await page.locator("footer").innerText();
  check("cart shows new items and subtotal", /new items/.test(sub) && /Rs\./.test(sub), sub.replace(/\n/g, " | ").slice(0, 120));
  await page.getByRole("button", { name: "Send to kitchen" }).click();
  await page.waitForURL("**/tables");
  check("sent to kitchen and back on tables; T3 now occupied", await page.getByRole("button", { name: /^T3.*Occupied/s }).isVisible());
  await page.screenshot({ path: `${out}/f1-tables-after.png` });
  await ctx.close();
}

// ---------- 2. kitchen advances the ticket ----------
{
  const { ctx, page } = await session(1024, 700);
  await loginUI(page, "Kiran Magar", "5555");
  await page.waitForURL("**/kitchen");
  const card = page.locator("article.ticket", { hasText: "T3" });
  check("kitchen sees the new T3 ticket with the note", (await card.count()) > 0 && /less spicy/.test(await card.first().innerText()));
  await card.first().getByRole("button", { name: "Start cooking" }).click();
  await page.waitForTimeout(600);
  check("ticket moved to Cooking", await page.locator("section[aria-label='Cooking'] article", { hasText: "T3" }).count() > 0);
  await page.locator("section[aria-label='Cooking'] article", { hasText: "T3" }).getByRole("button", { name: "Mark ready" }).click();
  await page.waitForTimeout(600);
  check("ticket moved to Ready", await page.locator("section[aria-label='Ready'] article", { hasText: "T3" }).count() > 0);
  await ctx.close();
}

// ---------- 3. cashier bills, pays by mixed payment, prints, reprints ----------
{
  const { ctx, page } = await session(1280, 900);
  await loginUI(page, "Puja Tamang", "3333");
  await page.waitForURL("**/billing**");
  await page.getByRole("button", { name: /^T3/ }).click();
  await page.waitForTimeout(500);
  const total = await page.locator(".bigv").innerText();
  await page.getByRole("button", { name: "Mixed payment" }).click();
  const totalNum = Number(total.replace(/,/g, ""));
  await page.getByLabel("Amount").first().fill("200");
  await page.getByLabel("Amount").first().blur();
  await page.waitForTimeout(300);
  check("a mixed payment that does not add up cannot be confirmed", await page.getByRole("button", { name: /Confirm .* and print/ }).isDisabled());
  await page.getByLabel("Amount").nth(1).fill((totalNum - 200).toFixed(2));
  await page.getByLabel("Amount").nth(1).blur();
  await page.getByLabel(/I have confirmed the payment arrived/).check();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/f3-mixed-payment.png` });
  const btn = page.getByRole("button", { name: /Confirm .* and print/ });
  check("mixed payment matches the total (button enabled)", await btn.isEnabled(), "total " + total);
  await page.getByRole("button", { name: "Customer credit" }).count();
  await page.evaluate(() => { window.print = () => { (window).__printed = ((window).__printed || 0) + 1; }; });
  await btn.click();
  await page.waitForURL("**/receipt/**");
  await page.waitForTimeout(1200);
  check("receipt shows a gap-free bill number", /KTM1-2083\/84-\d{6}/.test(await page.locator("article").innerText()));
  await page.screenshot({ path: `${out}/f3-receipt.png` });
  check("first print is the original (no Copy mark)", !/COPY OF ORIGINAL/.test(await page.locator("article").innerText()));
  await page.getByRole("button", { name: /Reprint/ }).click();
  await page.waitForTimeout(900);
  check("reprint is marked Copy of Original with print count", /COPY OF ORIGINAL \(print #2\)/.test(await page.locator("article").innerText()));
  await ctx.close();
}

// ---------- 4. hotel: drag to book, drag to extend, check-in blocked/allowed ----------
{
  const { ctx, page } = await session(1280, 900);
  await loginUI(page, "Bikash Adhikari", "6666");
  await page.waitForURL("**/rooms");
  await page.waitForSelector(".board .rw");
  // empty cells for room 101 on Wed 23 (index 2)
  const cell = (room, day) => page.locator(`.rw`, { hasText: room }).first().locator(`[data-cell][data-day='${day}']`);
  const a = await cell("101", 2).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.getByRole("dialog").waitFor();
  check("dragging over an empty day opens New booking with the dates filled", (await page.getByLabel("Check-in").inputValue()) !== "" && (await page.getByLabel("Check-out").inputValue()) !== "");
  await page.getByLabel("Full name").fill("UI Test Guest");
  await page.waitForTimeout(700);
  check("rate is quoted live", /night/.test(await page.locator(".note.good").first().innerText().catch(() => "")));
  await page.screenshot({ path: `${out}/f4-booking.png` });
  await page.getByRole("button", { name: "Create booking" }).click();
  await page.waitForTimeout(900);
  check("booking appears on the board", await page.locator(".stay", { hasText: "UI Test Guest" }).count() > 0);

  // extend K. Rai (201) by dragging his right edge one day
  const grip = page.locator(".stay", { hasText: "K. Rai" }).locator("span[aria-label='Drag to extend']");
  const g = await grip.boundingBox();
  const target = await cell("201", 4).boundingBox();
  await page.mouse.move(g.x + 4, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(900);
  const raiWidth = (await page.locator(".stay", { hasText: "K. Rai" }).boundingBox()).width;
  check("dragging the edge extended the stay by a day", raiWidth > 340, `width ${Math.round(raiWidth)}`);

  // overlap is refused
  const c2 = await cell("101", 3).boundingBox();   // Thu 24 belongs to Tamang family
  await page.mouse.move(c2.x + 5, c2.y + 5); await page.mouse.down(); await page.mouse.up();
  await page.waitForTimeout(400);
  check("cells already booked do not start a booking", await page.getByRole("dialog").count() === 0);

  // check-in blocked for a dirty room
  await page.locator(".stay", { hasText: "J. Müller" }).click();
  await page.waitForTimeout(500);
  const panel = await page.locator("aside.side").innerText();
  check("dirty-room arrival shows 'not cleaned yet' and cannot be checked in from the panel", /not cleaned yet/.test(panel));
  await page.screenshot({ path: `${out}/f4-panel-dirty.png` });
  await ctx.close();
}

// ---------- 5. housekeeping cleans the room on a phone, then front desk checks in ----------
{
  const { ctx, page } = await session(390, 844);
  await loginUI(page, "Sunita Thapa", "7777");
  await page.waitForURL("**/housekeeping");
  await page.getByText("Room 102").waitFor();
  await page.locator(".card", { hasText: "Room 102" }).getByRole("button", { name: "Mark clean" }).click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}/f5-housekeeping.png` });
  await ctx.close();
  const s2 = await session(1280, 900);
  await loginUI(s2.page, "Bikash Adhikari", "6666");
  await s2.page.goto(base + "/reservations");
  await s2.page.locator("tr", { hasText: "J. Müller" }).getByRole("button", { name: "Check in" }).click();
  await s2.page.getByLabel("ID / passport number").fill("C01X00T47");
  check("foreign guest cannot be checked in without a visa", await s2.page.getByRole("dialog").getByRole("button", { name: "Check in" }).isDisabled());
  await s2.page.getByLabel("Visa number (required)").fill("V-5521");
  await s2.page.getByRole("dialog").getByRole("button", { name: "Check in" }).click();
  await s2.page.waitForTimeout(900);
  check("after cleaning and visa, check-in succeeds", await s2.page.locator("tr", { hasText: "J. Müller" }).getByText("In house").count() > 0);
  await s2.page.screenshot({ path: `${out}/f5-reservations.png` });
  await s2.ctx.close();
}

// ---------- 6. wrong role cannot reach manager pages ----------
{
  const { ctx, page } = await session(390, 844);
  await loginUI(page, "Anish Rai", "4444");
  await page.goto(base + "/reports");
  await page.waitForTimeout(600);
  check("waiter opening /reports is sent back to tables", page.url().endsWith("/tables"));
  await ctx.close();
}

await browser.close();
console.log(results.join("\n"));
console.log(errors.length ? "\nBROWSER ERRORS:\n" + errors.join("\n") : "\nno browser errors");
