/**
 * Demo data: "Himal Hospitality" with a cafe in Thamel and a hotel (+ restaurant) in Pokhara.
 * Matches the sample data in the screen designs. Run:  pnpm --filter @app/api seed [-- --reset]
 * Runs as the database owner (bypasses row-level security).
 */
import pg from "pg";
import { calculateBill } from "@app/billing";
import { migrate } from "@app/db/src/migrate";
import { uuidv7 } from "@app/shared";
import { hashPin } from "./auth.js";
import { OWNER_URL } from "./db.js";
import { addDays, bsOf, fyOf, ymd } from "./lib/invoice.js";

pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v);

const reset = process.argv.includes("--reset");
const c = new pg.Client({ connectionString: OWNER_URL });
await c.connect();

if (reset) {
  await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO PUBLIC; GRANT ALL ON SCHEMA public TO postgres;");
}
await migrate(OWNER_URL);
if ((await c.query("SELECT 1 FROM tenants WHERE code='himal'")).rowCount) {
  console.log("Demo data already there. Use --reset to rebuild.");
  await c.end();
  process.exit(0);
}

// deterministic randomness so every seed looks the same
let seedN = 20261221;
const rnd = () => { seedN |= 0; seedN = (seedN + 0x6d2b79f5) | 0; let t = Math.imul(seedN ^ (seedN >>> 15), 1 | seedN); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
const q = (sql: string, p: unknown[] = []) => c.query(sql, p);
const R = (n: number) => Math.round(n * 100); // rupees -> paisa

const today = ymd(new Date());
const T = uuidv7(), O1 = uuidv7(), O2 = uuidv7();
await q("BEGIN");

// ---------------- tenant, outlets, staff ----------------
await q("INSERT INTO tenants (id,name,pan,vat_registered,code,address,plan,paid_until) VALUES ($1,'Himal Hospitality Pvt. Ltd.','301234567',true,'himal','Thamel, Kathmandu','hotel',$2)", [T, addDays(today, 220)]);
await q("INSERT INTO outlets (id,tenant_id,name,code,cafe_enabled,hotel_enabled,business_date,address) VALUES ($1,$3,'Himal Cafe · Thamel','KTM1',true,false,$4,'Thamel, Kathmandu'), ($2,$3,'Hotel Annapurna View · Pokhara','PKR1',true,true,$4,'Lakeside, Pokhara')", [O1, O2, T, today]);

const U: Record<string, string> = {};
const user = async (key: string, name: string, role: string, pin: string, outlet: string | null) => {
  U[key] = uuidv7();
  await q("INSERT INTO users (id,tenant_id,outlet_id,name,role,pin_hash,phone) VALUES ($1,$2,$3,$4,$5,$6,$7)", [U[key], T, outlet, name, role, hashPin(pin), "98" + String(Math.floor(rnd() * 1e8)).padStart(8, "0")]);
};
await user("owner", "Sourav Karki", "owner", "1111", null);
await user("manager", "Maya Lama", "manager", "2222", null);
await user("puja", "Puja Tamang", "cashier", "3333", O1);
await user("anish", "Anish Rai", "waiter", "4444", O1);
await user("sita", "Sita Gurung", "waiter", "4444", O1);
await user("kiran", "Kiran Magar", "kitchen", "5555", O1);
await user("bikash", "Bikash Adhikari", "receptionist", "6666", O2);
await user("sunita", "Sunita Thapa", "housekeeping", "7777", O2);
await user("hari", "Hari Poudel", "waiter", "4444", O2);
await user("rajan", "Rajan Shahi", "cashier", "3333", O2);
await user("dev", "Dev Bahadur", "kitchen", "5555", O2);

// ---------------- floor, stock, menu ----------------
const areaIds: Record<string, string> = {}, tableIds: Record<string, string> = {};
async function floor(outlet: string, prefix: string, layout: Record<string, string[]>) {
  let s = 0;
  for (const [area, tables] of Object.entries(layout)) {
    const aid = uuidv7(); areaIds[prefix + area] = aid;
    await q("INSERT INTO areas (id,tenant_id,outlet_id,name,sort) VALUES ($1,$2,$3,$4,$5)", [aid, T, outlet, area, s++]);
    for (const t of tables) { const id = uuidv7(); tableIds[prefix + t] = id; await q("INSERT INTO cafe_tables (id,tenant_id,outlet_id,area_id,name,seats) VALUES ($1,$2,$3,$4,$5,$6)", [id, T, outlet, aid, t, pick([2, 4, 4, 6])]); }
  }
}
await floor(O1, "k", { Indoor: ["T1", "T3", "T5", "T6", "T7", "T8"], Rooftop: ["T2", "T4", "T9", "T10"] });
await floor(O2, "p", { "Garden": ["G1", "G2", "G3", "G4"], "Lakeview": ["L1", "L2", "L3"] });

const stockIds: Record<string, string> = {};
async function stock(outlet: string, key: string, name: string, qty: number, low: number, cost: number) {
  const id = uuidv7(); stockIds[key] = id;
  await q("INSERT INTO stock_items (id,tenant_id,outlet_id,name,unit,qty,low_threshold,cost) VALUES ($1,$2,$3,$4,'pcs',$5,$6,$7)", [id, T, outlet, name, qty, low, R(cost)]);
  await q("INSERT INTO stock_moves (id,tenant_id,stock_item_id,delta,reason,created_by) VALUES ($1,$2,$3,$4,'opening stock',$5)", [uuidv7(), T, id, qty + 30, U.manager]);
  await q("INSERT INTO stock_moves (id,tenant_id,stock_item_id,delta,reason,created_by) VALUES ($1,$2,$3,-30,'sold',$4)", [uuidv7(), T, id, U.puja]);
}
await stock(O1, "kcoke", "Coke 250 ml", 6, 10, 38);
await stock(O1, "kwater", "Mineral water 1 L", 11, 15, 18);
await stock(O1, "kfanta", "Fanta 250 ml", 34, 10, 38);
await stock(O1, "kbeer", "Gorkha beer 650 ml", 48, 12, 290);
await stock(O1, "kjuice", "Real fruit juice", 22, 8, 70);
await stock(O2, "pcoke", "Coke 250 ml", 40, 10, 38);
await stock(O2, "pwater", "Mineral water 1 L", 60, 15, 18);
await stock(O2, "pbeer", "Gorkha beer 650 ml", 36, 12, 290);

type Opt = [kind: "variant" | "addon", name: string, delta: number];
interface MI { cat: string; name: string; note: string; price: number; station?: "bar" | "direct"; stock?: string; incl?: boolean; sc?: boolean; opts?: Opt[] }
const menuK: MI[] = [
  { cat: "Momo", name: "Buff steam momo", note: "10 pcs · with tomato achar", price: 220, opts: [["variant", "Half (5 pcs)", -110], ["addon", "Extra achar", 20], ["addon", "Cheese", 40]] },
  { cat: "Momo", name: "Chicken jhol momo", note: "10 pcs · in sesame soup", price: 280, opts: [["variant", "Half (5 pcs)", -140]] },
  { cat: "Momo", name: "Veg kothey momo", note: "10 pcs · pan-fried", price: 200 },
  { cat: "Momo", name: "Chicken C-momo", note: "Spicy chilli sauce", price: 300, opts: [["addon", "Extra spicy", 0]] },
  { cat: "Drinks", name: "Milk tea (chiya)", note: "Glass", price: 60, station: "bar", opts: [["variant", "Small cup", -10], ["addon", "Masala", 10]] },
  { cat: "Drinks", name: "Lemon honey ginger", note: "Hot", price: 120, station: "bar" },
  { cat: "Drinks", name: "Black coffee", note: "Nepali hill coffee", price: 140, station: "bar" },
  { cat: "Drinks", name: "Coke 250 ml", note: "Bottle", price: 60, station: "bar", stock: "kcoke", incl: true, sc: false },
  { cat: "Drinks", name: "Fanta 250 ml", note: "Bottle", price: 60, station: "bar", stock: "kfanta", incl: true, sc: false },
  { cat: "Drinks", name: "Mineral water 1 L", note: "Sealed", price: 30, station: "bar", stock: "kwater", incl: true, sc: false },
  { cat: "Drinks", name: "Real fruit juice", note: "Mixed fruit", price: 150, station: "bar", stock: "kjuice", incl: true, sc: false },
  { cat: "Drinks", name: "Gorkha beer 650 ml", note: "Bottle", price: 650, station: "bar", stock: "kbeer", incl: true },
  { cat: "Mains", name: "Chicken thukpa", note: "Noodle soup", price: 260 },
  { cat: "Mains", name: "Dal bhat set", note: "Veg, refills included", price: 350, opts: [["addon", "Chicken curry", 150]] },
  { cat: "Mains", name: "Chicken fried rice", note: "Wok-tossed", price: 290 },
  { cat: "Mains", name: "Buff chowmein", note: "Street style", price: 220 },
  { cat: "Snacks", name: "Sel roti", note: "2 pcs", price: 90 },
  { cat: "Snacks", name: "French fries", note: "Salted", price: 180 },
  { cat: "Snacks", name: "Chicken sekuwa", note: "Charcoal grilled", price: 360 },
  { cat: "Desserts", name: "Juju dhau", note: "King curd, Bhaktapur", price: 160 },
  { cat: "Desserts", name: "Chocolate brownie", note: "Warm", price: 220 },
  { cat: "Counter", name: "Surya cigarette", note: "Single stick", price: 30, station: "direct", incl: true, sc: false },
];
const menuP: MI[] = [
  { cat: "Breakfast", name: "Continental breakfast", note: "Toast, eggs, tea or coffee", price: 450 },
  { cat: "Breakfast", name: "Tibetan bread & egg", note: "With honey", price: 250 },
  { cat: "Mains", name: "Dal bhat set", note: "Veg, refills included", price: 350, opts: [["addon", "Chicken curry", 150]] },
  { cat: "Mains", name: "Grilled lake trout", note: "Fresh from Phewa lake", price: 780 },
  { cat: "Mains", name: "Chicken thukpa", note: "Noodle soup", price: 260 },
  { cat: "Mains", name: "Veg pizza", note: "Wood-fired", price: 550 },
  { cat: "Snacks", name: "Buff steam momo", note: "10 pcs", price: 220 },
  { cat: "Drinks", name: "Milk tea (chiya)", note: "Glass", price: 60, station: "bar" },
  { cat: "Drinks", name: "Coke 250 ml", note: "Bottle", price: 60, station: "bar", stock: "pcoke", incl: true, sc: false },
  { cat: "Drinks", name: "Mineral water 1 L", note: "Sealed", price: 30, station: "bar", stock: "pwater", incl: true, sc: false },
  { cat: "Drinks", name: "Gorkha beer 650 ml", note: "Bottle", price: 650, station: "bar", stock: "pbeer", incl: true },
];
const menuIds: Record<string, { id: string; item: MI; outlet: string }> = {};
async function menu(outlet: string, prefix: string, items: MI[]) {
  const cats = new Map<string, string>();
  for (const m of items) {
    if (!cats.has(m.cat)) { const id = uuidv7(); cats.set(m.cat, id); await q("INSERT INTO menu_categories (id,tenant_id,outlet_id,name,sort) VALUES ($1,$2,$3,$4,$5)", [id, T, outlet, m.cat, cats.size]); }
    const id = uuidv7(); menuIds[prefix + m.name] = { id, item: m, outlet };
    await q(`INSERT INTO menu_items (id,tenant_id,outlet_id,category_id,name,note,price,price_includes_tax,station,service_chargeable,stock_item_id,sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [id, T, outlet, cats.get(m.cat), m.name, m.note, R(m.price), !!m.incl, m.station ?? "kitchen", m.sc !== false, m.stock ? stockIds[m.stock] : null, cats.size * 100 + items.indexOf(m)]);
    for (const [kind, name, d] of m.opts ?? []) await q("INSERT INTO menu_options (id,tenant_id,item_id,kind,name,price_delta) VALUES ($1,$2,$3,$4,$5,$6)", [uuidv7(), T, id, kind, name, R(d)]);
  }
}
await menu(O1, "k:", menuK);
await menu(O2, "p:", menuP);

// ---------------- customers ----------------
const CU: Record<string, string> = {};
for (const [k, name, phone, pan, bal] of [["everest", "Everest Treks & Expeditions", "9841000111", "601122334", 12400], ["bank", "Himalayan Bank staff club", "9851000222", "302233445", 8650], ["rajesh", "Rajesh Sharma", "9801000333", null, 0], ["nima", "Nima Sherpa", "9803000444", null, 2100]] as const) {
  CU[k] = uuidv7();
  await q("INSERT INTO customers (id,tenant_id,name,phone,pan,credit_balance) VALUES ($1,$2,$3,$4,$5,$6)", [CU[k], T, name, phone, pan, R(bal)]);
  if (bal) await q("INSERT INTO credit_ledger (id,tenant_id,customer_id,delta,reason,created_by) VALUES ($1,$2,$3,$4,'Opening balance',$5)", [uuidv7(), T, CU[k], R(bal), U.manager]);
}

// ---------------- billing history ----------------
interface Outlet { id: string; code: string; cashier: string; waiters: string[]; prefix: string; sc: number; vat: number }
const outlets: Outlet[] = [
  { id: O1, code: "KTM1", cashier: U.puja!, waiters: [U.anish!, U.sita!], prefix: "k:", sc: 1000, vat: 1300 },
  { id: O2, code: "PKR1", cashier: U.rajan!, waiters: [U.hari!], prefix: "p:", sc: 1000, vat: 1300 },
];
const hourW = [3.2, 5.1, 6.0, 4.4, 9.8, 12.6, 8.1, 5.3, 4.9, 6.2, 14.8, 21.4, 18.9, 10.5];
const popular = (o: Outlet) => Object.entries(menuIds).filter(([k]) => k.startsWith(o.prefix)).map(([, v]) => v);
const payMix = () => { const r = rnd(); return r < 0.55 ? "fonepay" : r < 0.88 ? "cash" : r < 0.95 ? "card" : r < 0.98 ? "esewa_khalti" : "credit"; };
const orderCounters = new Map<string, number>();

async function genDay(o: Outlet, date: string, bills: number, scale: number) {
  const fy = fyOf(date);
  const items = popular(o);
  const weights = items.map((i) => (i.item.name.includes("momo") || i.item.name.includes("Milk tea") ? 3 : i.item.name.includes("Dal") ? 2 : 1));
  const wsum = weights.reduce((a, b) => a + b, 0);
  const pickItem = () => { let r = rnd() * wsum; for (const [i, w] of weights.entries()) { r -= w; if (r <= 0) return items[i]!; } return items[0]!; };
  const hsum = hourW.reduce((a, b) => a + b, 0);
  const slots: number[] = [];
  for (const [i, w] of hourW.entries()) for (let n = 0; n < Math.round((bills * w) / hsum); n++) slots.push(8 + i);
  slots.sort((a, b) => a - b);
  let cash = 0, sales = 0;
  for (const hour of slots) {
    const lines = Array.from({ length: 1 + Math.floor(rnd() * 3 * scale) }, () => { const it = pickItem(); return { it, qty: 1 + (rnd() < 0.3 ? 1 : 0) }; });
    const calc = calculateBill({ lines: lines.map((l, i) => ({ id: String(i), qty: l.qty, unitPrice: R(l.it.item.price), priceIncludesTax: !!l.it.item.incl, serviceChargeable: l.it.item.sc !== false })), serviceChargeBp: o.sc, vatBp: o.vat, vatRegistered: true });
    const no = (await q("SELECT next_series_number($1,$2,$3,'invoice') AS n", [T, o.id, fy])).rows[0].n as number;
    const oc = (orderCounters.get(o.id + date) ?? 0) + 1; orderCounters.set(o.id + date, oc);
    const orderId = uuidv7(), invId = uuidv7();
    const when = `${date} ${String(hour).padStart(2, "0")}:${String(Math.floor(rnd() * 60)).padStart(2, "0")}:00+05:45`;
    const tableNames = Object.keys(tableIds).filter((k) => k.startsWith(o.prefix === "k:" ? "k" : "p"));
    const tbl = pick(tableNames);
    await q("INSERT INTO orders (id,tenant_id,outlet_id,order_no,kind,table_id,guests,waiter_id,status,business_date,opened_at,closed_at) VALUES ($1,$2,$3,$4,'dine_in',$5,2,$6,'billed',$7,$8::timestamptz - interval '35 minutes',$8)",
      [orderId, T, o.id, `A-${String(oc).padStart(4, "0")}`, tableIds[tbl], pick(o.waiters), date, when]);
    const method = payMix();
    const buyerCust = method === "credit" ? pick([CU.everest!, CU.bank!, CU.nima!]) : null;
    await q(`INSERT INTO invoices (id,tenant_id,outlet_id,fiscal_year,bill_no,bill_number,bs_date,ad_date,customer_id,source,source_id,gross_total,discount_total,net_total,service_charge,vat,rounding_adjustment,grand_total,
        service_charge_bp,vat_bp,vat_registered,created_by,created_at,table_label) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'order',$10,$11,$12,$13,$14,$15,0,$16,$17,$18,true,$19,$20,$21)`,
      [invId, T, o.id, fy, no, `${o.code}-${fy}-${String(no).padStart(6, "0")}`, bsOf(date), date, buyerCust, orderId, calc.grossTotal, calc.discountTotal, calc.netTotal, calc.serviceCharge, calc.vat, calc.grandTotal, o.sc, o.vat, o.cashier, when, tbl]);
    for (const [i, l] of lines.entries()) {
      const r = calc.lines[i]!;
      await q("INSERT INTO invoice_lines (id,tenant_id,invoice_id,description,qty,unit_price,discount,net,service_charge,vat,total,menu_item_id,sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
        [uuidv7(), T, invId, l.it.item.name, l.qty, R(l.it.item.price), r.discount, r.net, r.serviceCharge, r.vat, r.total, l.it.id, i]);
    }
    const mixed = method !== "credit" && rnd() < 0.08;
    const parts: [string, number][] = mixed ? [["cash", Math.floor(calc.grandTotal / 2)], ["fonepay", calc.grandTotal - Math.floor(calc.grandTotal / 2)]] : [[method, calc.grandTotal]];
    for (const [m, amt] of parts.filter((p) => p[1] > 0)) {
      await q("INSERT INTO payments (id,tenant_id,outlet_id,invoice_id,method,amount,business_date,created_by,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [uuidv7(), T, o.id, invId, m, amt, date, o.cashier, when]);
      if (m === "cash") cash += amt;
    }
    await q("INSERT INTO invoice_prints (id,tenant_id,invoice_id,printed_by,printed_at) VALUES ($1,$2,$3,$4,$5)", [uuidv7(), T, invId, o.cashier, when]);
    sales += calc.grandTotal;
  }
  return { cash, sales, count: slots.length };
}

const DAYS = 8;
for (let d = DAYS - 1; d >= 0; d--) {
  const date = addDays(today, -d);
  const dow = new Date(date + "T00:00:00").getDay();
  const k = await genDay(outlets[0]!, date, d === 0 ? 174 : Math.round((dow === 5 || dow === 6 ? 170 : 130) + rnd() * 20), 1);
  const p = await genDay(outlets[1]!, date, d === 0 ? 22 : 14 + Math.floor(rnd() * 12), 1.5);
  if (d > 0) for (const [o, g] of [[outlets[0]!, k], [outlets[1]!, p]] as const) {
    const diff = Math.round((rnd() - 0.55) * 2000);
    await q(`INSERT INTO day_closes (id,tenant_id,outlet_id,business_date,opening_cash,expected_cash,counted_cash,difference,sales_total,closed_by,closed_at) VALUES ($1,$2,$3,$4,0,$5,$6,$7,$8,$9,$10)`,
      [uuidv7(), T, o.id, date, g.cash, g.cash + diff, diff, g.sales, o.cashier, `${date} 23:10:00+05:45`]);
  }
}
for (const o of outlets) {   // continue numbering from today's history
  await q("INSERT INTO bill_series (tenant_id,outlet_id,fiscal_year,kind,last_no) VALUES ($1,$2,$3,'order',$4) ON CONFLICT (outlet_id,fiscal_year,kind) DO UPDATE SET last_no=$4", [T, o.id, today, orderCounters.get(o.id + today) ?? 0]);
}

// a few cancelled bills (credit notes) and audited voids
{
  const fy = fyOf(today);
  const inv = (await q("SELECT id,grand_total,outlet_id FROM invoices WHERE outlet_id=$1 AND ad_date=$2 ORDER BY bill_no DESC LIMIT 2 OFFSET 20", [O1, addDays(today, -1)])).rows;
  const reasons = ["Wrong table billed", "Guest changed order after printing"];
  for (const [i, v] of inv.entries()) {
    const no = (await q("SELECT next_series_number($1,$2,$3,'credit_note') AS n", [T, O1, fy])).rows[0].n;
    await q(`INSERT INTO credit_notes (id,tenant_id,invoice_id,reason,amount,created_by,outlet_id,fiscal_year,credit_note_no,credit_note_number,bs_date,ad_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [uuidv7(), T, v.id, reasons[i], v.grand_total, U.manager, O1, fy, no, `KTM1-CN-${fy}-${String(no).padStart(6, "0")}`, bsOf(addDays(today, -1)), addDays(today, -1)]);
    await q("INSERT INTO audit_log (tenant_id,user_id,action,entity,entity_id,after,at) VALUES ($1,$2,'invoice.voided','invoice',$3,$4,$5)", [T, U.manager, v.id, JSON.stringify({ reason: reasons[i], amount: v.grand_total }), `${addDays(today, -1)} 21:30:00+05:45`]);
  }
  for (const [name, val, who, by] of [["Chicken sekuwa", 72000, "Sita Gurung", "Maya Lama"], ["Gorkha beer 650 ml", 130000, "Sita Gurung", "Maya Lama"], ["Chicken fried rice", 58000, "Sita Gurung", "Sita Gurung"]] as const) {
    await q("INSERT INTO audit_log (tenant_id,user_id,action,entity,before,after,at) VALUES ($1,$2,'order.line_cancelled','order_line',$3,$4,now())", [T, U.sita, JSON.stringify({ name, qty: 1, value: val }), JSON.stringify({ reason: "Guest changed mind", approvedBy: by })]);
    void who;
  }
}

// ---------------- today's live orders (Thamel) matching the kitchen & billing designs ----------------
async function liveOrder(o: Outlet, outletTag: string, orderNo: string, table: string | null, kind: string, waiter: string, guests: number, lines: [string, number, string?][], ticketStatus: "new" | "cooking" | "ready", minsAgo: number, opts: { note?: string; reservation?: string; billReq?: boolean; contact?: string } = {}) {
  const id = uuidv7();
  await q("INSERT INTO orders (id,tenant_id,outlet_id,order_no,kind,table_id,reservation_id,guests,waiter_id,contact,business_date,bill_requested,opened_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now() - ($13 || ' minutes')::interval)",
    [id, T, o.id, orderNo, kind, table ? tableIds[outletTag + table] : null, opts.reservation ?? null, guests, waiter, opts.contact ?? null, today, !!opts.billReq, minsAgo + 3]);
  const byStation = new Map<string, string[]>();
  const tickets = new Map<string, string>();
  for (const [name, qty] of lines) {
    const mi = menuIds[o.prefix + name]!;
    const tid = tickets.get(mi.item.station ?? "kitchen") ?? uuidv7();
    tickets.set(mi.item.station ?? "kitchen", tid);
    byStation.set(mi.item.station ?? "kitchen", [...(byStation.get(mi.item.station ?? "kitchen") ?? []), tid]);
  }
  for (const [station, tid] of tickets) {
    const kot = (await q("SELECT next_series_number($1,$2,$3,'kot') AS n", [T, o.id, today])).rows[0].n;
    await q("INSERT INTO kitchen_tickets (id,tenant_id,outlet_id,order_id,station,kot_no,status,note,business_date,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() - ($10 || ' minutes')::interval)",
      [tid, T, o.id, id, station, kot, ticketStatus, opts.note ?? null, today, minsAgo]);
  }
  for (const [name, qty] of lines) {
    const mi = menuIds[o.prefix + name]!;
    await q(`INSERT INTO order_lines (id,tenant_id,order_id,menu_item_id,name,qty,unit_price,price_includes_tax,vatable,service_chargeable,station,status,ticket_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$10,'sent',$11)`, [uuidv7(), T, id, mi.id, name, qty, R(mi.item.price), !!mi.item.incl, mi.item.sc !== false, mi.item.station ?? "kitchen", tickets.get(mi.item.station ?? "kitchen")]);
  }
  return id;
}
const K = outlets[0]!, P = outlets[1]!;
const kc = (n: number) => String(orderCounters.get(K.id + today)! + n).padStart(4, "0");
await liveOrder(K, "k", "A-" + kc(1), "T7", "dine_in", U.sita!, 2, [["Sel roti", 2]], "ready", 2);
await liveOrder(K, "k", "A-" + kc(2), "T2", "dine_in", U.anish!, 2, [["Chicken thukpa", 1]], "ready", 4);
await liveOrder(K, "k", "A-" + kc(3), "T1", "dine_in", U.sita!, 5, [["Chicken C-momo", 3], ["Veg kothey momo", 2]], "cooking", 14, { billReq: false });
await liveOrder(K, "k", "A-" + kc(4), null, "phone", U.puja!, 1, [["Chicken jhol momo", 2]], "cooking", 6, { note: "pack soup separately", contact: "9841555000" });
await liveOrder(K, "k", "A-" + kc(5), "T4", "dine_in", U.anish!, 3, [["Buff steam momo", 2], ["Chicken thukpa", 1]], "new", 1, { note: "less spicy" });
await q("UPDATE orders SET note=NULL WHERE business_date=$1", [today]);
{ // T4's chiya: bar ticket + billing-ready bill
  const t4 = (await q("SELECT id FROM orders WHERE order_no=$1 AND outlet_id=$2 AND business_date=$3", ["A-" + kc(5), K.id, today])).rows[0].id;
  const kot = (await q("SELECT next_series_number($1,$2,$3,'kot') AS n", [T, K.id, today])).rows[0].n, tid = uuidv7();
  await q("INSERT INTO kitchen_tickets (id,tenant_id,outlet_id,order_id,station,kot_no,status,business_date,created_at) VALUES ($1,$2,$3,$4,'bar',$5,'ready',$6, now() - interval '8 minutes')", [tid, T, K.id, t4, kot, today]);
  const mi = menuIds["k:Milk tea (chiya)"]!;
  await q("INSERT INTO order_lines (id,tenant_id,order_id,menu_item_id,name,qty,unit_price,station,status,ticket_id) VALUES ($1,$2,$3,$4,'Milk tea (chiya)',3,$5,'bar','sent',$6)", [uuidv7(), T, t4, mi.id, R(60), tid]);
}
await liveOrder(K, "k", "A-" + kc(6), "T6", "dine_in", U.sita!, 2, [["Dal bhat set", 1], ["Milk tea (chiya)", 2]], "ready", 3, { billReq: true });

await q("UPDATE bill_series SET last_no = last_no + 6 WHERE outlet_id=$1 AND kind='order' AND fiscal_year=$2", [K.id, today]);   // the six live orders above used these numbers

// ---------------- hotel ----------------
const RT: Record<string, string> = {}, RM: Record<string, string> = {};
for (const [code, name, base, cap, am] of [["Std", "Standard", 3500, 2, ["Wi-Fi", "Hot shower", "TV"]], ["Dlx", "Deluxe", 5500, 3, ["Wi-Fi", "Hot shower", "TV", "Lake view", "Balcony"]], ["Suite", "Suite", 9000, 4, ["Wi-Fi", "Bathtub", "TV", "Lake view", "Lounge"]]] as const) {
  RT[code] = uuidv7();
  await q("INSERT INTO room_types (id,tenant_id,outlet_id,name,code,capacity,amenities,base_rate) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [RT[code], T, O2, name, code, cap, am, R(base)]);
}
const hk: Record<string, string> = { "102": "dirty", "202": "dirty", "302": "out_of_order" };
for (const [no, code, fl] of [["101", "Std", 1], ["102", "Std", 1], ["103", "Std", 1], ["104", "Std", 1], ["201", "Dlx", 2], ["202", "Dlx", 2], ["203", "Dlx", 2], ["204", "Dlx", 2], ["301", "Suite", 3], ["302", "Suite", 3]] as const) {
  RM[no] = uuidv7();
  await q("INSERT INTO rooms (id,tenant_id,outlet_id,type_id,number,floor,hk_status) VALUES ($1,$2,$3,$4,$5,$6,$7)", [RM[no], T, O2, RT[code], no, fl, hk[no] ?? "clean"]);
}
await q("INSERT INTO housekeeping_tasks (id,tenant_id,outlet_id,room_id,task,assigned_to) VALUES ($1,$2,$3,$4,'clean',$5), ($6,$2,$3,$7,'clean',$5)", [uuidv7(), T, O2, RM["102"], U.sunita, uuidv7(), RM["202"]]);

const PL: Record<string, string> = {};
const meals = { room_only: ["Room only", 0, 0], bed_breakfast: ["Bed & breakfast", 500, 5], half_board: ["Half board", 1400, 12] } as const;
const usd = { Std: 32, Dlx: 40, Suite: 80 } as const;
for (const [meal, [name, addNpr, addUsd]] of Object.entries(meals)) {
  PL[meal] = uuidv7();
  await q("INSERT INTO rate_plans (id,tenant_id,outlet_id,name,meal) VALUES ($1,$2,$3,$4,$5)", [PL[meal], T, O2, name, meal]);
  for (const [code, base] of [["Std", 3500], ["Dlx", 5500], ["Suite", 9000]] as const) {
    const rows: [string, string, number][] = [["nepali", "NPR", R(base + addNpr)], ["saarc", "NPR", R(Math.round(base * 1.2) + addNpr)], ["foreign", "USD", (usd[code] + addUsd) * 100]];
    for (const [cat, cur, amt] of rows) {
      await q("INSERT INTO rate_plan_rates (id,tenant_id,rate_plan_id,room_type_id,guest_category,currency,amount,weekend_amount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [uuidv7(), T, PL[meal], RT[code], cat, cur, amt, Math.round(amt * 1.1)]);
      await q("INSERT INTO rate_plan_rates (id,tenant_id,rate_plan_id,room_type_id,guest_category,currency,amount,weekend_amount,season_start,season_end) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
        [uuidv7(), T, PL[meal], RT[code], cat, cur, Math.round(amt * 1.2), Math.round(amt * 1.3), "2026-12-24", "2027-01-02"]);   // peak New Year season
    }
  }
}

let resN = 0;
const GU: Record<string, string> = {};
async function reserve(room: string, guest: [string, string, string?, string?, string?], ci: number, co: number, status: "in_house" | "confirmed", plan: keyof typeof meals, o: { source?: string; agent?: string; company?: string; companyPan?: string; dep?: number; depPaid?: number; notes?: string } = {}) {
  const [name, nationality, idType, idNo, visa] = guest;
  const gid = uuidv7(); GU[name] = gid;
  await q("INSERT INTO guests (id,tenant_id,name,nationality,phone,id_type,id_number,visa_no,visa_expiry,address) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
    [gid, T, name, nationality, "98" + String(Math.floor(rnd() * 1e8)).padStart(8, "0"), idType ?? null, idNo ?? null, visa ?? null, visa ? addDays(today, 60) : null, nationality === "Nepal" ? "Pokhara, Kaski" : null]);
  const cat = nationality === "Nepal" ? "nepali" : ["India", "Bangladesh", "Bhutan", "Maldives", "Pakistan", "Sri Lanka", "Afghanistan"].includes(nationality) ? "saarc" : "foreign";
  const id = uuidv7();
  await q(`INSERT INTO reservations (id,tenant_id,outlet_id,code,guest_id,room_id,rate_plan_id,check_in,check_out,adults,status,source,agent_name,company_name,company_pan,guest_category,currency,exchange_rate,deposit_required,deposit_paid,notes,checked_in_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,133.5,$18,$19,$20,$21)`,
    [id, T, O2, `R-${String(++resN).padStart(4, "0")}`, gid, RM[room], PL[plan], addDays(today, ci), addDays(today, co), 2, status, o.source ?? "walk_in", o.agent ?? null, o.company ?? null, o.companyPan ?? null, cat, cat === "foreign" ? "USD" : "NPR", R(o.dep ?? 0), R(o.depPaid ?? 0), o.notes ?? null, status === "in_house" ? `${addDays(today, ci)} 14:00:00+05:45` : null]);
  const fid = uuidv7();
  await q("INSERT INTO folios (id,tenant_id,reservation_id,label) VALUES ($1,$2,$3,'guest')", [fid, T, id]);
  if (o.company) await q("INSERT INTO folios (id,tenant_id,reservation_id,label) VALUES ($1,$2,$3,'company')", [uuidv7(), T, id]);
  if (o.depPaid) await q("INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,unit_price,vatable,service_chargeable,business_date,posted_by) VALUES ($1,$2,$3,'deposit','Advance deposit (fonepay)',$4,false,false,$5,$6)", [uuidv7(), T, fid, R(o.depPaid), addDays(today, -5), U.bikash]);
  if (status === "in_house") {   // nights already posted by past night audits
    const rt = (await q("SELECT type_id FROM rooms WHERE id=$1", [RM[room]])).rows[0].type_id;
    for (let n = ci; n < 0; n++) {
      const date = addDays(today, n);
      const rate = (await q("SELECT amount, currency, weekend_amount, season_start FROM rate_plan_rates WHERE rate_plan_id=$1 AND room_type_id=$2 AND guest_category=$3 AND season_start IS NULL", [PL[plan], rt, cat])).rows[0];
      const dow = new Date(date + "T00:00:00").getDay();
      const amt = (dow === 5 || dow === 6) && rate.weekend_amount ? rate.weekend_amount : rate.amount;
      const npr = rate.currency === "USD" ? Math.round(amt * 133.5) : amt;
      await q("INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,unit_price,business_date,posted_by) VALUES ($1,$2,$3,'room',$4,$5,$6,$7)",
        [uuidv7(), T, fid, `Room ${room} · night of ${bsOf(date)} BS${rate.currency === "USD" ? ` (USD ${(amt / 100).toFixed(2)} @ 133.5)` : ""}`, npr, date, U.bikash]);
    }
  }
  return { id, fid };
}
await reserve("101", ["R. Shrestha", "Nepal", "Citizenship", "27-01-71-04512"], -1, 2, "in_house", "room_only");
await reserve("101", ["Tamang family", "Nepal"], 3, 7, "confirmed", "bed_breakfast", { source: "phone", dep: 5000, depPaid: 5000 });
await reserve("102", ["J. Müller", "Germany"], 0, 3, "confirmed", "bed_breakfast", { source: "online", dep: 4000, depPaid: 4000, notes: "Late arrival, after 9 PM" });
await reserve("103", ["S. Gurung", "Nepal", "Citizenship", "33-02-70-11873"], -2, 1, "in_house", "room_only");
await reserve("103", ["Everest Treks group", "Nepal"], 2, 7, "confirmed", "half_board", { source: "agent", agent: "Everest Treks & Expeditions", company: "Everest Treks & Expeditions", companyPan: "601122334", dep: 30000, depPaid: 0 });
await reserve("104", ["A. Karki", "Nepal", "Driving licence", "01-06-0043121"], -3, 5, "in_house", "bed_breakfast");
await reserve("201", ["K. Rai", "Nepal", "Citizenship", "08-01-68-00231"], -1, 4, "in_house", "bed_breakfast");
await reserve("201", ["Sharma wedding", "Nepal"], 5, 8, "confirmed", "half_board", { source: "phone", dep: 25000, depPaid: 25000, notes: "Wedding party, 3 rooms may be added" });
await reserve("202", ["L. Chen", "China"], 0, 2, "confirmed", "room_only", { source: "online", dep: 5000, depPaid: 0 });
await reserve("203", ["M. Thapa", "Nepal", "Citizenship", "27-03-66-01550"], -1, 3, "in_house", "bed_breakfast");
const emma = await reserve("204", ["Emma Clarke", "United Kingdom", "Passport", "5330 2187 1", "V-2026-884412"], -2, 2, "in_house", "bed_breakfast");
await reserve("204", ["B. Adhikari", "Nepal"], 4, 6, "confirmed", "room_only", { source: "phone" });
await reserve("301", ["P. Joshi", "Nepal"], 0, 6, "confirmed", "half_board", { source: "phone", dep: 10000, depPaid: 10000 });

await q("INSERT INTO bill_series (tenant_id,outlet_id,fiscal_year,kind,last_no) VALUES ($1,$2,'all','reservation',$3) ON CONFLICT (outlet_id,fiscal_year,kind) DO UPDATE SET last_no=$3", [T, O2, resN]);

// Emma's room service and laundry from the room board design
{
  let pn = orderCounters.get(O2 + today) ?? 0;
  const nextNo = () => `A-${String(++pn).padStart(4, "0")}`;
  const emmaNo = nextNo();
  const oid = uuidv7();
  const mi = menuIds["p:Dal bhat set"]!;
  await q("INSERT INTO orders (id,tenant_id,outlet_id,order_no,kind,reservation_id,guests,waiter_id,status,business_date,opened_at,closed_at) VALUES ($1,$2,$3,$7,'room_service',$4,1,$5,'to_room',$6, now() - interval '3 hours', now() - interval '2 hours')", [oid, T, O2, emma.id, U.hari, today, emmaNo]);
  await q("INSERT INTO order_lines (id,tenant_id,order_id,menu_item_id,name,qty,unit_price,service_chargeable,station,status) VALUES ($1,$2,$3,$4,'Dal bhat set',1,$5,false,'kitchen','sent')", [uuidv7(), T, oid, mi.id, R(350)]);
  await q("INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,qty,unit_price,service_chargeable,source_order_id,business_date,posted_by) VALUES ($1,$2,$3,'restaurant',$8,1,$4,false,$5,$6,$7)", [uuidv7(), T, emma.fid, R(350), oid, today, U.hari, `${emmaNo} · Dal bhat set`]);
  await q("INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,qty,unit_price,vatable,service_chargeable,business_date,posted_by) VALUES ($1,$2,$3,'laundry','Laundry · 6 items',1,$4,false,false,$5,$6)", [uuidv7(), T, emma.fid, R(300), today, U.bikash]);
  // other in-house guests ate at the restaurant on their rooms today
  for (const [room, name, price] of [["203", "Buff steam momo", 220], ["104", "Grilled lake trout", 780], ["201", "Veg pizza", 550]] as const) {
    const res = (await q("SELECT v.id, f.id AS fid FROM reservations v JOIN folios f ON f.reservation_id=v.id AND f.label='guest' WHERE v.room_id=$1 AND v.status='in_house'", [RM[room]])).rows[0];
    const o2 = uuidv7(), m2 = menuIds["p:" + name]!; let ono = "";
    await q("INSERT INTO orders (id,tenant_id,outlet_id,order_no,kind,table_id,guests,waiter_id,status,business_date,opened_at,closed_at) VALUES ($1,$2,$3,$4,'dine_in',$5,2,$6,'to_room',$7, now() - interval '5 hours', now() - interval '4 hours')", [o2, T, O2, (ono = nextNo()), tableIds["pL1"], U.hari, today]);
    await q("INSERT INTO order_lines (id,tenant_id,order_id,menu_item_id,name,qty,unit_price,station,status) VALUES ($1,$2,$3,$4,$5,1,$6,'kitchen','sent')", [uuidv7(), T, o2, m2.id, name, R(price)]);
    await q("INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,qty,unit_price,source_order_id,business_date,posted_by) VALUES ($1,$2,$3,'restaurant',$4,1,$5,$6,$7,$8)", [uuidv7(), T, res.fid, `${ono} · ${name}`, R(price), o2, today, U.hari]);
  }
  // room service ticket in the kitchen (design: Room 204, new)
  const rs = uuidv7(), kot = (await q("SELECT next_series_number($1,$2,$3,'kot') AS n", [T, O2, today])).rows[0].n, tk = uuidv7();
  await q("INSERT INTO orders (id,tenant_id,outlet_id,order_no,kind,reservation_id,guests,waiter_id,business_date,opened_at) VALUES ($1,$2,$3,$7,'room_service',$4,1,$5,$6, now() - interval '4 minutes')", [rs, T, O2, emma.id, U.hari, today, nextNo()]);
  await q("INSERT INTO kitchen_tickets (id,tenant_id,outlet_id,order_id,station,kot_no,status,business_date,created_at) VALUES ($1,$2,$3,$4,'kitchen',$5,'new',$6, now() - interval '3 minutes')", [tk, T, O2, rs, kot, today]);
  await q("INSERT INTO order_lines (id,tenant_id,order_id,menu_item_id,name,qty,unit_price,service_chargeable,station,status,ticket_id) VALUES ($1,$2,$3,$4,'Dal bhat set',1,$5,true,'kitchen','sent',$6)", [uuidv7(), T, rs, mi.id, R(350), tk]);
  await q("INSERT INTO bill_series (tenant_id,outlet_id,fiscal_year,kind,last_no) VALUES ($1,$2,$3,'order',$4) ON CONFLICT (outlet_id,fiscal_year,kind) DO UPDATE SET last_no=$4", [T, O2, today, pn]);
}
await q("INSERT INTO audit_log (tenant_id,user_id,action,entity,entity_id) VALUES ($1,$2,'login','user',$3)", [T, U.owner, U.owner]);
await q("COMMIT");

const n = (t: string) => q(`SELECT count(*)::int AS n FROM ${t}`).then((r) => r.rows[0].n);
console.log(`Seeded Himal Hospitality (business code: himal). ${await n("invoices")} invoices, ${await n("menu_items")} menu items, ${await n("reservations")} reservations.`);
console.log("Demo PINs: owner 1111 · manager 2222 · cashier 3333 · waiter 4444 · kitchen 5555 · receptionist 6666 · housekeeping 7777");
await c.end();
