import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@app/shared";
import { checkPin } from "../auth.js";
import { audit, bad, HttpError, makeRouter, notFound, type Ctx, type Env } from "../framework.js";
import { delayLevel } from "../lib/delay.js";
import { computeBill, issueInvoice, tenantInfo, type BillLine } from "../lib/invoice.js";

const pad = (n: number, w: number) => String(n).padStart(w, "0");

async function activeLines(ctx: Ctx, orderId: string) {
  return (await ctx.db.query("SELECT * FROM order_lines WHERE order_id=$1 AND status <> 'cancelled' ORDER BY created_at, id", [orderId])).rows;
}
export const toBill = (l: any): BillLine => ({ id: l.id, description: l.name, qty: l.qty, unitPrice: l.unit_price, priceIncludesTax: l.price_includes_tax, vatable: l.vatable, serviceChargeable: l.service_chargeable, menuItemId: l.menu_item_id });

export async function loadOrder(ctx: Ctx, id: string) {
  const o = (await ctx.db.query(`SELECT o.*, t.name AS table_name, a.name AS area_name, u.name AS waiter_name, c.name AS customer_name
    FROM orders o LEFT JOIN cafe_tables t ON t.id=o.table_id LEFT JOIN areas a ON a.id=t.area_id LEFT JOIN users u ON u.id=o.waiter_id LEFT JOIN customers c ON c.id=o.customer_id
    WHERE o.id=$1`, [id])).rows[0];
  if (!o) throw notFound("Order not found");
  const lines = await activeLines(ctx, id);
  const tenant = await tenantInfo(ctx);
  const discount = o.discount_kind ? { kind: o.discount_kind, value: o.discount_value } : null;
  const calc = lines.length ? computeBill(ctx, lines.map(toBill), discount, tenant.vat_registered) : null;
  const label = o.table_name ?? (o.kind === "takeaway" ? `Takeaway ${o.order_no}` : o.kind === "phone" ? `Phone ${o.order_no}` : `Room service ${o.order_no}`);
  return { ...o, label, lines, calc };
}

async function approver(ctx: Ctx, pin?: string): Promise<{ id: string; name: string }> {
  if (ctx.role === "manager" || ctx.role === "owner" || ctx.role === "root") return { id: ctx.userId, name: ctx.userName };
  if (!pin) throw new HttpError(403, "Manager PIN needed");
  const mgrs = (await ctx.db.query("SELECT id,name,pin_hash FROM users WHERE active AND role IN ('manager','owner')")).rows;
  const m = mgrs.find((u: any) => checkPin(pin, u.pin_hash));
  if (!m) throw new HttpError(403, "Wrong manager PIN");
  return { id: m.id, name: m.name };
}

async function stockMove(ctx: Ctx, stockItemId: string, delta: number, reason: string, ref?: string) {
  await ctx.db.query("UPDATE stock_items SET qty = qty + $1 WHERE id=$2", [delta, stockItemId]);
  await ctx.db.query("INSERT INTO stock_moves (id,tenant_id,stock_item_id,delta,reason,ref,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)", [uuidv7(), ctx.tenantId, stockItemId, delta, reason, ref ?? null, ctx.userId]);
}

export function cafeRoutes(app: FastifyInstance, env: Env) {
  const route = makeRouter(app, env);
  const M = { module: "cafe" as const };

  // ---------------- menu ----------------
  route("get", "/menu", { ...M, perm: ["order.create", "menu.edit", "bill.pay", "kitchen.view"] }, async (ctx) => {
    const cats = (await ctx.db.query("SELECT * FROM menu_categories WHERE outlet_id=$1 ORDER BY sort, name", [ctx.outlet.id])).rows;
    const items = (await ctx.db.query(`SELECT m.*, s.qty AS stock_qty, p.id AS photo FROM menu_items m LEFT JOIN stock_items s ON s.id=m.stock_item_id LEFT JOIN menu_photos p ON p.item_id=m.id WHERE m.outlet_id=$1 AND m.active ORDER BY m.sort, m.name`, [ctx.outlet.id])).rows;
    const opts = (await ctx.db.query("SELECT o.* FROM menu_options o JOIN menu_items m ON m.id=o.item_id WHERE m.outlet_id=$1 ORDER BY o.kind, o.price_delta", [ctx.outlet.id])).rows;
    const popular = (await ctx.db.query(`SELECT l.menu_item_id AS id FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE o.outlet_id=$1 AND l.status='sent' AND l.menu_item_id IS NOT NULL AND l.created_at > now() - interval '30 days' GROUP BY 1 ORDER BY sum(l.qty) DESC LIMIT 8`, [ctx.outlet.id])).rows.map((r: any) => r.id as string);
    return { popular, categories: cats, items: items.map((i: any) => ({ ...i, options: opts.filter((o: any) => o.item_id === i.id) })) };
  });
  route("post", "/menu/categories", { ...M, perm: "menu.edit" }, async (ctx, req) => {
    const b = z.object({ name: z.string().min(1) }).parse(req.body);
    const id = uuidv7();
    const sort = (await ctx.db.query("SELECT coalesce(max(sort),0)+1 AS s FROM menu_categories WHERE outlet_id=$1", [ctx.outlet.id])).rows[0].s;
    await ctx.db.query("INSERT INTO menu_categories (id,tenant_id,outlet_id,name,sort) VALUES ($1,$2,$3,$4,$5)", [id, ctx.tenantId, ctx.outlet.id, b.name, sort]);
    await audit(ctx, "menu.category_created", "menu_category", id, null, b);
    return { id };
  });
  route("post", "/menu/categories/:id/guest", { ...M, perm: "menu.edit" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const { visible } = z.object({ visible: z.boolean() }).parse(req.body);
    const r = await ctx.db.query("UPDATE menu_categories SET guest_visible=$1 WHERE id=$2 AND outlet_id=$3", [visible, id, ctx.outlet.id]);
    if (!r.rowCount) throw notFound("Category not found");
    await audit(ctx, "menu.category_guest", "menu_category", id, null, { visible });
    ctx.emit("menu");
  });
  route("delete", "/menu/categories/:id", { ...M, perm: "menu.edit" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const n = (await ctx.db.query("SELECT count(*)::int AS n FROM menu_items WHERE category_id=$1 AND active", [id])).rows[0].n;
    if (n) throw bad("Move or remove the items in this category first");
    try { await ctx.db.query("DELETE FROM menu_categories WHERE id=$1", [id]); } catch { throw bad("This category has history and cannot be deleted"); }
  });
  const itemSchema = z.object({
    categoryId: z.string().uuid(), name: z.string().min(1), note: z.string().nullable().optional(), price: z.number().int().min(0),
    priceIncludesTax: z.boolean().default(false), station: z.enum(["kitchen", "bar", "direct"]).default("kitchen"),
    vatable: z.boolean().default(true), serviceChargeable: z.boolean().default(true), stockItemId: z.string().uuid().nullable().optional(),
    options: z.array(z.object({ kind: z.enum(["variant", "addon"]), name: z.string().min(1), priceDelta: z.number().int() })).default([]),
  });
  const saveOptions = async (ctx: Ctx, itemId: string, options: z.infer<typeof itemSchema>["options"]) => {
    await ctx.db.query("DELETE FROM menu_options WHERE item_id=$1", [itemId]);
    for (const o of options) await ctx.db.query("INSERT INTO menu_options (id,tenant_id,item_id,kind,name,price_delta) VALUES ($1,$2,$3,$4,$5,$6)", [uuidv7(), ctx.tenantId, itemId, o.kind, o.name, o.priceDelta]);
  };
  route("post", "/menu/items", { ...M, perm: "menu.edit" }, async (ctx, req) => {
    const b = itemSchema.parse(req.body);
    const id = uuidv7();
    await ctx.db.query(`INSERT INTO menu_items (id,tenant_id,outlet_id,category_id,name,note,price,price_includes_tax,station,vatable,service_chargeable,stock_item_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [id, ctx.tenantId, ctx.outlet.id, b.categoryId, b.name, b.note ?? null, b.price, b.priceIncludesTax, b.station, b.vatable, b.serviceChargeable, b.stockItemId ?? null]);
    await saveOptions(ctx, id, b.options);
    await audit(ctx, "menu.item_created", "menu_item", id, null, { name: b.name, price: b.price });
    ctx.emit("menu");
    return { id };
  });
  route("put", "/menu/items/:id", { ...M, perm: "menu.edit" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = itemSchema.parse(req.body);
    const before = (await ctx.db.query("SELECT name,price,available FROM menu_items WHERE id=$1", [id])).rows[0];
    if (!before) throw notFound();
    await ctx.db.query(`UPDATE menu_items SET category_id=$1,name=$2,note=$3,price=$4,price_includes_tax=$5,station=$6,vatable=$7,service_chargeable=$8,stock_item_id=$9 WHERE id=$10`,
      [b.categoryId, b.name, b.note ?? null, b.price, b.priceIncludesTax, b.station, b.vatable, b.serviceChargeable, b.stockItemId ?? null, id]);
    await saveOptions(ctx, id, b.options);
    await audit(ctx, "menu.item_updated", "menu_item", id, before, { name: b.name, price: b.price });
    ctx.emit("menu");
  });
  route("post", "/menu/items/:id/availability", { ...M, perm: ["menu.edit", "order.create", "kitchen.view"] }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const { available } = z.object({ available: z.boolean() }).parse(req.body);
    const r = await ctx.db.query("UPDATE menu_items SET available=$1 WHERE id=$2 AND outlet_id=$3", [available, id, ctx.outlet.id]);
    if (!r.rowCount) throw notFound("Item not found");
    await audit(ctx, available ? "menu.item_available" : "menu.item_unavailable", "menu_item", id, null, { available });
    ctx.emit("menu");
  });
  // raster images only, checked by their first bytes: the file is served back to anyone who scans the menu
  route("put", "/menu/items/:id/photo", { ...M, perm: "menu.edit" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const { image } = z.object({ image: z.string().max(280_000, "That picture is too large").nullable() }).parse(req.body);
    if (!(await ctx.db.query("SELECT 1 FROM menu_items WHERE id=$1 AND outlet_id=$2 AND active", [id, ctx.outlet.id])).rowCount) throw notFound("Item not found");
    let file: { mime: string; data: Buffer } | null = null;
    if (image !== null) {
      const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(image);
      if (!m) throw bad("Use a JPG, PNG or WebP picture");
      const data = Buffer.from(m[2]!, "base64");
      const magic = { "image/jpeg": "ffd8ff", "image/png": "89504e47", "image/webp": "52494646" }[m[1] as "image/jpeg"];
      if (!data.toString("hex", 0, 4).startsWith(magic)) throw bad("That file is not a picture");
      if (data.length > 200_000) throw bad("That picture is too large");
      file = { mime: m[1]!, data };
    }
    await ctx.db.query("DELETE FROM menu_photos WHERE item_id=$1", [id]);
    const photo = file ? (await ctx.db.query("INSERT INTO menu_photos (tenant_id,item_id,mime,data) VALUES ($1,$2,$3,$4) RETURNING id", [ctx.tenantId, id, file.mime, file.data])).rows[0].id : null;
    await audit(ctx, photo ? "menu.item_photo" : "menu.item_photo_removed", "menu_item", id, null, null);
    ctx.emit("menu");
    return { photo };
  });
  // the one setting staff change in a hurry, without opening the whole item
  route("post", "/menu/items/:id/station", { ...M, perm: "menu.edit" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const { station } = z.object({ station: z.enum(["kitchen", "bar", "direct"]) }).parse(req.body);
    const r = await ctx.db.query("UPDATE menu_items SET station=$1 WHERE id=$2 AND outlet_id=$3 AND active", [station, id, ctx.outlet.id]);
    if (!r.rowCount) throw notFound("Item not found");
    await audit(ctx, "menu.item_station", "menu_item", id, null, { station });
    ctx.emit("menu");
  });
  route("delete", "/menu/items/:id", { ...M, perm: "menu.edit" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    await ctx.db.query("UPDATE menu_items SET active=false WHERE id=$1", [id]); // kept for history; old bills still reference it
    await audit(ctx, "menu.item_removed", "menu_item", id, null, null);
    ctx.emit("menu");
  });
  route("post", "/menu/import", { ...M, perm: "menu.edit" }, async (ctx, req) => {
    const { csv } = z.object({ csv: z.string().min(1) }).parse(req.body);
    // columns: category,name,price(rupees),station(kitchen|bar),note
    const rows = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(",").map((c) => c.trim()));
    if (rows[0]?.[0]?.toLowerCase() === "category") rows.shift();
    const cats = new Map<string, string>((await ctx.db.query("SELECT id,name FROM menu_categories WHERE outlet_id=$1", [ctx.outlet.id])).rows.map((c: any) => [c.name.toLowerCase(), c.id]));
    let n = 0; const errors: string[] = [];
    for (const [i, r] of rows.entries()) {
      const [cat, name, price, station, note] = r;
      const rupees = Number(price);
      if (!cat || !name || !Number.isFinite(rupees) || rupees < 0) { errors.push(`Row ${i + 1}: needs category, name and a price`); continue; }
      let cid = cats.get(cat.toLowerCase());
      if (!cid) { cid = uuidv7(); await ctx.db.query("INSERT INTO menu_categories (id,tenant_id,outlet_id,name,sort) VALUES ($1,$2,$3,$4,$5)", [cid, ctx.tenantId, ctx.outlet.id, cat, cats.size + 1]); cats.set(cat.toLowerCase(), cid); }
      await ctx.db.query("INSERT INTO menu_items (id,tenant_id,outlet_id,category_id,name,note,price,station) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [uuidv7(), ctx.tenantId, ctx.outlet.id, cid, name, note || null, Math.round(rupees * 100), station === "bar" || station === "direct" ? station : "kitchen"]);
      n++;
    }
    await audit(ctx, "menu.imported", "menu", null, null, { imported: n, errors: errors.length });
    ctx.emit("menu");
    return { imported: n, errors };
  });

  // ---------------- floor plan ----------------
  route("get", "/floor", { ...M, perm: ["order.create", "tables.manage", "bill.pay"] }, async (ctx) => {
    const areas = (await ctx.db.query("SELECT * FROM areas WHERE outlet_id=$1 ORDER BY sort, name", [ctx.outlet.id])).rows;
    const tables = (await ctx.db.query(`SELECT t.id,t.name,t.seats,t.area_id,
        o.id AS order_id, o.order_no, o.bill_requested, o.guests, o.opened_at, u.name AS waiter_name,
        (extract(epoch FROM (now() - o.opened_at)) / 60)::int AS minutes
      FROM cafe_tables t LEFT JOIN orders o ON o.table_id=t.id AND o.status='open' LEFT JOIN users u ON u.id=o.waiter_id
      WHERE t.outlet_id=$1 ORDER BY t.name, o.opened_at`, [ctx.outlet.id])).rows;
    const out = new Map<string, any>();
    for (const t of tables) {
      let card = out.get(t.id);
      if (!card) out.set(t.id, (card = { ...t, status: "free", total: 0, orders: [] }));
      if (!t.order_id) continue;
      const total = (await loadOrder(ctx, t.order_id)).calc?.grandTotal ?? 0;
      card.orders.push({ id: t.order_id, order_no: t.order_no, total, guests: t.guests });
      card.total += total;
      card.status = t.bill_requested || card.status === "bill_printed" ? "bill_printed" : "occupied";
    }
    const calls = (await ctx.db.query("SELECT c.id, c.table_id, c.kind, c.items, c.note, (extract(epoch FROM (now() - c.created_at)) / 60)::int AS age_min FROM table_calls c WHERE c.outlet_id=$1 AND c.answered_at IS NULL AND c.created_at > now() - interval '30 minutes' ORDER BY c.created_at", [ctx.outlet.id])).rows;
    return { areas, tables: [...out.values()], calls };
  });
  const color = z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable();
  route("put", "/floor/areas/:id", { ...M, perm: "tables.manage" }, async (ctx, req) => {
    const b = z.object({ color }).parse(req.body);
    await ctx.db.query("UPDATE areas SET color=$1 WHERE id=$2 AND outlet_id=$3", [b.color, (req.params as { id: string }).id, ctx.outlet.id]);
    ctx.emit("tables"); ctx.emit("kitchen");
  });
  route("post", "/floor/areas", { ...M, perm: "tables.manage" }, async (ctx, req) => {
    const b = z.object({ name: z.string().min(1) }).parse(req.body);
    const id = uuidv7();
    await ctx.db.query("INSERT INTO areas (id,tenant_id,outlet_id,name) VALUES ($1,$2,$3,$4)", [id, ctx.tenantId, ctx.outlet.id, b.name]);
    return { id };
  });
  route("post", "/floor/tables", { ...M, perm: "tables.manage" }, async (ctx, req) => {
    const b = z.object({ areaId: z.string().uuid(), name: z.string().min(1), seats: z.number().int().min(1).default(4) }).parse(req.body);
    const id = uuidv7();
    const dupe = (await ctx.db.query("SELECT 1 FROM cafe_tables WHERE outlet_id=$1 AND name=$2", [ctx.outlet.id, b.name])).rowCount;
    if (dupe) throw bad("A table with that name already exists");
    await ctx.db.query("INSERT INTO cafe_tables (id,tenant_id,outlet_id,area_id,name,seats) VALUES ($1,$2,$3,$4,$5,$6)", [id, ctx.tenantId, ctx.outlet.id, b.areaId, b.name, b.seats]);
    return { id };
  });
  route("delete", "/floor/tables/:id", { ...M, perm: "tables.manage" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const n = (await ctx.db.query("SELECT count(*)::int AS n FROM orders WHERE table_id=$1", [id])).rows[0].n;
    if (n) throw bad("This table has order history, so it cannot be deleted");
    await ctx.db.query("DELETE FROM cafe_tables WHERE id=$1", [id]);
  });

  // ---------------- orders ----------------
  route("post", "/orders", { ...M, perm: "order.create" }, async (ctx, req) => {
    const b = z.object({ id: z.string().uuid().optional(), kind: z.enum(["dine_in", "takeaway", "phone", "room_service"]), tableId: z.string().uuid().nullable().optional(),
      guests: z.number().int().min(1).default(1), contact: z.string().nullable().optional(), reservationId: z.string().uuid().nullable().optional() }).parse(req.body);
    if (b.kind === "dine_in") {
      if (!b.tableId) throw bad("Pick a table");
      const open = (await ctx.db.query("SELECT id FROM orders WHERE table_id=$1 AND status='open'", [b.tableId])).rows[0];
      if (open) return { id: open.id, existing: true };
    }
    if (b.kind === "room_service" && !b.reservationId) throw bad("Pick the room");
    const n = (await ctx.db.query("SELECT next_series_number($1,$2,$3,'order') AS n", [ctx.tenantId, ctx.outlet.id, ctx.outlet.business_date])).rows[0].n;
    const id = b.id ?? uuidv7();
    await ctx.db.query(`INSERT INTO orders (id,tenant_id,outlet_id,order_no,kind,table_id,reservation_id,guests,waiter_id,contact,business_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [id, ctx.tenantId, ctx.outlet.id, `A-${pad(n, 4)}`, b.kind, b.kind === "dine_in" ? b.tableId : null, b.reservationId ?? null, b.guests, ctx.userId, b.contact ?? null, ctx.outlet.business_date]);
    await audit(ctx, "order.opened", "order", id, null, { kind: b.kind });
    ctx.emit("orders"); ctx.emit("tables");
    return { id };
  });

  route("get", "/orders/open", { ...M, perm: ["bill.pay", "order.create"] }, async (ctx) => {
    const rows = (await ctx.db.query(`SELECT id FROM orders WHERE outlet_id=$1 AND status='open' ORDER BY opened_at`, [ctx.outlet.id])).rows;
    const out = [] as any[];
    for (const r of rows) {
      const o = await loadOrder(ctx, r.id);
      const tk = (await ctx.db.query("SELECT status FROM kitchen_tickets WHERE order_id=$1 ORDER BY created_at", [r.id])).rows.map((t: any) => t.status as string);
      const state = !o.lines.length ? "empty" : o.bill_requested ? "bill printed" : tk.includes("cooking") ? "cooking" : tk.length && tk.every((s) => s === "ready" || s === "served") ? "ready" : tk.includes("new") ? "sent" : "open";
      out.push({ id: o.id, label: o.label, kind: o.kind, area: o.area_name, state, total: o.calc?.grandTotal ?? 0, minutes: Math.round((Date.now() - new Date(o.opened_at).getTime()) / 60000), reservation_id: o.reservation_id });
    }
    return out;
  });

  route("get", "/orders/:id", { ...M, perm: ["bill.pay", "order.create"] }, async (ctx, req) => loadOrder(ctx, (req.params as { id: string }).id));

  const sendSchema = z.object({ note: z.string().optional(), lines: z.array(z.object({ menuItemId: z.string().uuid(), qty: z.number().int().min(1).max(99), optionIds: z.array(z.string().uuid()).default([]), note: z.string().optional() })).min(1) });
  async function sendLines(ctx: Ctx, id: string, b: z.infer<typeof sendSchema>) {
    const order = (await ctx.db.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!order) throw notFound("Order not found");
    if (order.status !== "open") throw bad("This order is already closed");
    const made: { station: string; name: string; qty: number; note?: string }[] = [];
    const created: { id: string; station: string }[] = [];
    for (const l of b.lines) {
      const item = (await ctx.db.query("SELECT * FROM menu_items WHERE id=$1 AND active", [l.menuItemId])).rows[0];
      if (!item) throw bad("That menu item no longer exists");
      if (!item.available) throw bad(`${item.name} is marked unavailable`);
      const opts = l.optionIds.length ? (await ctx.db.query("SELECT * FROM menu_options WHERE item_id=$1 AND id = ANY($2)", [item.id, l.optionIds])).rows : [];
      if (opts.length !== l.optionIds.length) throw bad("Unknown option");
      if (opts.filter((o: any) => o.kind === "variant").length > 1) throw bad("Pick one size");
      const name = opts.length ? `${item.name} (${opts.map((o: any) => o.name).join(", ")})` : item.name;
      const price = item.price + opts.reduce((a: number, o: any) => a + o.price_delta, 0);
      if (item.stock_item_id) {
        const s = (await ctx.db.query("SELECT name, qty FROM stock_items WHERE id=$1 FOR UPDATE", [item.stock_item_id])).rows[0];
        if (s.qty < l.qty) throw bad(`Only ${s.qty} ${s.name} left`);
        await stockMove(ctx, item.stock_item_id, -l.qty, "sold", order.order_no);
      }
      const lid = uuidv7();
      await ctx.db.query(`INSERT INTO order_lines (id,tenant_id,order_id,menu_item_id,name,qty,unit_price,price_includes_tax,vatable,service_chargeable,station,options,note,status)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'sent')`, [lid, ctx.tenantId, id, item.id, name, l.qty, price, item.price_includes_tax, item.vatable, item.service_chargeable, item.station, JSON.stringify(opts.map((o: any) => o.name)), l.note ?? null]);
      created.push({ id: lid, station: item.station });
      made.push({ station: item.station, name, qty: l.qty, note: l.note });
    }
    const tableName = order.table_id ? (await ctx.db.query("SELECT name FROM cafe_tables WHERE id=$1", [order.table_id])).rows[0].name : order.kind;
    for (const station of [...new Set(made.map((m) => m.station))].filter((s) => s !== "direct")) {
      const kot = (await ctx.db.query("SELECT next_series_number($1,$2,$3,'kot') AS n", [ctx.tenantId, ctx.outlet.id, ctx.outlet.business_date])).rows[0].n;
      const tid = uuidv7();
      const mine = made.filter((m) => m.station === station);
      const note = [b.note, ...mine.map((m) => m.note)].filter(Boolean).join("; ") || null;
      await ctx.db.query("INSERT INTO kitchen_tickets (id,tenant_id,outlet_id,order_id,station,kot_no,note,business_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [tid, ctx.tenantId, ctx.outlet.id, id, station, kot, note, ctx.outlet.business_date]);
      await ctx.db.query("UPDATE order_lines SET ticket_id=$1 WHERE id = ANY($2)", [tid, created.filter((c) => c.station === station).map((c) => c.id)]);
      const body = [`KOT ${pad(kot, 4)}  ${station.toUpperCase()}`, `${tableName}  ${order.order_no}`, "-".repeat(32), ...mine.map((m) => `${m.qty} x ${m.name}`), note ? `NOTE: ${note}` : ""].filter(Boolean).join("\n");
      await ctx.db.query("INSERT INTO print_jobs (id,tenant_id,outlet_id,kind,title,body) VALUES ($1,$2,$3,'kot',$4,$5)", [uuidv7(), ctx.tenantId, ctx.outlet.id, `KOT ${pad(kot, 4)}`, body]);
    }
    await audit(ctx, "order.sent_to_kitchen", "order", id, null, { items: made.length });
    ctx.emit("orders"); ctx.emit("kitchen"); ctx.emit("tables"); ctx.emit("stock");
    return { ok: true, sent: made.length, toPrepare: made.filter((m) => m.station !== "direct").length };
  }
  route("post", "/orders/:id/send", { ...M, perm: "order.create" }, async (ctx, req) => sendLines(ctx, (req.params as { id: string }).id, sendSchema.parse(req.body)));

  // accept a guest's order from the table QR: opens the table's order if there is none, then sends it
  route("post", "/calls/:id/accept", { ...M, perm: "order.create" }, async (ctx, req) => {
    const call = (await ctx.db.query("SELECT * FROM table_calls WHERE id=$1 AND outlet_id=$2 AND kind='order' AND answered_at IS NULL FOR UPDATE", [(req.params as { id: string }).id, ctx.outlet.id])).rows[0];
    if (!call) throw bad("Someone has already handled that order");
    let orderId = (await ctx.db.query("SELECT id FROM orders WHERE table_id=$1 AND status='open' ORDER BY opened_at LIMIT 1", [call.table_id])).rows[0]?.id;
    if (!orderId) {
      const n = (await ctx.db.query("SELECT next_series_number($1,$2,$3,'order') AS n", [ctx.tenantId, ctx.outlet.id, ctx.outlet.business_date])).rows[0].n;
      orderId = uuidv7();
      await ctx.db.query("INSERT INTO orders (id,tenant_id,outlet_id,order_no,kind,table_id,guests,waiter_id,business_date) VALUES ($1,$2,$3,$4,'dine_in',$5,1,$6,$7)", [orderId, ctx.tenantId, ctx.outlet.id, `A-${pad(n, 4)}`, call.table_id, ctx.userId, ctx.outlet.business_date]);
    }
    await sendLines(ctx, orderId, sendSchema.parse({ note: call.note ?? undefined, lines: call.items.map((i: any) => ({ menuItemId: i.menuItemId, qty: i.qty, optionIds: i.optionIds })) }));
    await ctx.db.query("UPDATE table_calls SET answered_at=now(), answered_by=$1 WHERE id=$2", [ctx.userId, call.id]);
    ctx.emit("calls");
    return { orderId };
  });

  route("post", "/orders/:id/lines/:lineId/cancel", { ...M, perm: ["order.void", "order.create"] }, async (ctx, req) => {
    const { id, lineId } = req.params as { id: string; lineId: string };
    const b = z.object({ reason: z.string().trim().min(2, "A reason is required"), managerPin: z.string().optional() }).parse(req.body);
    const l = (await ctx.db.query("SELECT l.*, o.status AS order_status FROM order_lines l JOIN orders o ON o.id=l.order_id WHERE l.id=$1 AND l.order_id=$2 FOR UPDATE OF l", [lineId, id])).rows[0];
    if (!l) throw notFound();
    if (l.status === "cancelled") throw bad("Already cancelled");
    if (l.order_status !== "open") throw bad("This order is closed. Issue a credit note instead.");
    const value = l.qty * l.unit_price;
    let by = { id: ctx.userId, name: ctx.userName };
    if (value > ctx.outlet.void_limit) by = await approver(ctx, b.managerPin);
    await ctx.db.query("UPDATE order_lines SET status='cancelled', cancel_reason=$1, cancelled_by=$2 WHERE id=$3", [b.reason, ctx.userId, lineId]);
    if (l.menu_item_id) {
      const si = (await ctx.db.query("SELECT stock_item_id FROM menu_items WHERE id=$1", [l.menu_item_id])).rows[0]?.stock_item_id;
      if (si) await stockMove(ctx, si, l.qty, "cancelled", id);
    }
    await audit(ctx, "order.line_cancelled", "order_line", lineId, { name: l.name, qty: l.qty, value }, { reason: b.reason, approvedBy: by.name });
    ctx.emit("orders"); ctx.emit("kitchen"); ctx.emit("stock");
  });

  route("post", "/orders/:id/bill-request", { ...M, perm: ["order.create", "bill.pay"] }, async (ctx, req) => {
    await ctx.db.query("UPDATE orders SET bill_requested=true WHERE id=$1 AND status='open'", [(req.params as { id: string }).id]);
    ctx.emit("tables"); ctx.emit("orders");
  });

  route("post", "/orders/:id/discount", { ...M, perm: "bill.discount" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ kind: z.enum(["amount", "percent"]), value: z.number().int().min(0) }).parse(req.body);
    if (b.kind === "percent" && b.value > 10000) throw bad("Discount over 100%");
    const before = (await ctx.db.query("SELECT discount_kind,discount_value FROM orders WHERE id=$1", [id])).rows[0];
    await ctx.db.query("UPDATE orders SET discount_kind=$1, discount_value=$2 WHERE id=$3 AND status='open'", [b.value ? b.kind : null, b.value, id]);
    const o = await loadOrder(ctx, id); // throws 400 if the discount exceeds the bill, rolling this back
    await audit(ctx, "order.discount", "order", id, before, { ...b, total: o.calc?.grandTotal });
    ctx.emit("orders");
  });

  route("post", "/orders/:id/move", { ...M, perm: ["order.create", "bill.pay"] }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const { tableId } = z.object({ tableId: z.string().uuid() }).parse(req.body);
    if ((await ctx.db.query("SELECT 1 FROM orders WHERE table_id=$1 AND status='open'", [tableId])).rowCount) throw bad("That table is busy. Merge the orders instead.");
    await ctx.db.query("UPDATE orders SET table_id=$1, kind='dine_in' WHERE id=$2 AND status='open'", [tableId, id]);
    await audit(ctx, "order.moved", "order", id, null, { tableId });
    ctx.emit("orders"); ctx.emit("tables"); ctx.emit("kitchen");
  });

  async function mergeInto(ctx: Ctx, fromId: string, intoId: string) {
    if (fromId === intoId) throw bad("Pick a different order");
    const a = (await ctx.db.query("SELECT * FROM orders WHERE id=$1 AND outlet_id=$2 FOR UPDATE", [fromId, ctx.outlet.id])).rows[0];
    const b = (await ctx.db.query("SELECT * FROM orders WHERE id=$1 AND outlet_id=$2 FOR UPDATE", [intoId, ctx.outlet.id])).rows[0];
    if (!a || !b || a.status !== "open" || b.status !== "open") throw bad("Both orders must be open");
    await ctx.db.query("UPDATE order_lines SET order_id=$1 WHERE order_id=$2", [intoId, fromId]);
    await ctx.db.query("UPDATE kitchen_tickets SET order_id=$1 WHERE order_id=$2", [intoId, fromId]);
    await ctx.db.query("UPDATE orders SET guests = guests + $1, bill_requested = false WHERE id=$2", [a.guests, intoId]);
    await ctx.db.query("UPDATE orders SET status='cancelled', closed_at=now(), note='Merged into ' || $1::text WHERE id=$2", [b.order_no, fromId]);
    await audit(ctx, "order.merged", "order", fromId, { from: a.order_no }, { into: b.order_no });
  }
  const floorChanged = (ctx: Ctx) => { ctx.emit("orders"); ctx.emit("tables"); ctx.emit("kitchen"); };

  route("post", "/orders/:id/merge", { ...M, perm: ["order.create", "bill.pay"] }, async (ctx, req) => {
    const { intoOrderId } = z.object({ intoOrderId: z.string().uuid() }).parse(req.body);
    await mergeInto(ctx, (req.params as { id: string }).id, intoOrderId);
    floorChanged(ctx);
  });

  // several tables at once, all or nothing: the whole request is one transaction
  route("post", "/orders/:id/absorb", { ...M, perm: ["order.create", "bill.pay"] }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const { orderIds } = z.object({ orderIds: z.array(z.string().uuid()).min(1).max(20) }).parse(req.body);
    for (const from of new Set(orderIds)) await mergeInto(ctx, from, id);
    floorChanged(ctx);
  });

  route("post", "/orders/:id/split", { ...M, perm: ["order.create", "bill.pay"] }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({
      items: z.array(z.object({ lineId: z.string().uuid(), qty: z.number().int().min(1) })).min(1).optional(),
      lineIds: z.array(z.string().uuid()).min(1).optional(),
      tableId: z.string().uuid().optional(),
    }).parse(req.body);
    const o = (await ctx.db.query("SELECT * FROM orders WHERE id=$1 AND outlet_id=$2 AND status='open' FOR UPDATE", [id, ctx.outlet.id])).rows[0];
    if (!o) throw notFound();
    const all = await activeLines(ctx, id);
    const items = b.items ?? (b.lineIds ?? []).map((lineId) => ({ lineId, qty: all.find((l: any) => l.id === lineId)?.qty ?? 0 }));
    if (!items.length) throw bad("Pick the items to move");
    if (new Set(items.map((i) => i.lineId)).size !== items.length) throw bad("Each item can be listed once");
    for (const i of items) {
      const l = all.find((x: any) => x.id === i.lineId);
      if (!l || i.qty < 1 || i.qty > l.qty) throw bad("Those items have changed. Please pick again.");
    }
    if (items.reduce((s, i) => s + i.qty, 0) >= all.reduce((s: number, l: any) => s + l.qty, 0)) throw bad("Leave at least one item on the original bill");
    const tableId = b.tableId ?? o.table_id;
    if (b.tableId && (await ctx.db.query("SELECT 1 FROM orders WHERE table_id=$1 AND status='open' AND id<>$2", [b.tableId, id])).rowCount) throw bad("That table is busy");
    if (b.tableId && !(await ctx.db.query("SELECT 1 FROM cafe_tables WHERE id=$1 AND outlet_id=$2", [b.tableId, ctx.outlet.id])).rowCount) throw notFound("Table not found");
    const n = (await ctx.db.query("SELECT next_series_number($1,$2,$3,'order') AS n", [ctx.tenantId, ctx.outlet.id, ctx.outlet.business_date])).rows[0].n;
    const nid = uuidv7();
    await ctx.db.query(`INSERT INTO orders (id,tenant_id,outlet_id,order_no,kind,table_id,guests,waiter_id,customer_id,note,business_date)
      SELECT $1,tenant_id,outlet_id,$2,$4,$5,1,waiter_id,customer_id,'Split from ' || order_no,business_date FROM orders WHERE id=$3`,
      [nid, `A-${pad(n, 4)}`, id, b.tableId ? "dine_in" : o.kind, tableId]);
    for (const i of items) {
      const l = all.find((x: any) => x.id === i.lineId)!;
      if (i.qty === l.qty) { await ctx.db.query("UPDATE order_lines SET order_id=$1 WHERE id=$2", [nid, l.id]); continue; }
      await ctx.db.query("UPDATE order_lines SET qty = qty - $1 WHERE id=$2", [i.qty, l.id]);
      await ctx.db.query(`INSERT INTO order_lines (id,tenant_id,order_id,menu_item_id,name,qty,unit_price,price_includes_tax,vatable,service_chargeable,station,options,note,status,ticket_id,created_at)
        SELECT $1,tenant_id,$2,menu_item_id,name,$3,unit_price,price_includes_tax,vatable,service_chargeable,station,options,note,status,ticket_id,created_at FROM order_lines WHERE id=$4`, [uuidv7(), nid, i.qty, l.id]);
    }
    // a ticket whose food all moved should show the new table in the kitchen
    await ctx.db.query(`UPDATE kitchen_tickets k SET order_id=$1 WHERE k.order_id=$2
      AND NOT EXISTS (SELECT 1 FROM order_lines l WHERE l.ticket_id=k.id AND l.order_id=$2)`, [nid, id]);
    await loadOrder(ctx, id); // rejects (and rolls back) if a flat discount is now bigger than the bill
    await audit(ctx, "order.split", "order", id, null, { newOrder: nid, items: items.length });
    floorChanged(ctx);
    return { id: nid };
  });

  route("post", "/orders/:id/pay", { ...M, perm: "bill.pay" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({
      payments: z.array(z.object({ method: z.enum(["cash", "card", "fonepay", "esewa_khalti", "credit"]), amount: z.number().int().positive(), reference: z.string().optional() })).min(1),
      buyerName: z.string().optional(), buyerPan: z.string().optional(), customerId: z.string().uuid().nullable().optional(),
    }).parse(req.body);
    const order = (await ctx.db.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!order) throw notFound();
    if (order.status !== "open") throw bad("This order is already billed");
    const o = await loadOrder(ctx, id);
    const inv = await issueInvoice(ctx, {
      source: "order", sourceId: id, lines: o.lines.map(toBill), discount: order.discount_kind ? { kind: order.discount_kind, value: order.discount_value } : null,
      buyerName: b.buyerName || o.customer_name || null, buyerPan: b.buyerPan || null, customerId: b.customerId ?? order.customer_id,
      payments: b.payments, tableLabel: o.label,
    });
    await ctx.db.query("UPDATE orders SET status='billed', closed_at=now() WHERE id=$1", [id]);
    await ctx.db.query("UPDATE kitchen_tickets SET status='served', served_at=coalesce(served_at, now()) WHERE order_id=$1 AND status='ready'", [id]);
    ctx.emit("orders"); ctx.emit("tables"); ctx.emit("kitchen");
    return { invoiceId: inv.id, billNumber: inv.billNumber, total: inv.calc.grandTotal };
  });

  // ---------------- kitchen ----------------
  route("get", "/kitchen", { ...M, perm: "kitchen.view" }, async (ctx, req) => {
    const station = (req.query as { station?: string }).station === "bar" ? "bar" : "kitchen";
    const tickets = (await ctx.db.query(`SELECT k.*, o.order_no, o.kind, o.reservation_id, t.name AS table_name, a.name AS area_name, a.color AS area_color, u.name AS waiter_name,
        (extract(epoch FROM (now() - k.created_at)) / 60)::int AS age_min
      FROM kitchen_tickets k JOIN orders o ON o.id=k.order_id LEFT JOIN cafe_tables t ON t.id=o.table_id LEFT JOIN areas a ON a.id=t.area_id LEFT JOIN users u ON u.id=o.waiter_id
      WHERE k.outlet_id=$1 AND k.station=$2 AND k.status <> 'served' ORDER BY k.created_at`, [ctx.outlet.id, station])).rows;
    const out = [] as any[];
    for (const k of tickets) {
      const lines = (await ctx.db.query("SELECT name, qty FROM order_lines WHERE ticket_id=$1 AND status='sent' ORDER BY created_at", [k.id])).rows;
      if (!lines.length) continue;
      let room: string | null = null;
      if (k.kind === "room_service" && k.reservation_id) room = (await ctx.db.query("SELECT r.number FROM reservations v JOIN rooms r ON r.id=v.room_id WHERE v.id=$1", [k.reservation_id])).rows[0]?.number ?? null;
      out.push({ id: k.id, status: k.status, kot_no: k.kot_no, note: k.note, age_min: k.age_min, late: k.status !== "ready" && k.age_min >= ctx.outlet.late_after_min, color: k.area_color,
        table: k.table_name ?? (k.kind === "takeaway" ? "Takeaway" : k.kind === "phone" ? "Phone order" : room ? `Room ${room}` : "Room service"),
        meta: [k.area_name ?? (k.kind === "phone" ? "Phone order" : k.kind === "takeaway" ? "Counter" : "Room service"), k.waiter_name, `KOT ${pad(k.kot_no, 4)}`].filter(Boolean).join(" · "),
        lines: lines.map((l: any) => `${l.qty} × ${l.name}`) });
    }
    return { station, open: out.length, tickets: out };
  });
  route("post", "/kitchen/tickets/:id/advance", { ...M, perm: "kitchen.view" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const k = (await ctx.db.query("SELECT status FROM kitchen_tickets WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!k) throw notFound();
    const next = ({ new: "cooking", cooking: "ready", ready: "served" } as Record<string, string>)[k.status];
    if (!next) throw bad("Already served");
    await ctx.db.query(`UPDATE kitchen_tickets SET status=$1::text, started_at = CASE WHEN $1::text='cooking' THEN now() ELSE started_at END,
      ready_at = CASE WHEN $1::text='ready' THEN now() ELSE ready_at END, served_at = CASE WHEN $1::text='served' THEN now() ELSE served_at END WHERE id=$2`, [next, id]);
    ctx.emit("kitchen"); ctx.emit("orders");
    return { status: next };
  });

  // Everything still in progress, for the pop-ups. The client remembers what it has already announced.
  route("get", "/alerts", { ...M, perm: ["kitchen.view", "order.create", "bill.pay"] }, async (ctx) => {
    const rows = (await ctx.db.query(`SELECT k.id, k.status, k.station, k.order_id, o.waiter_id, o.kind, o.order_no, t.name AS table_name,
        (extract(epoch FROM (now() - k.created_at)) / 60)::int AS age_min,
        (extract(epoch FROM (now() - k.ready_at)) / 60)::int AS ready_min,
        (SELECT string_agg(l.qty || ' × ' || l.name, ', ' ORDER BY l.created_at) FROM order_lines l WHERE l.ticket_id=k.id AND l.status='sent') AS items
      FROM kitchen_tickets k JOIN orders o ON o.id=k.order_id LEFT JOIN cafe_tables t ON t.id=o.table_id
      WHERE k.outlet_id=$1 AND k.status <> 'served' AND k.business_date=$2 ORDER BY k.created_at`, [ctx.outlet.id, ctx.outlet.business_date])).rows;
    const calls = (await ctx.db.query(`SELECT c.id, c.kind, c.items, c.note, t.name AS table_name, o.id AS order_id, o.waiter_id,
        (extract(epoch FROM (now() - c.created_at)) / 60)::int AS age_min
      FROM table_calls c JOIN cafe_tables t ON t.id=c.table_id
      LEFT JOIN LATERAL (SELECT id, waiter_id FROM orders WHERE table_id=c.table_id AND status='open' ORDER BY opened_at LIMIT 1) o ON true
      WHERE c.outlet_id=$1 AND c.answered_at IS NULL AND c.created_at > now() - interval '30 minutes' ORDER BY c.created_at`, [ctx.outlet.id])).rows;
    const ringing = calls.map((r: any) => ({
      id: r.id, status: "call", station: "", orderId: r.order_id, mine: r.waiter_id === ctx.userId, unassigned: !r.waiter_id, table: r.table_name,
      order: r.kind === "order",
      items: r.kind === "order" ? r.items.map((i: any) => `${i.qty} × ${i.name}`).join(", ") + (r.note ? ` · ${r.note}` : "") : ({ waiter: "Asking for a waiter", bill: "Asking for the bill", water: "Asking for water" } as Record<string, string>)[r.kind],
      ageMin: r.age_min, level: r.age_min >= 5 ? 2 : r.age_min >= 2 ? 1 : 0,
    }));
    return ringing.concat(rows.filter((r: any) => r.items).map((r: any) => ({
      id: r.id, status: r.status, station: r.station, orderId: r.order_id, mine: r.waiter_id === ctx.userId,
      table: r.table_name ?? `${r.kind === "takeaway" ? "Takeaway" : r.kind === "phone" ? "Phone" : "Room"} ${r.order_no}`,
      unassigned: false, items: r.items, ageMin: r.age_min, level: delayLevel(r.status, r.age_min, r.ready_min, ctx.outlet.late_after_min),
    })) as any);
  });

  // ---------------- stock ----------------
  route("get", "/stock", { ...M, perm: ["stock.edit", "reports.view"] }, async (ctx) =>
    (await ctx.db.query("SELECT *, qty <= low_threshold AS low FROM stock_items WHERE outlet_id=$1 ORDER BY (qty <= low_threshold) DESC, name", [ctx.outlet.id])).rows);
  route("post", "/stock", { ...M, perm: "stock.edit" }, async (ctx, req) => {
    const b = z.object({ name: z.string().min(1), unit: z.string().default("pcs"), qty: z.number().int().min(0).default(0), lowThreshold: z.number().int().min(0).default(10), cost: z.number().int().min(0).default(0) }).parse(req.body);
    const id = uuidv7();
    await ctx.db.query("INSERT INTO stock_items (id,tenant_id,outlet_id,name,unit,qty,low_threshold,cost) VALUES ($1,$2,$3,$4,$5,0,$6,$7)", [id, ctx.tenantId, ctx.outlet.id, b.name, b.unit, b.lowThreshold, b.cost]);
    if (b.qty) await stockMove(ctx, id, b.qty, "opening stock");
    await audit(ctx, "stock.created", "stock_item", id, null, b);
    return { id };
  });
  route("post", "/stock/:id/adjust", { ...M, perm: "stock.edit" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ delta: z.number().int().refine((n) => n !== 0, "Enter a quantity"), reason: z.enum(["purchase", "wastage", "count correction", "return"]) }).parse(req.body);
    const s = (await ctx.db.query("SELECT qty FROM stock_items WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!s) throw notFound();
    if (s.qty + b.delta < 0) throw bad("Stock cannot go below zero");
    await stockMove(ctx, id, b.delta, b.reason);
    await audit(ctx, "stock.adjusted", "stock_item", id, { qty: s.qty }, { qty: s.qty + b.delta, reason: b.reason });
    ctx.emit("stock");
  });
  route("put", "/stock/:id", { ...M, perm: "stock.edit" }, async (ctx, req) => {
    const b = z.object({ name: z.string().min(1), lowThreshold: z.number().int().min(0) }).parse(req.body);
    await ctx.db.query("UPDATE stock_items SET name=$1, low_threshold=$2 WHERE id=$3", [b.name, b.lowThreshold, (req.params as { id: string }).id]);
  });
}
