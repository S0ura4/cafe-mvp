import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { delayLevel } from "../src/lib/delay.js";
import { freshDb, startApp } from "./helpers.js";

let h: Awaited<ReturnType<typeof startApp>>;
let waiter = "", kitchen = "", cashier = "", menu: any;
beforeAll(async () => {
  await freshDb();
  h = await startApp();
  const owner = await h.login("Sourav Karki", "1111");
  h.setOutlet((await h.api("GET", "/me", undefined, owner)).body.outlets.find((o: any) => o.code === "KTM1").id);
  waiter = await h.login("Anish Rai", "4444");
  kitchen = await h.login("Kiran Magar", "5555");
  cashier = await h.login("Puja Tamang", "3333");
  menu = (await h.api("GET", "/menu", undefined, waiter)).body;
  // our own tables, so the tests never depend on which seeded ones happen to be free
  const areaId = (await h.api("POST", "/floor/areas", { name: "Test area" }, owner)).body.id;
  for (let i = 1; i <= 20; i++) await h.api("POST", "/floor/tables", { areaId, name: `X${i}` }, owner);
}, 60_000);
afterAll(async () => h.close());

const item = (name: string) => menu.items.find((i: any) => i.name === name).id as string;
const freeTables = async () => (await h.api("GET", "/floor", undefined, waiter)).body.tables.filter((t: any) => t.status === "free" && t.name.startsWith("X"));
const openAt = async (tableId: string, lines: [string, number][]) => {
  const id = (await h.api("POST", "/orders", { kind: "dine_in", tableId, guests: 2 }, waiter)).body.id as string;
  const sent = await h.api("POST", `/orders/${id}/send`, { lines: lines.map(([n, qty]) => ({ menuItemId: item(n), qty })) }, waiter);
  return { id, sent: sent.body };
};
const order = async (id: string) => (await h.api("GET", `/orders/${id}`, undefined, waiter)).body;
const alerts = async (orderId: string) => (await h.api("GET", "/alerts", undefined, kitchen)).body.filter((a: any) => a.orderId === orderId);

describe("no-prep items", () => {
  it("go on the bill without a kitchen or bar ticket", async () => {
    const [t] = await freeTables();
    const { id, sent } = await openAt(t.id, [["Surya cigarette", 2]]);
    expect(sent.toPrepare).toBe(0);
    expect((await order(id)).lines).toHaveLength(1);
    expect(await alerts(id)).toHaveLength(0);
  });
  it("leave only the cooked food on the ticket in a mixed order", async () => {
    const [t] = await freeTables();
    const { id } = await openAt(t.id, [["Surya cigarette", 1], ["Veg kothey momo", 1]]);
    const a = await alerts(id);
    expect(a).toHaveLength(1);
    expect(a[0].items).toBe("1 × Veg kothey momo");
  });
});

describe("changing where an item goes", () => {
  it("takes effect on the next order, and only menu editors may do it", async () => {
    const manager = await h.login("Maya Lama", "2222");
    const coke = item("Coke 250 ml");
    expect((await h.api("POST", `/menu/items/${coke}/station`, { station: "direct" }, waiter)).status).toBe(403);
    expect((await h.api("POST", `/menu/items/${coke}/station`, { station: "direct" }, manager)).status).toBe(200);
    const [t] = await freeTables();
    expect((await openAt(t.id, [["Coke 250 ml", 1]])).sent.toPrepare).toBe(0);
  });
});

describe("merge and split", () => {
  it("merges several tables into one bill and frees the rest", async () => {
    const [a, b, c] = await freeTables();
    const one = await openAt(a.id, [["Veg kothey momo", 1]]);
    const two = await openAt(b.id, [["Veg kothey momo", 2]]);
    const three = await openAt(c.id, [["Surya cigarette", 3]]);
    const r = await h.api("POST", `/orders/${one.id}/absorb`, { orderIds: [two.id, three.id] }, waiter);
    expect(r.status).toBe(200);
    expect((await order(one.id)).lines.reduce((s: number, l: any) => s + l.qty, 0)).toBe(6);
    const names = (await freeTables()).map((t: any) => t.name);
    expect(names).toContain(b.name);
    expect(names).toContain(c.name);
  });
  it("changes nothing if one of the merged orders cannot be merged", async () => {
    const [a, b] = await freeTables();
    const one = await openAt(a.id, [["Veg kothey momo", 1]]);
    const two = await openAt(b.id, [["Veg kothey momo", 1]]);
    const r = await h.api("POST", `/orders/${one.id}/absorb`, { orderIds: [two.id, one.id] }, waiter);
    expect(r.status).toBe(400);
    expect((await order(two.id)).status).toBe("open");
    expect((await order(one.id)).lines).toHaveLength(1);
  });
  it("splits part of a quantity onto the same table, shown as one card with two bills", async () => {
    const [t] = await freeTables();
    const { id } = await openAt(t.id, [["Veg kothey momo", 3]]);
    const line = (await order(id)).lines[0];
    const r = await h.api("POST", `/orders/${id}/split`, { items: [{ lineId: line.id, qty: 1 }] }, waiter);
    expect(r.status).toBe(200);
    expect((await order(id)).lines[0].qty).toBe(2);
    expect((await order(r.body.id)).lines[0].qty).toBe(1);
    const cards = (await h.api("GET", "/floor", undefined, waiter)).body.tables.filter((x: any) => x.name === t.name);
    expect(cards).toHaveLength(1);
    expect(cards[0].orders).toHaveLength(2);
  });
  it("splits to a free table and takes the kitchen ticket along when all its food moves", async () => {
    const [a, b] = await freeTables();
    const { id } = await openAt(a.id, [["Veg kothey momo", 1], ["Surya cigarette", 1]]);
    const momo = (await order(id)).lines.find((l: any) => l.name === "Veg kothey momo");
    const r = await h.api("POST", `/orders/${id}/split`, { items: [{ lineId: momo.id, qty: 1 }], tableId: b.id }, cashier);
    expect((await order(r.body.id)).table_name).toBe(b.name);
    expect((await alerts(r.body.id))[0].table).toBe(b.name);
  });
  it("refuses to move everything or more than was ordered", async () => {
    const [t] = await freeTables();
    const { id } = await openAt(t.id, [["Veg kothey momo", 2]]);
    const line = (await order(id)).lines[0];
    expect((await h.api("POST", `/orders/${id}/split`, { items: [{ lineId: line.id, qty: 2 }] }, waiter)).status).toBe(400);
    expect((await h.api("POST", `/orders/${id}/split`, { items: [{ lineId: line.id, qty: 5 }] }, waiter)).status).toBe(400);
    expect((await order(id)).lines[0].qty).toBe(2);
  });
});

describe("delay alerts", () => {
  it("escalates at the limit and at twice the limit; ready food after 5 minutes", () => {
    expect(delayLevel("new", 11, null, 12)).toBe(0);
    expect(delayLevel("cooking", 12, null, 12)).toBe(1);
    expect(delayLevel("new", 24, null, 12)).toBe(2);
    expect(delayLevel("ready", 90, 4, 12)).toBe(0);
    expect(delayLevel("ready", 90, 5, 12)).toBe(1);
  });
  it("flags an old ticket to the kitchen and the waiter who took it", async () => {
    const [t] = await freeTables();
    const { id } = await openAt(t.id, [["Veg kothey momo", 1]]);
    await h.owner.query("UPDATE kitchen_tickets SET created_at = now() - interval '13 minutes' WHERE order_id=$1", [id]);
    expect((await alerts(id))[0]).toMatchObject({ level: 1, mine: false });
    const mine = (await h.api("GET", "/alerts", undefined, waiter)).body.find((a: any) => a.orderId === id);
    expect(mine.mine).toBe(true);
  });
});

describe("guest menu", () => {
  const slug = async () => (await h.api("GET", "/me", undefined, waiter)).body.outlets.find((o: any) => o.code === "KTM1").menu_slug as string;
  it("is readable without logging in and leaks nothing internal", async () => {
    const r = await h.api("GET", `/public/menu/${await slug()}`);
    expect(r.status).toBe(200);
    expect(r.body.items.length).toBeGreaterThan(5);
    const text = JSON.stringify(r.body);
    for (const secret of ["stock_qty", "tenant_id", "pin_hash", "Sita Gurung", "cost"]) expect(text).not.toContain(secret);
  });
  it("cannot be written to, and an unknown link finds nothing", async () => {
    expect((await h.api("POST", `/public/menu/${await slug()}`, {})).status).toBe(404);
    expect((await h.api("GET", "/public/menu/himal")).status).toBe(404);
  });
  it("leaves hidden categories out", async () => {
    const manager = await h.login("Maya Lama", "2222");
    const counter = menu.categories.find((c: any) => c.name === "Counter").id;
    expect((await h.api("POST", `/menu/categories/${counter}/guest`, { visible: false }, waiter)).status).toBe(403);
    expect((await h.api("POST", `/menu/categories/${counter}/guest`, { visible: false }, manager)).status).toBe(200);
    // a second app instance has an empty cache, like the next request after it expires
    const other = await startApp();
    const body = (await other.api("GET", `/public/menu/${await slug()}`)).body;
    await other.close();
    expect(body.categories.map((c: any) => c.name)).not.toContain("Counter");
    expect(body.items.map((i: any) => i.name)).not.toContain("Surya cigarette");
  });
});

describe("table bell", () => {
  beforeAll(async () => {
    const owner = await h.login("Sourav Karki", "1111");
    const areaId = (await h.api("POST", "/floor/areas", { name: "Bell area" }, owner)).body.id;
    for (const name of ["BELL1", "BELL2"]) await h.api("POST", "/floor/tables", { areaId, name }, owner);
  });
  const codes = async () => (await h.api("GET", "/floor/qr", undefined, await h.login("Maya Lama", "2222"))).body as { id: string; name: string; qr_slug: string }[];
  const ringing = async (who: string) => (await h.api("GET", "/alerts", undefined, who)).body.filter((a: any) => a.status === "call");
  it("rings once however often it is pressed, and reaches the floor", async () => {
    const t = (await codes()).find((x) => x.name === "BELL1")!;
    for (let i = 0; i < 3; i++) expect((await h.api("POST", `/public/table/${t.qr_slug}/call`, { kind: "waiter" })).status).toBe(200);
    const calls = await ringing(waiter);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ table: "BELL1", unassigned: true, level: 0 });
    expect((await h.api("POST", `/calls/${calls[0].id}/answer`, {}, kitchen)).status).toBe(403);
    expect((await h.api("POST", `/calls/${calls[0].id}/answer`, {}, waiter)).status).toBe(200);
    expect(await ringing(waiter)).toHaveLength(0);
    expect((await h.api("GET", `/public/table/${t.qr_slug}`)).body.call).toMatchObject({ answered: true });
    // straight after being answered it cannot be hammered again
    expect((await h.api("POST", `/public/table/${t.qr_slug}/call`, { kind: "waiter" })).status).toBe(429);
  });
  it("takes nothing but the three requests, and a replaced code stops working", async () => {
    const t = (await codes()).find((x) => x.name === "BELL2")!;
    expect((await h.api("POST", `/public/table/${t.qr_slug}/call`, { kind: "free text" })).status).toBe(400);
    const manager = await h.login("Maya Lama", "2222");
    expect((await h.api("POST", `/floor/tables/${t.id}/qr-reset`, {}, waiter)).status).toBe(403);
    expect((await h.api("POST", `/floor/tables/${t.id}/qr-reset`, {}, manager)).status).toBe(200);
    expect((await h.api("GET", `/public/table/${t.qr_slug}`)).status).toBe(404);
  });
  it("only accepts real push services", async () => {
    const keys = { p256dh: "B".repeat(60), auth: "a".repeat(20) };
    expect((await h.api("POST", "/push/subscribe", { endpoint: "http://127.0.0.1:5432/x", keys }, waiter)).status).toBe(400);
    expect((await h.api("POST", "/push/subscribe", { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys }, waiter)).status).toBe(200);
    expect((await h.api("GET", "/push/key", undefined, waiter)).body.key.length).toBeGreaterThan(40);
  });
});

describe("bill after a bell", () => {
  it("turns the ringing call into a bill request instead of dropping it", async () => {
    const owner = await h.login("Sourav Karki", "1111");
    const areaId = (await h.api("POST", "/floor/areas", { name: "Bill area" }, owner)).body.id;
    await h.api("POST", "/floor/tables", { areaId, name: "BL1" }, owner);
    const code = (await h.api("GET", "/floor/qr", undefined, owner)).body.find((x: any) => x.name === "BL1").qr_slug;
    await h.api("POST", `/public/table/${code}/call`, { kind: "waiter" });
    await h.api("POST", `/public/table/${code}/call`, { kind: "bill" });
    const calls = (await h.api("GET", "/alerts", undefined, waiter)).body.filter((a: any) => a.table === "BL1");
    expect(calls).toHaveLength(1);
    expect(calls[0].items).toBe("Asking for the bill");
    // answered within seconds: the bill can be asked again only after the cooldown, a waiter at once
    await h.api("POST", `/calls/${calls[0].id}/answer`, {}, waiter);
    expect((await h.api("POST", `/public/table/${code}/call`, { kind: "bill" })).status).toBe(429);
    expect((await h.api("POST", `/public/table/${code}/call`, { kind: "water" })).status).toBe(200);
  });
});

describe("ordering from the table", () => {
  it("reaches the kitchen only after staff accept it, at the menu price", async () => {
    const owner = await h.login("Sourav Karki", "1111");
    const areaId = (await h.api("POST", "/floor/areas", { name: "Order area" }, owner)).body.id;
    await h.api("POST", "/floor/tables", { areaId, name: "QR1" }, owner);
    const code = (await h.api("GET", "/floor/qr", undefined, owner)).body.find((t: any) => t.name === "QR1").qr_slug;
    const place = () => h.api("POST", `/public/table/${code}/order`, { lines: [{ menuItemId: item("Veg kothey momo"), qty: 2, price: 1 }] });
    expect((await place()).status).toBe(200);
    expect((await place()).status).toBe(429);
    const view = async () => (await h.api("GET", `/public/table/${code}`)).body;
    expect((await view()).order.status).toBe("waiting");
    expect((await view()).bills).toHaveLength(0);
    const call = (await h.api("GET", "/alerts", undefined, waiter)).body.find((a: any) => a.table === "QR1");
    expect(call).toMatchObject({ status: "call", order: true, items: "2 × Veg kothey momo" });
    // a bell can ring while an order waits
    expect((await h.api("POST", `/public/table/${code}/call`, { kind: "water" })).status).toBe(200);
    expect((await h.api("POST", `/calls/${call.id}/accept`, {}, kitchen)).status).toBe(403);
    const ok = await h.api("POST", `/calls/${call.id}/accept`, {}, waiter);
    expect(ok.status).toBe(200);
    expect((await h.api("POST", `/calls/${call.id}/accept`, {}, waiter)).status).toBe(400);
    expect((await order(ok.body.orderId)).lines[0]).toMatchObject({ qty: 2, unit_price: 20000 });
    const after = await view();
    expect(after.order.status).toBe("accepted");
    expect(after.bills[0].total).toBeGreaterThan(40000);
    expect(JSON.stringify(after)).not.toContain("Anish");
  });
});

describe("guest remarks", () => {
  it("are taken during a visit, once, and only managers read them", async () => {
    const owner = await h.login("Sourav Karki", "1111");
    const areaId = (await h.api("POST", "/floor/areas", { name: "Remark area" }, owner)).body.id;
    await h.api("POST", "/floor/tables", { areaId, name: "FB1" }, owner);
    const t = (await h.api("GET", "/floor/qr", undefined, owner)).body.find((x: any) => x.name === "FB1");
    const leave = (rating: number) => h.api("POST", `/public/table/${t.qr_slug}/feedback`, { rating, comment: "Tasty momo" });
    expect((await leave(5)).status).toBe(400); // nobody has eaten at this table
    await openAt(t.id, [["Veg kothey momo", 1]]);
    expect((await leave(9)).status).toBe(400);
    expect((await leave(4)).status).toBe(200);
    expect((await leave(1)).status).toBe(429);
    expect((await h.api("GET", "/feedback", undefined, waiter)).status).toBe(403);
    expect((await h.api("GET", "/feedback", undefined, owner)).body.rows[0]).toMatchObject({ table_name: "FB1", rating: 4 });
  });
  it("accepts only a Google address as the review link", async () => {
    const owner = await h.login("Sourav Karki", "1111");
    const o = (await h.api("GET", "/me", undefined, owner)).body.outlets.find((x: any) => x.code === "KTM1");
    const save = (reviewUrl: string) => h.api("PUT", "/settings/outlet", { name: o.name, serviceChargeBp: 1000, vatBp: 1300, cafe: true, hotel: false, voidLimit: 50000, exchangeRate: 133.5, reviewUrl }, owner);
    expect((await save("https://evil.example/google.com")).status).toBe(400);
    expect((await save("javascript:alert(1)")).status).toBe(400);
    expect((await save("https://g.page/r/abc/review")).status).toBe(200);
  });
});

describe("faster service", () => {
  it("lets the kitchen mark a dish sold out, and waiters are then refused it", async () => {
    const id = item("Veg kothey momo");
    expect((await h.api("POST", `/menu/items/${id}/availability`, { available: false }, kitchen)).status).toBe(200);
    expect((await h.api("GET", "/menu", undefined, waiter)).body.items.find((i: any) => i.id === id).available).toBe(false);
    expect((await h.api("POST", `/menu/items/${id}/availability`, { available: true }, kitchen)).status).toBe(200);
  });
  it("offers what sells most as popular", async () => {
    const menu = (await h.api("GET", "/menu", undefined, waiter)).body;
    expect(menu.popular.length).toBeGreaterThan(0);
    expect(menu.popular.length).toBeLessThanOrEqual(8);
  });
});

describe("dish photos", () => {
  const jpeg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString("base64");
  it("is added by a manager, seen by guests without logging in, and removable", async () => {
    const owner = await h.login("Sourav Karki", "1111");
    const id = item("Veg kothey momo");
    const put = (image: string | null, token = owner) => h.api("PUT", `/menu/items/${id}/photo`, { image }, token);
    expect((await put(jpeg, waiter)).status).toBe(403);
    expect((await put("data:image/svg+xml;base64,PHN2Zz4=")).status).toBe(400);
    expect((await put("data:image/png;base64," + Buffer.from("<script>").toString("base64"))).status).toBe(400);
    expect((await put("data:image/jpeg;base64," + "/9j/".repeat(70_000))).status).toBe(400);
    const photo = (await put(jpeg)).body.photo as string;
    const file = await h.api("GET", `/public/photo/${photo}`);
    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toContain("image/jpeg");
    expect((await h.api("GET", "/menu", undefined, waiter)).body.items.find((i: any) => i.id === id).photo).toBe(photo);
    const slug = (await h.api("GET", "/me", undefined, owner)).body.outlets.find((o: any) => o.code === "KTM1").menu_slug;
    // a second app has an empty 10-second menu cache
    const fresh = await startApp();
    expect((await fresh.api("GET", `/public/menu/${slug}`)).body.items.find((i: any) => i.id === id).photo).toBe(photo);
    await fresh.close();
    expect((await put(null)).status).toBe(200);
    expect((await h.api("GET", `/public/photo/${photo}`)).status).toBe(404);
  });
});
