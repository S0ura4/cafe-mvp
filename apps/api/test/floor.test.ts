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
