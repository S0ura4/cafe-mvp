import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDb, startApp } from "./helpers.js";

let h: Awaited<ReturnType<typeof startApp>>;
let owner: string, cashier: string, waiter: string;

beforeAll(async () => {
  await freshDb();
  h = await startApp();
  owner = await h.login("Sourav Karki", "1111");
  cashier = await h.login("Puja Tamang", "3333");
  waiter = await h.login("Anish Rai", "4444");
  const outlets = (await h.owner.query("SELECT id FROM outlets WHERE hotel_enabled = false")).rows;
  h.setOutlet(outlets[0].id);
});
afterAll(async () => h.close());

const day = async () => (await h.api("GET", "/expenses", undefined, owner)).body;
const drawer = async () => (await h.api("GET", "/day-close", undefined, owner)).body;
const add = (body: object, who = cashier) => h.api("POST", "/expenses", { amount: 50_000, category: "Gas & fuel", ...body }, who);

describe("expenses", () => {
  it("takes cash expenses off the drawer and every expense off the day", async () => {
    const before = await day();
    expect((await add({})).status).toBe(200);
    expect((await add({ amount: 20_000, paidFrom: "other" })).status).toBe(200);
    expect((await drawer()).cashExpenses).toBe(50_000);
    const today = (await day()).days.find((d: any) => d.date === before.today);
    expect(today.expenses).toBe(70_000);
    expect(today.left_over).toBe(today.sales - 70_000);
  });
  it("stops counting a removed entry", async () => {
    const { id } = (await add({ amount: 10_000 })).body;
    expect((await h.api("POST", `/expenses/${id}/void`, {}, cashier)).status).toBe(200);
    expect((await drawer()).cashExpenses).toBe(50_000);
    expect((await day()).rows.find((r: any) => r.id === id).voided).toBe(true);
  });
  it("lets a cashier remove only their own entries", async () => {
    const { id } = (await add({}, owner)).body;
    expect((await h.api("POST", `/expenses/${id}/void`, {}, cashier)).status).toBe(400);
    expect((await h.api("POST", `/expenses/${id}/void`, {}, owner)).status).toBe(200);
  });
  it("refuses bad input, future dates, past drawer cash and waiters", async () => {
    const { today } = await day();
    expect((await add({ amount: 0 })).status).toBe(400);
    expect((await add({ date: "2999-01-01" })).status).toBe(400);
    expect((await add({ date: "2020-01-01" })).status).toBe(400);
    expect((await add({ date: "2020-01-01", paidFrom: "other" })).status).toBe(200);
    expect((await add({ date: today }, waiter)).status).toBe(403);
  });
});
