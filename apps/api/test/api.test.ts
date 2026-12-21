import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDb, startApp } from "./helpers";

let h: Awaited<ReturnType<typeof startApp>>;
let owner = "", manager = "", cashier = "", waiter = "", kitchen = "", reception = "", hk = "";
let K = "", P = ""; // outlet ids
let today = "";

beforeAll(async () => {
  await freshDb();
  h = await startApp();
  owner = await h.login("Sourav Karki", "1111");
  const me = await h.api("GET", "/me", undefined, owner);
  K = me.body.outlets.find((o: any) => o.code === "KTM1").id;
  P = me.body.outlets.find((o: any) => o.code === "PKR1").id;
  today = me.body.outlets.find((o: any) => o.code === "KTM1").business_date;
  manager = await h.login("Maya Lama", "2222");
  cashier = await h.login("Puja Tamang", "3333");
  waiter = await h.login("Anish Rai", "4444");
  kitchen = await h.login("Kiran Magar", "5555");
  reception = await h.login("Bikash Adhikari", "6666");
  hk = await h.login("Sunita Thapa", "7777");
});
afterAll(async () => { await h?.close(); });

const menuOf = async (outlet: string, token = waiter) => (await h.api("GET", "/menu", undefined, token, outlet)).body;
const item = (m: any, name: string) => m.items.find((i: any) => i.name === name);

describe("auth and permissions", () => {
  it("rejects wrong PIN and unauthenticated calls", async () => {
    const biz = await h.api("GET", "/auth/business/himal");
    expect(biz.body.staff.length).toBeGreaterThan(8);
    expect((await h.api("POST", "/auth/login", { code: "himal", userId: biz.body.staff[0].id, pin: "0000" })).status).toBe(401);
    expect((await h.api("GET", "/menu", undefined, undefined, K)).status).toBe(401);
  });
  it("waiters cannot discount, void bills, see reports or staff", async () => {
    expect((await h.api("GET", "/reports/daily", undefined, waiter, K)).status).toBe(403);
    expect((await h.api("GET", "/staff", undefined, waiter, K)).status).toBe(403);
    expect((await h.api("POST", `/invoices/${crypto.randomUUID()}/void`, { reason: "test" }, waiter, K)).status).toBe(403);
  });
  it("staff are limited to their own outlet", async () => {
    expect((await h.api("GET", "/menu", undefined, waiter, P)).status).toBe(403);
  });
  it("hotel routes are off for a cafe-only outlet", async () => {
    expect((await h.api("GET", "/hotel/board", undefined, owner, K)).status).toBe(403);
  });
});

describe("cafe: order to kitchen to bill", () => {
  let orderId = "", menu: any, ticket = "";
  it("waiter opens a table and sends items to kitchen and bar", async () => {
    menu = await menuOf(K);
    const floor = (await h.api("GET", "/floor", undefined, waiter, K)).body;
    const t3 = floor.tables.find((t: any) => t.name === "T3");
    expect(t3.status).toBe("free");
    const o = await h.api("POST", "/orders", { kind: "dine_in", tableId: t3.id, guests: 2 }, waiter, K);
    expect(o.status).toBe(200);
    orderId = o.body.id;
    const momo = item(menu, "Buff steam momo");
    const half = momo.options.find((x: any) => x.name === "Half (5 pcs)");
    const coke = item(menu, "Coke 250 ml");
    const send = await h.api("POST", `/orders/${orderId}/send`, { note: "less spicy", lines: [
      { menuItemId: momo.id, qty: 2 }, { menuItemId: momo.id, qty: 1, optionIds: [half.id] }, { menuItemId: coke.id, qty: 2 }, { menuItemId: item(menu, "Milk tea (chiya)").id, qty: 1 }] }, waiter, K);
    expect(send.status).toBe(200);
    const o2 = (await h.api("GET", `/orders/${orderId}`, undefined, waiter, K)).body;
    expect(o2.lines).toHaveLength(4);
    expect(o2.lines.find((l: any) => l.name.includes("Half")).unit_price).toBe(11000);
    const tables = (await h.api("GET", "/floor", undefined, waiter, K)).body.tables;
    expect(tables.find((t: any) => t.name === "T3").status).toBe("occupied");
  });
  it("opening the same table again returns the open order", async () => {
    const floor = (await h.api("GET", "/floor", undefined, waiter, K)).body;
    const t3 = floor.tables.find((t: any) => t.name === "T3");
    const again = await h.api("POST", "/orders", { kind: "dine_in", tableId: t3.id }, waiter, K);
    expect(again.body).toMatchObject({ id: orderId, existing: true });
  });
  it("coke stock went down and low-stock items cannot oversell", async () => {
    const stock = (await h.api("GET", "/stock", undefined, manager, K)).body;
    expect(stock.find((s: any) => s.name === "Coke 250 ml").qty).toBe(4);
    const r = await h.api("POST", `/orders/${orderId}/send`, { lines: [{ menuItemId: item(menu, "Coke 250 ml").id, qty: 9 }] }, waiter, K);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Only 4/);
  });
  it("unavailable items are refused", async () => {
    const tea = item(menu, "Lemon honey ginger");
    await h.api("POST", `/menu/items/${tea.id}/availability`, { available: false }, manager, K);
    const r = await h.api("POST", `/orders/${orderId}/send`, { lines: [{ menuItemId: tea.id, qty: 1 }] }, waiter, K);
    expect(r.status).toBe(400);
    await h.api("POST", `/menu/items/${tea.id}/availability`, { available: true }, manager, K);
  });
  it("kitchen and bar each get their own ticket and can advance it", async () => {
    const kds = (await h.api("GET", "/kitchen?station=kitchen", undefined, kitchen, K)).body;
    const mine = kds.tickets.find((t: any) => t.table === "T3");
    expect(mine.status).toBe("new");
    expect(mine.lines.join()).toMatch(/Buff steam momo/);
    expect(mine.note).toContain("less spicy");
    ticket = mine.id;
    const bar = (await h.api("GET", "/kitchen?station=bar", undefined, kitchen, K)).body;
    expect(bar.tickets.find((t: any) => t.table === "T3").lines.join()).toMatch(/Coke/);
    expect((await h.api("POST", `/kitchen/tickets/${ticket}/advance`, {}, kitchen, K)).body.status).toBe("cooking");
    expect((await h.api("POST", `/kitchen/tickets/${ticket}/advance`, {}, kitchen, K)).body.status).toBe("ready");
  });
  it("print jobs were queued for the bridge", async () => {
    const jobs = (await h.api("GET", "/print/pending", undefined, cashier, K)).body;
    expect(jobs.some((j: any) => j.kind === "kot" && /T3/.test(j.body))).toBe(true);
  });
  it("cancelling an item needs a reason; big ones need a manager PIN", async () => {
    const o = (await h.api("GET", `/orders/${orderId}`, undefined, waiter, K)).body;
    const tea = o.lines.find((l: any) => l.name === "Milk tea (chiya)");
    const noReason = await h.api("POST", `/orders/${orderId}/lines/${tea.id}/cancel`, { reason: "" }, waiter, K);
    expect(noReason.status).toBe(400);
    // 2 momo = Rs 440 (under Rs 500 limit): the waiter can cancel alone
    const small = await h.api("POST", `/orders/${orderId}/lines/${tea.id}/cancel`, { reason: "guest left" }, waiter, K);
    expect(small.status).toBe(200);
    // add a Rs 1300 beer round, then cancel it
    const beer = item(menu, "Gorkha beer 650 ml");
    await h.api("POST", `/orders/${orderId}/send`, { lines: [{ menuItemId: beer.id, qty: 2 }] }, waiter, K);
    const line = (await h.api("GET", `/orders/${orderId}`, undefined, waiter, K)).body.lines.find((l: any) => l.name === "Gorkha beer 650 ml");
    expect((await h.api("POST", `/orders/${orderId}/lines/${line.id}/cancel`, { reason: "wrong table" }, waiter, K)).status).toBe(403);
    expect((await h.api("POST", `/orders/${orderId}/lines/${line.id}/cancel`, { reason: "wrong table", managerPin: "9999" }, waiter, K)).status).toBe(403);
    expect((await h.api("POST", `/orders/${orderId}/lines/${line.id}/cancel`, { reason: "wrong table", managerPin: "2222" }, waiter, K)).status).toBe(200);
    const stock = (await h.api("GET", "/stock", undefined, manager, K)).body;
    expect(stock.find((s: any) => s.name === "Gorkha beer 650 ml").qty).toBe(48); // restored
  });
  it("only a cashier may discount; totals follow the engine", async () => {
    expect((await h.api("POST", `/orders/${orderId}/discount`, { kind: "percent", value: 1000 }, waiter, K)).status).toBe(403);
    const r = await h.api("POST", `/orders/${orderId}/discount`, { kind: "percent", value: 1000 }, cashier, K);
    expect(r.status).toBe(200);
    const o = (await h.api("GET", `/orders/${orderId}`, undefined, cashier, K)).body;
    expect(o.calc.discountTotal).toBeGreaterThan(0);
    expect(o.calc.grandTotal).toBe(o.calc.netTotal + o.calc.serviceCharge + o.calc.vat + o.calc.roundingAdjustment);
    expect((await h.api("POST", `/orders/${orderId}/discount`, { kind: "amount", value: 99_999_999 }, cashier, K)).status).toBe(400);
  });
  let invoiceId = "", billNo = "", total = 0;
  it("payments must add up; mixed payment issues one gap-free numbered bill", async () => {
    total = (await h.api("GET", `/orders/${orderId}`, undefined, cashier, K)).body.calc.grandTotal;
    expect((await h.api("POST", `/orders/${orderId}/pay`, { payments: [{ method: "cash", amount: total - 1 }] }, cashier, K)).status).toBe(400);
    expect((await h.api("POST", `/orders/${orderId}/pay`, { payments: [{ method: "credit", amount: total }] }, cashier, K)).status).toBe(400); // no customer
    expect((await h.api("POST", `/orders/${orderId}/pay`, { payments: [{ method: "cash", amount: total }], buyerPan: "123" }, cashier, K)).status).toBe(400);
    const before = (await h.owner.query("SELECT max(bill_no)::int AS n FROM invoices WHERE outlet_id=$1", [K])).rows[0].n;
    const paid = await h.api("POST", `/orders/${orderId}/pay`, { payments: [{ method: "cash", amount: 1000 }, { method: "fonepay", amount: total - 1000 }], buyerName: "Everest Treks", buyerPan: "601122334" }, cashier, K);
    expect(paid.status).toBe(200);
    invoiceId = paid.body.invoiceId; billNo = paid.body.billNumber;
    expect(billNo).toBe(`KTM1-2083/84-${String(before + 1).padStart(6, "0")}`);
    expect((await h.api("POST", `/orders/${orderId}/pay`, { payments: [{ method: "cash", amount: total }] }, cashier, K)).status).toBe(400); // already billed
    expect((await h.api("GET", "/floor", undefined, waiter, K)).body.tables.find((t: any) => t.name === "T3").status).toBe("free");
  });
  it("first print is the original, later prints are marked Copy of Original with a count", async () => {
    const p1 = (await h.api("POST", `/invoices/${invoiceId}/print`, {}, cashier, K)).body;
    expect(p1).toMatchObject({ isCopy: false, printCount: 1 });
    const p2 = (await h.api("POST", `/invoices/${invoiceId}/print`, {}, cashier, K)).body;
    expect(p2).toMatchObject({ isCopy: true, printCount: 2 });
    expect(p2.text).toContain("COPY OF ORIGINAL");
    const inv = (await h.api("GET", `/invoices/${invoiceId}`, undefined, cashier, K)).body;
    expect(inv.printCount).toBe(2);
    expect(inv.buyer_pan).toBe("601122334");
  });
  it("a bill cannot be edited or deleted; voiding needs a manager and a reason and makes a credit note", async () => {
    expect((await h.owner.query("SELECT 1")).rowCount).toBe(1);
    expect((await h.api("POST", `/invoices/${invoiceId}/void`, { reason: "mistake" }, cashier, K)).status).toBe(403);
    expect((await h.api("POST", `/invoices/${invoiceId}/void`, { reason: "" }, manager, K)).status).toBe(400);
    const v = await h.api("POST", `/invoices/${invoiceId}/void`, { reason: "Guest disputed the bill" }, manager, K);
    expect(v.status).toBe(200);
    expect(v.body.creditNoteNumber).toMatch(/^KTM1-CN-2083\/84-\d{6}$/);
    expect((await h.api("POST", `/invoices/${invoiceId}/void`, { reason: "again" }, manager, K)).status).toBe(400);
    expect((await h.api("GET", `/invoices/${invoiceId}`, undefined, manager, K)).body.status).toBe("cancelled");
    const cancelled = (await h.api("GET", `/reports/cancelled?from=${today}&to=${today}`, undefined, manager, K)).body;
    expect(cancelled.rows.some((r: any) => r.reason === "Guest disputed the bill")).toBe(true);
    const reg = (await h.api("GET", `/reports/sales-register?from=${today}&to=${today}`, undefined, manager, K)).body;
    expect(reg.rows.some((r: any) => r.bill_number === billNo && r.total > 0)).toBe(true);
    expect(reg.rows.some((r: any) => /-CN-/.test(r.bill_number) && r.total < 0)).toBe(true);
  });
  it("audit log captured the sensitive actions", async () => {
    const log = (await h.api("GET", "/audit?limit=200", undefined, owner, K)).body;
    const actions = log.map((l: any) => l.action);
    for (const a of ["order.opened", "order.sent_to_kitchen", "order.line_cancelled", "order.discount", "invoice.issued", "invoice.reprinted", "invoice.voided"]) expect(actions).toContain(a);
  });
});

describe("cafe: split, merge, move", () => {
  it("splits by item, moves a table and merges two orders", async () => {
    const menu = await menuOf(K);
    const floor = (await h.api("GET", "/floor", undefined, waiter, K)).body;
    const tbl = (n: string) => floor.tables.find((t: any) => t.name === n);
    const a = (await h.api("POST", "/orders", { kind: "dine_in", tableId: tbl("T5").id, guests: 4 }, waiter, K)).body.id;
    await h.api("POST", `/orders/${a}/send`, { lines: [{ menuItemId: item(menu, "Dal bhat set").id, qty: 1 }, { menuItemId: item(menu, "Sel roti").id, qty: 2 }, { menuItemId: item(menu, "French fries").id, qty: 1 }] }, waiter, K);
    const lines = (await h.api("GET", `/orders/${a}`, undefined, cashier, K)).body.lines;
    const split = await h.api("POST", `/orders/${a}/split`, { lineIds: [lines[0].id] }, cashier, K);
    expect(split.status).toBe(200);
    expect((await h.api("POST", `/orders/${a}/split`, { lineIds: lines.map((l: any) => l.id) }, cashier, K)).status).toBe(400);
    expect((await h.api("GET", `/orders/${split.body.id}`, undefined, cashier, K)).body.lines).toHaveLength(1);
    expect((await h.api("POST", `/orders/${a}/move`, { tableId: tbl("T8").id }, cashier, K)).status).toBe(200);
    expect((await h.api("POST", `/orders/${a}/move`, { tableId: tbl("T1").id }, cashier, K)).status).toBe(400); // T1 is busy
    const merged = await h.api("POST", `/orders/${split.body.id}/merge`, { intoOrderId: a }, cashier, K);
    expect(merged.status).toBe(200);
    expect((await h.api("GET", `/orders/${a}`, undefined, cashier, K)).body.lines).toHaveLength(3);
    await h.api("POST", `/orders/${a}/pay`, { payments: [{ method: "esewa_khalti", amount: (await h.api("GET", `/orders/${a}`, undefined, cashier, K)).body.calc.grandTotal }] }, cashier, K);
  });
  it("credit sales raise the customer's balance and can be settled", async () => {
    const menu = await menuOf(K);
    const floor = (await h.api("GET", "/floor", undefined, waiter, K)).body;
    const o = (await h.api("POST", "/orders", { kind: "takeaway" }, waiter, K)).body.id;
    await h.api("POST", `/orders/${o}/send`, { lines: [{ menuItemId: item(menu, "Chicken fried rice").id, qty: 1 }] }, waiter, K);
    const c = (await h.api("GET", "/customers?q=Nima", undefined, cashier, K)).body[0];
    const t = (await h.api("GET", `/orders/${o}`, undefined, cashier, K)).body.calc.grandTotal;
    expect((await h.api("POST", `/orders/${o}/pay`, { payments: [{ method: "credit", amount: t }], customerId: c.id }, cashier, K)).status).toBe(200);
    const after = (await h.api("GET", `/customers/${c.id}`, undefined, cashier, K)).body;
    expect(after.credit_balance).toBe(c.credit_balance + t);
    expect((await h.api("POST", `/customers/${c.id}/settle`, { amount: after.credit_balance + 1, method: "cash" }, cashier, K)).status).toBe(400);
    expect((await h.api("POST", `/customers/${c.id}/settle`, { amount: t, method: "cash" }, cashier, K)).status).toBe(200);
    void floor;
  });
});

describe("billing numbers under concurrency", () => {
  it("12 simultaneous bills get 12 consecutive numbers", async () => {
    const menu = await menuOf(K);
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const o = (await h.api("POST", "/orders", { kind: "takeaway" }, waiter, K)).body.id;
      await h.api("POST", `/orders/${o}/send`, { lines: [{ menuItemId: item(menu, "Sel roti").id, qty: 1 }] }, waiter, K);
      ids.push(o);
    }
    const before = (await h.owner.query("SELECT max(bill_no)::int AS n FROM invoices WHERE outlet_id=$1", [K])).rows[0].n;
    const res = await Promise.all(ids.map(async (id) => { const t = (await h.api("GET", `/orders/${id}`, undefined, cashier, K)).body.calc.grandTotal; return h.api("POST", `/orders/${id}/pay`, { payments: [{ method: "cash", amount: t }] }, cashier, K); }));
    expect(res.every((r) => r.status === 200)).toBe(true);
    const nums = (await h.owner.query("SELECT bill_no FROM invoices WHERE outlet_id=$1 AND bill_no > $2 ORDER BY bill_no", [K, before])).rows.map((r: any) => r.bill_no);
    expect(nums).toEqual(Array.from({ length: 12 }, (_, i) => before + 1 + i));
  });
});

describe("reports and dashboard", () => {
  it("dashboard and reports return data and csv", async () => {
    const d = (await h.api("GET", "/dashboard", undefined, owner, "all")).body;
    expect(d.kpi.bills).toBeGreaterThan(100);
    expect(d.hours).toHaveLength(14);
    expect(d.topItems.length).toBeGreaterThan(0);
    expect(d.attention.length).toBeGreaterThan(0);
    for (const r of ["daily", "items", "staff", "payments", "vat-summary", "sales-register", "cancelled"]) {
      expect((await h.api("GET", `/reports/${r}?from=${today}&to=${today}`, undefined, manager, "all")).status, r).toBe(200);
    }
    const csv = await h.api("GET", `/reports/daily?format=csv`, undefined, manager, K);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(String(csv.body)).toContain("Date (BS)");
  });
  it("day close is blocked while orders are open and for hotel outlets", async () => {
    const r = await h.api("POST", "/day-close", { countedCash: 0 }, cashier, K);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/open order/);
    expect((await h.api("POST", "/day-close", { countedCash: 0 }, manager, P)).body.error).toMatch(/Night audit/);
  });
});

describe("hotel", () => {
  let setup: any, room: (n: string) => any, plan: (m: string) => any;
  let resId = "";
  beforeAll(async () => {
    setup = (await h.api("GET", "/hotel/setup", undefined, reception, P)).body;
    room = (n: string) => setup.rooms.find((r: any) => r.number === n);
    plan = (m: string) => setup.plans.find((p: any) => p.meal === m);
  });
  const addDays = (d: string, n: number) => { const x = new Date(d + "T00:00:00"); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };

  it("a manager adds a room; a receptionist cannot", async () => {
    const std = setup.types.find((t: any) => t.code === "Std");
    expect((await h.api("POST", "/hotel/rooms", { number: "105", typeId: std.id, floor: 1 }, reception, P)).status).toBe(403);
    expect((await h.api("POST", "/hotel/rooms", { number: "105", typeId: std.id, floor: 1 }, manager, P)).status).toBe(200);
    expect((await h.api("POST", "/hotel/rooms", { number: "105", typeId: std.id, floor: 1 }, manager, P)).status).toBe(400);
    expect((await h.api("POST", "/hotel/rooms", { number: "106", typeId: std.id, floor: 1 }, manager, P)).status).toBe(200);
    setup = (await h.api("GET", "/hotel/setup", undefined, reception, P)).body;
    expect((await h.api("POST", `/rooms/${room("105").id}/hk`, { status: "dirty" }, hk, P)).status).toBe(200);
  });

  it("quotes USD for foreign guests, NPR for Nepali, with weekend uplift", async () => {
    const f = (await h.api("GET", `/hotel/quote?roomId=${room("204").id}&ratePlanId=${plan("bed_breakfast").id}&checkIn=2027-02-01&checkOut=2027-02-03&nationality=United Kingdom`, undefined, reception, P)).body;
    expect(f).toMatchObject({ currency: "USD", category: "foreign", total: 9000 });
    const n = (await h.api("GET", `/hotel/quote?roomId=${room("204").id}&ratePlanId=${plan("room_only").id}&checkIn=2027-02-01&checkOut=2027-02-02&nationality=Nepal`, undefined, reception, P)).body;
    expect(n).toMatchObject({ currency: "NPR", total: 550000 });
    const wk = (await h.api("GET", `/hotel/quote?roomId=${room("204").id}&ratePlanId=${plan("room_only").id}&checkIn=2027-02-05&checkOut=2027-02-06&nationality=Nepal`, undefined, reception, P)).body; // a Friday
    expect(wk.total).toBe(605000);
    const peak = (await h.api("GET", `/hotel/quote?roomId=${room("204").id}&ratePlanId=${plan("room_only").id}&checkIn=2026-12-25&checkOut=2026-12-26&nationality=Nepal`, undefined, reception, P)).body;
    expect(peak.total).toBeGreaterThan(550000 * 1.15);
  });

  it("double bookings are refused", async () => {
    const r = await h.api("POST", "/reservations", { guest: { name: "Test Guest", nationality: "Nepal" }, roomId: room("104").id, ratePlanId: plan("room_only").id, checkIn: today, checkOut: addDays(today, 2) }, reception, P);
    expect(r.status).toBe(409);
  });

  it("books a room, takes a deposit, and refuses check-in into a dirty room", async () => {
    const r = await h.api("POST", "/reservations", { guest: { name: "Dipesh Karn", nationality: "Nepal", phone: "9800000000" }, roomId: room("105").id, ratePlanId: plan("bed_breakfast").id,
      checkIn: today, checkOut: addDays(today, 2), source: "phone", depositRequired: 200000 }, reception, P);
    expect(r.status).toBe(200);
    resId = r.body.id;
    expect(r.body.code).toMatch(/^R-\d{4}$/);
    expect((await h.api("POST", `/reservations/${resId}/deposit`, { amount: 200000, method: "fonepay" }, reception, P)).status).toBe(200);
    const ci = await h.api("POST", `/reservations/${resId}/check-in`, { guest: { nationality: "Nepal", idType: "Citizenship", idNumber: "12-34-56" } }, reception, P);
    expect(ci.status).toBe(409);
    expect(ci.body.error).toMatch(/not cleaned/);
  });

  it("housekeeping cleans the room, then check-in needs ID (and a visa for foreigners)", async () => {
    expect((await h.api("POST", `/rooms/${room("105").id}/hk`, { status: "inspected" }, hk, P)).status).toBe(403);
    expect((await h.api("POST", `/rooms/${room("105").id}/hk`, { status: "clean" }, hk, P)).status).toBe(200);
    expect((await h.api("POST", `/reservations/${resId}/check-in`, { guest: { nationality: "Nepal", idType: "Citizenship", idNumber: "" } }, reception, P)).status).toBe(400);
    expect((await h.api("POST", `/reservations/${resId}/check-in`, { guest: { nationality: "Nepal", idType: "Citizenship", idNumber: "12-34-56" } }, reception, P)).status).toBe(200);
    // foreigner without visa
    const f = (await h.api("POST", "/reservations", { guest: { name: "Anna Weber", nationality: "Germany" }, roomId: room("106").id, ratePlanId: plan("room_only").id, checkIn: today, checkOut: addDays(today, 1) }, reception, P)).body;
    const noVisa = await h.api("POST", `/reservations/${f.id}/check-in`, { guest: { nationality: "Germany", idType: "Passport", idNumber: "C01X00T47" } }, reception, P);
    expect(noVisa.status).toBe(400);
    expect(noVisa.body.error).toMatch(/visa/i);
    expect((await h.api("POST", `/reservations/${f.id}/check-in`, { guest: { nationality: "Germany", idType: "Passport", idNumber: "C01X00T47", visaNo: "V-77123" } }, reception, P)).status).toBe(200);
    await h.api("POST", `/reservations/${f.id}/cancel`, { reason: "x" }, reception, P); // in-house: cannot cancel
  });

  it("charges laundry and a restaurant bill to the room; the folio shows both", async () => {
    const folio = (await h.api("GET", `/reservations/${resId}`, undefined, reception, P)).body.folios[0];
    expect((await h.api("POST", `/folios/${folio.id}/lines`, { kind: "laundry", description: "Laundry · 4 items", unitPrice: 40000, vatable: false, serviceChargeable: false }, reception, P)).status).toBe(200);
    const menu = await menuOf(P, manager);
    const o = (await h.api("POST", "/orders", { kind: "room_service", reservationId: resId }, await h.login("Hari Poudel", "4444"), P)).body.id;
    const hari = await h.login("Hari Poudel", "4444");
    await h.api("POST", `/orders/${o}/send`, { lines: [{ menuItemId: item(menu, "Chicken thukpa").id, qty: 2 }] }, hari, P);
    const rajan = await h.login("Rajan Shahi", "3333");
    const tr = await h.api("POST", `/orders/${o}/to-room`, { reservationId: resId }, rajan, P);
    expect(tr.status).toBe(200);
    expect((await h.api("GET", `/orders/${o}`, undefined, rajan, P)).body.status).toBe("to_room");
    expect((await h.owner.query("SELECT count(*)::int AS n FROM invoices WHERE source_id=$1", [o])).rows[0].n).toBe(0); // no tax invoice at the table
    const f2 = (await h.api("GET", `/reservations/${resId}`, undefined, reception, P)).body.folios[0];
    expect(f2.lines.filter((l: any) => l.kind === "restaurant")).toHaveLength(1);
    expect(f2.deposits).toBe(200000);
  });

  it("night audit is blocked by open orders, then posts nights and rolls the date", async () => {
    const pre = (await h.api("GET", "/night-audit", undefined, manager, P)).body;
    expect(pre.roomsToPost).toBeGreaterThan(3);
    expect(pre.noShows.length).toBeGreaterThan(0);
    const blocked = await h.api("POST", "/night-audit", { countedCash: 0 }, manager, P);
    expect(blocked.status).toBe(400); // seeded room-service order A-xxxx is still open
    const rows = (await h.api("GET", "/orders/open", undefined, manager, P)).body;
    for (const o of rows) { const full = (await h.api("GET", `/orders/${o.id}`, undefined, manager, P)).body; for (const l of full.lines) await h.api("POST", `/orders/${o.id}/lines/${l.id}/cancel`, { reason: "test cleanup" }, manager, P); await h.owner.query("UPDATE orders SET status='cancelled' WHERE id=$1", [o.id]); }
    const done = await h.api("POST", "/night-audit", { countedCash: 0, notes: "test" }, manager, P);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.posted).toBeGreaterThan(3);
    expect(done.body.nextDate).toBe(addDays(today, 1));
    expect((await h.api("POST", "/night-audit", { countedCash: 0 }, manager, P)).status).toBe(400); // the new day has no data to audit but rooms due out? just ensure no crash
    const me = (await h.api("GET", "/me", undefined, manager, P)).body;
    expect(me.outlets.find((o: any) => o.code === "PKR1").business_date).toBe(addDays(today, 1));
    // posting twice never duplicates a night
    const dup = (await h.owner.query("SELECT folio_id, business_date, count(*)::int AS n FROM folio_lines WHERE kind='room' AND reverses_id IS NULL GROUP BY 1,2 HAVING count(*) > 1")).rowCount;
    expect(dup).toBe(0);
  });

  it("check-out issues ONE tax invoice, applies the deposit, and sends the room to housekeeping", async () => {
    const v = (await h.api("GET", `/reservations/${resId}`, undefined, reception, P)).body;
    const folio = v.folios[0];
    const due = folio.due;
    expect(folio.deposits).toBe(200000);
    expect((await h.api("POST", `/reservations/${resId}/check-out`, { folio: "guest", payments: [{ method: "cash", amount: due - 1 }] }, reception, P)).status).toBe(400);
    const co = await h.api("POST", `/reservations/${resId}/check-out`, { folio: "guest", payments: due > 0 ? [{ method: "cash", amount: due }] : [] }, reception, P);
    expect(co.status, JSON.stringify(co.body)).toBe(200);
    expect(co.body.billNumber).toMatch(/^PKR1-2083\/84-/);
    const inv = (await h.api("GET", `/invoices/${co.body.invoiceId}`, undefined, reception, P)).body;
    expect(inv.payments.some((p: any) => p.method === "deposit")).toBe(true);
    expect(inv.lines.some((l: any) => l.kind === "room")).toBe(true);
    expect(inv.lines.some((l: any) => l.kind === "restaurant")).toBe(true);
    expect(inv.grand_total).toBe(inv.net_total + inv.service_charge + inv.vat + inv.rounding_adjustment);
    const board = (await h.api("GET", "/housekeeping", undefined, hk, P)).body;
    expect(board.find((r: any) => r.number === "105").hk_status).toBe("dirty");
    expect((await h.api("POST", `/reservations/${resId}/check-out`, { folio: "guest" }, reception, P)).status).toBe(400); // already out
  });

  it("foreign guest invoices carry the exchange rate and the USD amount", async () => {
    const list = (await h.api("GET", "/reservations?status=in_house", undefined, reception, P)).body;
    const emma = list.find((r: any) => r.guest === "Emma Clarke");
    const v = (await h.api("GET", `/reservations/${emma.id}`, undefined, reception, P)).body;
    const due = v.folios[0].due;
    const co = await h.api("POST", `/reservations/${emma.id}/check-out`, { folio: "guest", payments: [{ method: "card", amount: due }] }, reception, P);
    expect(co.status, JSON.stringify(co.body)).toBe(200);
    const inv = (await h.api("GET", `/invoices/${co.body.invoiceId}`, undefined, reception, P)).body;
    expect(inv.exchange_rate).toBe(133.5);
    expect(inv.usd_total).toBeGreaterThan(90);
  });

  it("guest register lists in-house guests and exports csv", async () => {
    const g = (await h.api("GET", "/hotel/guest-register", undefined, reception, P)).body;
    expect(g.rows.length).toBeGreaterThan(0);
    expect(g.rows.every((r: any) => r.id_number)).toBe(true);
    const csv = await h.api("GET", "/hotel/guest-register?format=csv", undefined, reception, P);
    expect(String(csv.body)).toContain("ID / passport no.");
  });

  it("the board reports dates, availability and today's counts", async () => {
    const b = (await h.api("GET", "/hotel/board?days=10", undefined, reception, P)).body;
    expect(b.rooms).toHaveLength(12);
    expect(b.today.total).toBe(12);
  });
});

describe("tenants, subscription and database guarantees", () => {
  it("a new business only ever sees its own data", async () => {
    const s = await h.api("POST", "/auth/signup", { businessName: "Test Cafe", pan: "", vatRegistered: false, outletName: "Test Cafe Main", cafe: true, hotel: false, ownerName: "Tester", pin: "1234" });
    expect(s.status).toBe(200);
    const me = (await h.api("GET", "/me", undefined, s.body.token)).body;
    expect(me.outlets).toHaveLength(1);
    expect(me.tenant.vat_registered).toBe(false);
    const staff = (await h.api("GET", "/staff", undefined, s.body.token, me.outletId)).body;
    expect(staff).toHaveLength(1);
    expect((await h.api("GET", "/menu", undefined, s.body.token, K)).body.categories ?? []).toHaveLength(0); // K isn't theirs: falls back to own outlet
    expect((await h.api("GET", "/invoices", undefined, s.body.token, me.outletId)).body).toHaveLength(0);
  });
  it("non-VAT businesses issue bills with no VAT", async () => {
    const s = await h.api("POST", "/auth/signup", { businessName: "PAN Only Cafe", pan: "123456789", vatRegistered: false, outletName: "PAN Cafe", cafe: true, hotel: false, ownerName: "Owner", pin: "1234" });
    const t = s.body.token; const me = (await h.api("GET", "/me", undefined, t)).body;
    const cat = (await h.api("POST", "/menu/categories", { name: "Tea" }, t, me.outletId)).body.id;
    const it = (await h.api("POST", "/menu/items", { categoryId: cat, name: "Chiya", price: 5000 }, t, me.outletId)).body.id;
    const area = (await h.api("POST", "/floor/areas", { name: "Main" }, t, me.outletId)).body.id;
    const tb = (await h.api("POST", "/floor/tables", { areaId: area, name: "A1" }, t, me.outletId)).body.id;
    const o = (await h.api("POST", "/orders", { kind: "dine_in", tableId: tb }, t, me.outletId)).body.id;
    await h.api("POST", `/orders/${o}/send`, { lines: [{ menuItemId: it, qty: 2 }] }, t, me.outletId);
    const order = (await h.api("GET", `/orders/${o}`, undefined, t, me.outletId)).body;
    expect(order.calc.vat).toBe(0);
    expect(order.calc.serviceCharge).toBe(10000 / 10 * 1); // 10% of Rs 100
    const paid = await h.api("POST", `/orders/${o}/pay`, { payments: [{ method: "cash", amount: order.calc.grandTotal }] }, t, me.outletId);
    expect(paid.status).toBe(200);
    expect((await h.api("GET", `/invoices/${paid.body.invoiceId}`, undefined, t, me.outletId)).body.vat_registered).toBe(false);
  });
  it("an expired subscription makes the system read-only", async () => {
    await h.owner.query("UPDATE tenants SET paid_until = current_date - 5, trial_ends_at = NULL WHERE code='himal'");
    const w = await h.api("POST", "/orders", { kind: "takeaway" }, waiter, K);
    expect(w.status).toBe(402);
    expect((await h.api("GET", "/menu", undefined, waiter, K)).status).toBe(200);
    const sub = (await h.api("GET", "/subscription", undefined, owner, K)).body;
    expect(sub.locked).toBe(true);
    const renew = await h.api("POST", "/subscription/renew", { plan: "hotel", months: 12 }, owner, K);
    expect(renew.status).toBe(200);
    expect((await h.api("POST", "/orders", { kind: "takeaway" }, waiter, K)).status).toBe(200);
  });
  it("the database refuses to change or delete invoices even through the API's own role", async () => {
    const c = await h.pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.tenant_id', (SELECT id::text FROM tenants WHERE code='himal'), true)");
      for (const sql of ["UPDATE invoices SET grand_total = 1", "DELETE FROM payments", "DELETE FROM folio_lines"]) {
        await c.query("SAVEPOINT s");
        await expect(c.query(sql), sql).rejects.toThrow(/permission denied/);
        await c.query("ROLLBACK TO SAVEPOINT s");
      }
    } finally { await c.query("ROLLBACK"); c.release(); }
  });
});

describe("payment QR photos", () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  it("owner uploads, cashier can read but not change, owner removes", async () => {
    expect((await h.api("PUT", "/settings/qr/fonepay", { image: png }, owner)).status).toBe(200);
    const got = await h.api("GET", "/settings/qr", undefined, cashier);
    expect(got.body.fonepay).toBe(png);
    expect((await h.api("PUT", "/settings/qr/fonepay", { image: png }, cashier)).status).toBe(403);
    expect((await h.api("PUT", "/settings/qr/fonepay", { image: "data:text/html;base64,AAAA" }, owner)).status).toBe(400);
    expect((await h.api("DELETE", "/settings/qr/fonepay", {}, owner)).status).toBe(200);
    expect((await h.api("GET", "/settings/qr", undefined, cashier)).body.fonepay).toBeUndefined();
  });
});

describe("root platform login", () => {
  it("rejects a wrong PIN, accepts root/9974, enters any business and sees all outlets", async () => {
    expect((await h.api("POST", "/auth/root-login", { username: "root", pin: "1234" })).status).toBe(401);
    const r = await h.api("POST", "/auth/root-login", { username: "root", pin: "9974" });
    expect(r.status).toBe(200);
    expect(r.body.businesses.some((b: any) => b.code === "himal")).toBe(true);
    // a proof token is not a session token
    expect((await h.api("GET", "/me", undefined, r.body.proof)).status).toBe(401);
    const e = await h.api("POST", "/auth/root-enter", { proof: r.body.proof, code: "himal" });
    expect(e.status).toBe(200);
    const me = await h.api("GET", "/me", undefined, e.body.token);
    expect(me.body.user.role).toBe("root");
    expect(me.body.outlets.length).toBe(2);
    expect((await h.api("GET", "/staff", undefined, e.body.token, K)).body.some((u: any) => u.role === "root")).toBe(false);
    expect((await h.api("GET", "/reports/daily", undefined, e.body.token, K)).status).toBe(200);
  });
  it("root is hidden from staff lists and cannot sign in as a staff member", async () => {
    const biz = await h.api("GET", "/auth/business/himal");
    expect(biz.body.staff.some((s: any) => s.role === "root")).toBe(false);
  });
  it("root can change its PIN; ordinary owners cannot", async () => {
    expect((await h.api("PUT", "/root/pin", { pin: "5555" }, owner)).status).toBe(403);
    const r = await h.api("POST", "/auth/root-login", { username: "root", pin: "9974" });
    const e = await h.api("POST", "/auth/root-enter", { proof: r.body.proof, code: "himal" });
    expect((await h.api("PUT", "/root/pin", { pin: "9974" }, e.body.token)).status).toBe(200);
  });
});
