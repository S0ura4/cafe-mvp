import { groupLines } from "@app/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@app/shared";
import { withTenant } from "../db.js";
import { audit, bad, HttpError, makeRouter, notFound, type Env } from "../framework.js";
import { isPushEndpoint, ringStaff, vapid } from "../lib/push.js";
import { loadOrder } from "./cafe.js";

export function bellRoutes(app: FastifyInstance, env: Env) {
  const route = makeRouter(app, env);
  const M = { module: "cafe" as const };
  const ring = (tenantId: string, id: string, everyone: boolean) => void ringStaff(env.pool, tenantId, id, everyone).catch((e) => app.log.error(e));

  const tableOf = async (slug: string) => {
    const t = (await env.pool.query("SELECT * FROM resolve_table($1)", [slug])).rows[0];
    if (!t) throw new HttpError(404, "This table code is no longer active");
    return t as { tenant_id: string; outlet_id: string; table_id: string };
  };

  // ---------------- guests: no login ----------------
  app.get("/public/table/:slug", async (req) => {
    const t = await tableOf((req.params as { slug: string }).slug);
    return withTenant(env.pool, t.tenant_id, async (db) => {
      const info = (await db.query("SELECT t.name AS table_name, o.* FROM cafe_tables t JOIN outlets o ON o.id=t.outlet_id WHERE t.id=$1", [t.table_id])).rows[0];
      const call = (await db.query("SELECT kind, answered_at IS NOT NULL AS answered FROM table_calls WHERE table_id=$1 AND kind<>'order' AND (answered_at IS NULL AND created_at > now() - interval '30 minutes' OR answered_at > now() - interval '1 minute') ORDER BY created_at DESC LIMIT 1", [t.table_id])).rows[0] ?? null;
      const asked = (await db.query("SELECT answered_at IS NOT NULL AS answered, declined, items FROM table_calls WHERE table_id=$1 AND kind='order' AND (answered_at IS NULL AND created_at > now() - interval '30 minutes' OR answered_at > now() - interval '3 minutes') ORDER BY created_at DESC LIMIT 1", [t.table_id])).rows[0];
      const order = asked ? { status: !asked.answered ? "waiting" : asked.declined ? "declined" : "accepted", items: asked.items.map((i: any) => `${i.qty} × ${i.name}`) } : null;
      // the running bill, worked out by the same code the cashier uses
      const ctx = { db, tenantId: t.tenant_id, outlet: info } as any;
      const open = (await db.query("SELECT id FROM orders WHERE table_id=$1 AND status='open' ORDER BY opened_at", [t.table_id])).rows;
      const bills = [];
      for (const o of open) {
        const full = await loadOrder(ctx, o.id);
        if (full.calc) bills.push({ lines: groupLines<any>(full.lines, (l) => `${l.name}|${l.unit_price}`).map((l) => ({ name: l.name, qty: l.qty, amount: l.qty * l.unit_price })), discount: full.calc.discountTotal, service: full.calc.serviceCharge, vat: full.calc.vat, total: full.calc.grandTotal });
      }
      return { table: info.table_name, menu: info.menu_slug, phone: info.guest_phone, review: info.review_url, call, order, bills };
    });
  });

  // the only thing a stranger can write: a choice of three words, at most one ringing per table
  app.post("/public/table/:slug/call", async (req) => {
    const t = await tableOf((req.params as { slug: string }).slug);
    const { kind } = z.object({ kind: z.enum(["waiter", "bill", "water"]) }).parse(req.body);
    const made = await withTenant(env.pool, t.tenant_id, async (db) => {
      await db.query("UPDATE table_calls SET answered_at=now() WHERE table_id=$1 AND answered_at IS NULL AND created_at < now() - interval '30 minutes'", [t.table_id]);
      if (kind === "bill") await db.query("UPDATE orders SET bill_requested=true WHERE table_id=$1 AND status='open'", [t.table_id]);
      const open = (await db.query("SELECT kind FROM table_calls WHERE table_id=$1 AND answered_at IS NULL AND kind<>'order'", [t.table_id])).rows[0];
      if (open) {
        // one bell per table, but a request for the bill must never be swallowed by an earlier call
        if (kind === "bill" && open.kind !== "bill") { await db.query("UPDATE table_calls SET kind='bill' WHERE table_id=$1 AND answered_at IS NULL AND kind<>'order'", [t.table_id]); return "changed"; }
        return null;
      }
      if ((await db.query("SELECT 1 FROM table_calls WHERE table_id=$1 AND kind=$2 AND created_at > now() - interval '20 seconds'", [t.table_id, kind])).rowCount) throw new HttpError(429, "Staff were just called. Please give them a moment.");
      const id = uuidv7();
      const r = await db.query("INSERT INTO table_calls (id,tenant_id,outlet_id,table_id,kind) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING", [id, t.tenant_id, t.outlet_id, t.table_id, kind]);
      return r.rowCount ? id : null;
    });
    if (made === "changed") env.rt.emit(t.tenant_id, t.outlet_id, "calls");
    else if (made) {
      env.rt.emit(t.tenant_id, t.outlet_id, "calls");
      ring(t.tenant_id, made, false);
      setTimeout(() => ring(t.tenant_id, made, true), 120_000).unref();
    }
    return { ok: true };
  });

  // a guest's order only ASKS: nothing reaches the kitchen or the stock until staff accept it
  app.post("/public/table/:slug/order", async (req) => {
    const t = await tableOf((req.params as { slug: string }).slug);
    const body = z.object({ note: z.string().max(140).optional(), lines: z.array(z.object({ menuItemId: z.string().uuid(), qty: z.number().int().min(1).max(10), optionIds: z.array(z.string().uuid()).max(8).default([]) })).min(1).max(20) }).parse(req.body);
    const id = uuidv7();
    await withTenant(env.pool, t.tenant_id, async (db) => {
      await db.query("UPDATE table_calls SET answered_at=now(), declined=true WHERE table_id=$1 AND answered_at IS NULL AND created_at < now() - interval '30 minutes'", [t.table_id]);
      if ((await db.query("SELECT 1 FROM table_calls WHERE table_id=$1 AND kind='order' AND (answered_at IS NULL OR created_at > now() - interval '20 seconds')", [t.table_id])).rowCount) throw new HttpError(429, "Your last order is still with the staff. Please wait a moment.");
      const items = [];
      for (const l of body.lines) {
        const item = (await db.query("SELECT m.id, m.name, m.available FROM menu_items m JOIN menu_categories c ON c.id=m.category_id AND c.guest_visible WHERE m.id=$1 AND m.outlet_id=$2 AND m.active", [l.menuItemId, t.outlet_id])).rows[0];
        if (!item) throw bad("That item is not on the menu any more");
        if (!item.available) throw bad(`${item.name} is sold out`);
        const opts = (await db.query("SELECT name, kind FROM menu_options WHERE item_id=$1 AND id = ANY($2)", [item.id, l.optionIds])).rows;
        if (opts.length !== l.optionIds.length || opts.filter((o: any) => o.kind === "variant").length > 1) throw bad("Please pick the size and extras again");
        items.push({ ...l, name: opts.length ? `${item.name} (${opts.map((o: any) => o.name).join(", ")})` : item.name });
      }
      await db.query("INSERT INTO table_calls (id,tenant_id,outlet_id,table_id,kind,items,note) VALUES ($1,$2,$3,$4,'order',$5,$6)", [id, t.tenant_id, t.outlet_id, t.table_id, JSON.stringify(items), body.note || null]);
    });
    env.rt.emit(t.tenant_id, t.outlet_id, "calls");
    ring(t.tenant_id, id, false);
    setTimeout(() => ring(t.tenant_id, id, true), 120_000).unref();
    return { ok: true };
  });

  app.post("/public/table/:slug/feedback", async (req) => {
    const t = await tableOf((req.params as { slug: string }).slug);
    const f = z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(500).optional() }).parse(req.body);
    await withTenant(env.pool, t.tenant_id, async (db) => {
      const info = (await db.query("SELECT name FROM cafe_tables WHERE id=$1", [t.table_id])).rows[0];
      // only someone who has just eaten here: keeps a photographed code from filling the remarks from elsewhere
      if (!(await db.query("SELECT 1 FROM orders WHERE table_id=$1 AND (status='open' OR closed_at > now() - interval '2 hours')", [t.table_id])).rowCount) throw bad("Remarks can be left during your visit");
      if ((await db.query("SELECT 1 FROM guest_feedback WHERE outlet_id=$1 AND table_name=$2 AND created_at > now() - interval '5 minutes'", [t.outlet_id, info.name])).rowCount) throw new HttpError(429, "Thank you, we already have your remarks");
      await db.query("INSERT INTO guest_feedback (id,tenant_id,outlet_id,table_name,rating,comment) VALUES ($1,$2,$3,$4,$5,$6)", [uuidv7(), t.tenant_id, t.outlet_id, info.name, f.rating, f.comment || null]);
    });
    env.rt.emit(t.tenant_id, t.outlet_id, "feedback");
    return { ok: true };
  });

  // ---------------- staff ----------------
  route("get", "/feedback", { perm: "reports.view" }, async (ctx) => ({
    summary: (await ctx.db.query("SELECT count(*)::int AS count, round(avg(rating), 1) AS average FROM guest_feedback WHERE outlet_id=$1", [ctx.outlet.id])).rows[0],
    rows: (await ctx.db.query("SELECT id, table_name, rating, comment, created_at FROM guest_feedback WHERE outlet_id=$1 ORDER BY created_at DESC LIMIT 200", [ctx.outlet.id])).rows,
  }));

  route("post", "/calls/:id/answer", { ...M, perm: ["order.create", "bill.pay"] }, async (ctx, req) => {
    await ctx.db.query("UPDATE table_calls SET answered_at=now(), answered_by=$1 WHERE id=$2 AND outlet_id=$3 AND answered_at IS NULL AND kind<>'order'", [ctx.userId, (req.params as { id: string }).id, ctx.outlet.id]);
    ctx.emit("calls");
  });

  route("post", "/calls/:id/decline", { ...M, perm: "order.create" }, async (ctx, req) => {
    await ctx.db.query("UPDATE table_calls SET answered_at=now(), answered_by=$1, declined=true WHERE id=$2 AND outlet_id=$3 AND answered_at IS NULL AND kind='order'", [ctx.userId, (req.params as { id: string }).id, ctx.outlet.id]);
    ctx.emit("calls");
  });

  route("get", "/floor/qr", { ...M, perm: ["tables.manage", "menu.edit", "settings.manage"] }, async (ctx) =>
    (await ctx.db.query("SELECT t.id, t.name, t.qr_slug, a.name AS area FROM cafe_tables t JOIN areas a ON a.id=t.area_id WHERE t.outlet_id=$1 ORDER BY a.sort, a.name, length(t.name), t.name", [ctx.outlet.id])).rows);

  // if a code is photographed and misused, replace it (and reprint that one card)
  route("post", "/floor/tables/:id/qr-reset", { ...M, perm: ["tables.manage", "settings.manage"] }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const r = await ctx.db.query("UPDATE cafe_tables SET qr_slug=substr(replace(gen_random_uuid()::text,'-',''),1,12) WHERE id=$1 AND outlet_id=$2", [id, ctx.outlet.id]);
    if (!r.rowCount) throw notFound("Table not found");
    await audit(ctx, "table.qr_reset", "cafe_table", id, null, null);
  });

  // ---------------- push ----------------
  route("get", "/push/key", {}, async () => ({ key: (await vapid(env.pool)).publicKey }));
  route("post", "/push/subscribe", {}, async (ctx, req) => {
    const b = z.object({ endpoint: z.string().max(1000), keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(10).max(100) }) }).parse(req.body);
    if (!isPushEndpoint(b.endpoint)) throw bad("This browser's notification service is not supported");
    await ctx.db.query("SELECT forget_push($1)", [b.endpoint]);
    await ctx.db.query("INSERT INTO push_subscriptions (endpoint,tenant_id,user_id,p256dh,auth) VALUES ($1,$2,$3,$4,$5)", [b.endpoint, ctx.tenantId, ctx.userId, b.keys.p256dh, b.keys.auth]);
  });
  route("post", "/push/unsubscribe", {}, async (ctx, req) => {
    const { endpoint } = z.object({ endpoint: z.string().max(1000) }).parse(req.body);
    await ctx.db.query("DELETE FROM push_subscriptions WHERE endpoint=$1", [endpoint]);
  });
}
