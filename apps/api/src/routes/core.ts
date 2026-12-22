import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ROLE_PERMS, ROLES, uuidv7 } from "@app/shared";
import { checkPin, hashPin, signToken, verifyToken } from "../auth.js";
import { withTenant } from "../db.js";
import { audit, bad, HttpError, makeRouter, notFound, type Env } from "../framework.js";
import { addDays } from "../lib/invoice.js";

export const PLANS = [
  { id: "cafe_starter", name: "Cafe Starter", monthly: 150000, blurb: "One small cafe, up to 3 staff logins" },
  { id: "cafe_pro", name: "Cafe Pro", monthly: 350000, blurb: "Busy restaurant, unlimited staff, stock, reports" },
  { id: "hotel", name: "Hotel", monthly: 500000, blurb: "Up to 30 rooms + restaurant with room charge" },
  { id: "hotel_plus", name: "Hotel Plus", monthly: 900000, blurb: "31 to 80 rooms, agent accounts" },
];

const fails = new Map<string, { n: number; until: number }>();

export function coreRoutes(app: FastifyInstance, env: Env) {
  const route = makeRouter(app, env);

  // ---------- public: business lookup, login, sign-up ----------
  app.get("/auth/business/:code", async (req) => {
    const code = (req.params as { code: string }).code;
    const tid = (await env.pool.query("SELECT resolve_tenant($1) AS id", [code])).rows[0].id as string | null;
    if (!tid) throw new HttpError(404, "No business with that code");
    return withTenant(env.pool, tid, async (db) => ({
      name: (await db.query("SELECT name FROM tenants")).rows[0].name,
      logo: (await db.query("SELECT logo FROM outlets WHERE logo IS NOT NULL ORDER BY name LIMIT 1")).rows[0]?.logo ?? null,
      staff: (await db.query("SELECT id, name, role FROM users WHERE active AND role <> 'root' ORDER BY array_position(ARRAY['owner','manager','cashier','waiter','kitchen','receptionist','housekeeping'], role), name")).rows,
    }));
  });

  app.post("/auth/login", async (req) => {
    const b = z.object({ code: z.string(), userId: z.string().uuid(), pin: z.string().min(4).max(8) }).parse(req.body);
    const key = b.userId;
    const f = fails.get(key);
    if (f && f.n >= 5 && f.until > Date.now()) throw new HttpError(429, "Too many wrong PINs. Wait a minute.");
    const tid = (await env.pool.query("SELECT resolve_tenant($1) AS id", [b.code])).rows[0].id as string | null;
    if (!tid) throw new HttpError(404, "No business with that code");
    return withTenant(env.pool, tid, async (db) => {
      const u = (await db.query("SELECT * FROM users WHERE id=$1 AND active", [b.userId])).rows[0];
      if (!u || u.role === "root" || !checkPin(b.pin, u.pin_hash)) {
        const n = (fails.get(key)?.n ?? 0) + 1;
        fails.set(key, { n, until: Date.now() + 60_000 });
        throw new HttpError(401, "Wrong PIN");
      }
      fails.delete(key);
      const token = signToken({ uid: u.id, tid, role: u.role, oid: u.outlet_id });
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [tid]);
      await db.query("INSERT INTO audit_log (tenant_id,user_id,action,entity,entity_id) VALUES ($1,$2,'login','user',$3)", [tid, u.id, u.id]);
      return { token };
    });
  });

  // ---------- platform root: one login that can enter every business ----------
  app.post("/auth/root-login", async (req) => {
    const b = z.object({ username: z.string(), pin: z.string().min(4).max(8) }).parse(req.body);
    const f = fails.get("root");
    if (f && f.n >= 5 && f.until > Date.now()) throw new HttpError(429, "Too many wrong attempts. Wait a minute.");
    const r = (await env.pool.query("SELECT username, pin_hash FROM platform_root WHERE id=1")).rows[0];
    if (!r || b.username.trim().toLowerCase() !== r.username || !checkPin(b.pin, r.pin_hash)) {
      fails.set("root", { n: (fails.get("root")?.n ?? 0) + 1, until: Date.now() + 60_000 });
      throw new HttpError(401, "Wrong username or PIN");
    }
    fails.delete("root");
    const businesses = (await env.pool.query("SELECT code, name FROM list_businesses()")).rows;
    return { proof: signToken({ uid: "root", tid: "root", role: "root", oid: null }, 60 * 60), businesses };
  });
  app.post("/auth/root-enter", async (req) => {
    const b = z.object({ proof: z.string(), code: z.string() }).parse(req.body);
    const p = verifyToken(b.proof);
    if (!p || p.uid !== "root") throw new HttpError(401, "Root session expired. Log in again.");
    const tid = (await env.pool.query("SELECT resolve_tenant($1) AS id", [b.code])).rows[0].id as string | null;
    if (!tid) throw new HttpError(404, "No business with that code");
    const hash = (await env.pool.query("SELECT pin_hash FROM platform_root WHERE id=1")).rows[0].pin_hash as string;
    return withTenant(env.pool, tid, async (db) => {
      let u = (await db.query("SELECT id FROM users WHERE role='root'")).rows[0];
      if (!u) u = (await db.query("INSERT INTO users (id,tenant_id,name,role,pin_hash) VALUES ($1,$2,'root','root',$3) RETURNING id", [uuidv7(), tid, hash])).rows[0];
      await db.query("INSERT INTO audit_log (tenant_id,user_id,action,entity,entity_id) VALUES ($1,$2,'root.entered','user',$3)", [tid, u.id, u.id]);
      return { token: signToken({ uid: u.id, tid, role: "root", oid: null }), code: b.code.toLowerCase() };
    });
  });
  route("put", "/root/pin", {}, async (ctx, req) => {
    if (ctx.role !== "root") throw new HttpError(403, "Only root can change this");
    const b = z.object({ pin: z.string().regex(/^\d{4,8}$/, "PIN must be 4 to 8 digits") }).parse(req.body);
    await ctx.db.query("UPDATE platform_root SET pin_hash=$1, updated_at=now() WHERE id=1", [hashPin(b.pin)]);
    await audit(ctx, "root.pin_changed", "user", ctx.userId, null, null);
  });

  app.post("/auth/signup", async (req) => {
    const b = z.object({
      businessName: z.string().min(2), pan: z.string().regex(/^\d{9}$/, "PAN must be 9 digits").optional().or(z.literal("")),
      vatRegistered: z.boolean(), outletName: z.string().min(2), cafe: z.boolean(), hotel: z.boolean(),
      ownerName: z.string().min(2), pin: z.string().regex(/^\d{4,6}$/, "PIN must be 4 to 6 digits"),
    }).parse(req.body);
    if (!b.cafe && !b.hotel) throw bad("Turn on at least one module");
    const base = b.businessName.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 14) || "biz";
    let code = base;
    for (let i = 2; (await env.pool.query("SELECT resolve_tenant($1) AS id", [code])).rows[0].id; i++) code = base + i;
    const tid = uuidv7(), oid = uuidv7(), uid = uuidv7();
    await withTenant(env.pool, tid, async (db) => {
      const today = new Date().toISOString().slice(0, 10);
      await db.query("INSERT INTO tenants (id,name,pan,vat_registered,code,plan,trial_ends_at) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [tid, b.businessName, b.pan || null, b.vatRegistered, code, b.hotel ? "hotel" : "cafe_starter", addDays(today, 30)]);
      await db.query("INSERT INTO outlets (id,tenant_id,name,code,cafe_enabled,hotel_enabled,business_date,vat_bp) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [oid, tid, b.outletName, b.outletName.replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase() + "1", b.cafe, b.hotel, today, b.vatRegistered ? 1300 : 0]);
      await db.query("INSERT INTO users (id,tenant_id,name,role,pin_hash) VALUES ($1,$2,$3,'owner',$4)", [uid, tid, b.ownerName, hashPin(b.pin)]);
      await db.query("INSERT INTO audit_log (tenant_id,user_id,action,entity,entity_id) VALUES ($1,$2,'tenant.created','tenant',$3)", [tid, uid, tid]);
    });
    return { code, token: signToken({ uid, tid, role: "owner", oid: null }) };
  });

  // ---------- me ----------
  route("get", "/me", {}, async (ctx) => {
    const tenant = (await ctx.db.query("SELECT id,name,pan,vat_registered,address,plan,trial_ends_at,paid_until,code FROM tenants")).rows[0];
    const outlets = (await ctx.db.query("SELECT id,name,code,cafe_enabled,hotel_enabled,business_date,service_charge_bp,vat_bp,void_limit,exchange_rate,address,accent,late_after_min,logo,menu_slug,guest_phone,review_url FROM outlets ORDER BY name")).rows;
    const me = (await ctx.db.query("SELECT id,name,role,outlet_id FROM users WHERE id=$1", [ctx.userId])).rows[0];
    const until = [tenant.trial_ends_at, tenant.paid_until].filter(Boolean).sort().pop() ?? null;
    const visible = me.outlet_id ? outlets.filter((o: { id: string }) => o.id === me.outlet_id) : outlets;
    return { user: me, perms: ROLE_PERMS[me.role as keyof typeof ROLE_PERMS], tenant, outlets: visible,
      outletId: ctx.outlet.id, subscription: { until, locked: !!until && until < ctx.outlet.business_date } };
  });

  // ---------- settings ----------
  route("put", "/settings/tenant", { perm: "settings.manage" }, async (ctx, req) => {
    const b = z.object({ name: z.string().min(2), pan: z.string().regex(/^\d{9}$/).nullable().or(z.literal("")), vatRegistered: z.boolean(), address: z.string().nullable().optional() }).parse(req.body);
    const before = (await ctx.db.query("SELECT name,pan,vat_registered,address FROM tenants")).rows[0];
    await ctx.db.query("UPDATE tenants SET name=$1, pan=$2, vat_registered=$3, address=$4", [b.name, b.pan || null, b.vatRegistered, b.address ?? null]);
    await audit(ctx, "settings.tenant", "tenant", ctx.tenantId, before, b);
  });
  route("put", "/settings/outlet", { perm: "settings.manage" }, async (ctx, req) => {
    const b = z.object({ name: z.string().min(2), address: z.string().nullable().optional(), serviceChargeBp: z.number().int().min(0).max(1500), vatBp: z.number().int().min(0).max(2000),
      cafe: z.boolean(), hotel: z.boolean(), voidLimit: z.number().int().min(0), exchangeRate: z.number().positive(),
      accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(), lateAfterMin: z.number().int().min(1).max(180).optional(),
      guestPhone: z.string().regex(/^(\+?[0-9 -]{6,20})?$/, "Enter a phone number, digits only").nullable().optional(),
      // shown to guests as a button, so only a real Google address is accepted
      reviewUrl: z.string().max(500).regex(/^(https:\/\/([a-z0-9-]+\.)*(google\.[a-z.]{2,6}|g\.page|goo\.gl)\/\S*)?$/i, "Paste the https review link from your Google Business profile").nullable().optional() }).parse(req.body);
    if (!b.cafe && !b.hotel) throw bad("Keep at least one module on");
    const before = (await ctx.db.query("SELECT * FROM outlets WHERE id=$1", [ctx.outlet.id])).rows[0];
    delete before.logo;
    await ctx.db.query("UPDATE outlets SET name=$1,address=$2,service_charge_bp=$3,vat_bp=$4,cafe_enabled=$5,hotel_enabled=$6,void_limit=$7,exchange_rate=$8 WHERE id=$9",
      [b.name, b.address ?? null, b.serviceChargeBp, b.vatBp, b.cafe, b.hotel, b.voidLimit, b.exchangeRate, ctx.outlet.id]);
    if (b.accent !== undefined) await ctx.db.query("UPDATE outlets SET accent=$1 WHERE id=$2", [b.accent, ctx.outlet.id]);
    if (b.lateAfterMin !== undefined) await ctx.db.query("UPDATE outlets SET late_after_min=$1 WHERE id=$2", [b.lateAfterMin, ctx.outlet.id]);
    if (b.guestPhone !== undefined) await ctx.db.query("UPDATE outlets SET guest_phone=$1 WHERE id=$2", [b.guestPhone || null, ctx.outlet.id]);
    if (b.reviewUrl !== undefined) await ctx.db.query("UPDATE outlets SET review_url=$1 WHERE id=$2", [b.reviewUrl || null, ctx.outlet.id]);
    await audit(ctx, "settings.outlet", "outlet", ctx.outlet.id, before, b);
  });
  // Raster images only: an SVG logo could carry script.
  route("put", "/settings/logo", { perm: "settings.manage" }, async (ctx, req) => {
    const b = z.object({ image: z.string().max(400000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "Use a PNG, JPG or WebP image").nullable() }).parse(req.body);
    await ctx.db.query("UPDATE outlets SET logo=$1 WHERE id=$2", [b.image, ctx.outlet.id]);
    await audit(ctx, b.image ? "settings.logo" : "settings.logo.removed", "outlet", ctx.outlet.id, null, null);
  });
  // Shop payment QR photos. Any signed-in user may read (cashiers show it); only settings managers change it.
  route("get", "/settings/qr", {}, async (ctx) => {
    const r = await ctx.db.query("SELECT method, image FROM payment_qrs WHERE outlet_id=$1", [ctx.outlet.id]);
    return Object.fromEntries(r.rows.map((x: any) => [x.method, x.image]));
  });
  route("put", "/settings/qr/:method", { perm: "settings.manage" }, async (ctx, req) => {
    const method = z.enum(["fonepay", "esewa_khalti"]).parse((req.params as any).method);
    const b = z.object({ image: z.string().max(400000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "Use a PNG, JPG or WebP photo") }).parse(req.body);
    await ctx.db.query("INSERT INTO payment_qrs (tenant_id,outlet_id,method,image) VALUES ($1,$2,$3,$4) ON CONFLICT (outlet_id,method) DO UPDATE SET image=EXCLUDED.image, updated_at=now()", [ctx.tenantId, ctx.outlet.id, method, b.image]);
    await audit(ctx, "settings.qr", "outlet", ctx.outlet.id, null, { method });
  });
  route("delete", "/settings/qr/:method", { perm: "settings.manage" }, async (ctx, req) => {
    const method = z.enum(["fonepay", "esewa_khalti"]).parse((req.params as any).method);
    await ctx.db.query("DELETE FROM payment_qrs WHERE outlet_id=$1 AND method=$2", [ctx.outlet.id, method]);
    await audit(ctx, "settings.qr.removed", "outlet", ctx.outlet.id, { method }, null);
  });
  route("post", "/settings/outlets", { perm: "settings.manage" }, async (ctx, req) => {
    const b = z.object({ name: z.string().min(2), code: z.string().min(2).max(6), cafe: z.boolean(), hotel: z.boolean() }).parse(req.body);
    const id = uuidv7();
    await ctx.db.query("INSERT INTO outlets (id,tenant_id,name,code,cafe_enabled,hotel_enabled,business_date) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [id, ctx.tenantId, b.name, b.code.toUpperCase(), b.cafe, b.hotel, ctx.outlet.business_date]);
    await audit(ctx, "outlet.created", "outlet", id, null, b);
    return { id };
  });

  // ---------- staff ----------
  route("get", "/staff", { perm: "staff.manage" }, async (ctx) =>
    (await ctx.db.query("SELECT u.id,u.name,u.role,u.phone,u.active,u.outlet_id,o.name AS outlet_name FROM users u LEFT JOIN outlets o ON o.id=u.outlet_id WHERE u.role <> 'root' ORDER BY u.active DESC, u.name")).rows);
  route("post", "/staff", { perm: "staff.manage" }, async (ctx, req) => {
    const b = z.object({ name: z.string().min(2), role: z.enum(ROLES), pin: z.string().regex(/^\d{4,6}$/, "PIN must be 4 to 6 digits"), phone: z.string().optional(), outletId: z.string().uuid().nullable().optional() }).parse(req.body);
    if (b.role === "owner" && ctx.role !== "owner" && ctx.role !== "root") throw new HttpError(403, "Only an owner can add an owner");
    const id = uuidv7();
    await ctx.db.query("INSERT INTO users (id,tenant_id,outlet_id,name,role,pin_hash,phone) VALUES ($1,$2,$3,$4,$5,$6,$7)", [id, ctx.tenantId, b.outletId ?? null, b.name, b.role, hashPin(b.pin), b.phone ?? null]);
    await audit(ctx, "staff.created", "user", id, null, { name: b.name, role: b.role });
    return { id };
  });
  route("put", "/staff/:id", { perm: "staff.manage" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ name: z.string().min(2).optional(), role: z.enum(ROLES).optional(), pin: z.string().regex(/^\d{4,6}$/).optional(), active: z.boolean().optional(), phone: z.string().optional() }).parse(req.body);
    const before = (await ctx.db.query("SELECT name,role,active FROM users WHERE id=$1", [id])).rows[0];
    if (!before) throw notFound();
    if (id === ctx.userId && (b.active === false || (b.role && b.role !== before.role))) throw bad("You cannot disable or demote yourself");
    await ctx.db.query(`UPDATE users SET name=coalesce($1,name), role=coalesce($2,role), pin_hash=coalesce($3,pin_hash), active=coalesce($4,active), phone=coalesce($5,phone) WHERE id=$6`,
      [b.name ?? null, b.role ?? null, b.pin ? hashPin(b.pin) : null, b.active ?? null, b.phone ?? null, id]);
    await audit(ctx, b.pin ? "staff.pin_reset" : "staff.updated", "user", id, before, { ...b, pin: b.pin ? "***" : undefined });
  });

  // ---------- customers ----------
  route("get", "/customers", { perm: ["customers.manage", "bill.pay", "hotel.front"] }, async (ctx, req) => {
    const q = ((req.query as { q?: string }).q ?? "").trim();
    return (await ctx.db.query("SELECT * FROM customers WHERE ($1 = '' OR name ILIKE '%'||$1||'%' OR phone ILIKE '%'||$1||'%' OR pan ILIKE '%'||$1||'%') ORDER BY name LIMIT 100", [q])).rows;
  });
  route("get", "/customers/:id", { perm: ["customers.manage", "bill.pay"] }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const c = (await ctx.db.query("SELECT * FROM customers WHERE id=$1", [id])).rows[0];
    if (!c) throw notFound();
    const visits = (await ctx.db.query("SELECT id,bill_number,bs_date,ad_date,grand_total FROM invoices WHERE customer_id=$1 OR (buyer_pan IS NOT NULL AND buyer_pan=$2) ORDER BY created_at DESC LIMIT 30", [id, c.pan])).rows;
    const ledger = (await ctx.db.query("SELECT delta,reason,created_at FROM credit_ledger WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 30", [id])).rows;
    return { ...c, visits, ledger };
  });
  route("post", "/customers", { perm: ["customers.manage", "bill.pay", "hotel.front"] }, async (ctx, req) => {
    const b = z.object({ name: z.string().min(2), phone: z.string().optional(), pan: z.string().regex(/^\d{9}$/, "PAN must be 9 digits").optional().or(z.literal("")) }).parse(req.body);
    const id = uuidv7();
    await ctx.db.query("INSERT INTO customers (id,tenant_id,name,phone,pan) VALUES ($1,$2,$3,$4,$5)", [id, ctx.tenantId, b.name, b.phone || null, b.pan || null]);
    await audit(ctx, "customer.created", "customer", id, null, b);
    return { id };
  });
  route("post", "/customers/:id/settle", { perm: ["customers.manage", "bill.pay"] }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ amount: z.number().int().positive(), method: z.enum(["cash", "card", "fonepay", "esewa_khalti"]) }).parse(req.body);
    const c = (await ctx.db.query("SELECT credit_balance FROM customers WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!c) throw notFound();
    if (b.amount > c.credit_balance) throw bad("That is more than they owe");
    await ctx.db.query("UPDATE customers SET credit_balance = credit_balance - $1 WHERE id=$2", [b.amount, id]);
    await ctx.db.query("INSERT INTO credit_ledger (id,tenant_id,customer_id,delta,reason,created_by) VALUES ($1,$2,$3,$4,$5,$6)", [uuidv7(), ctx.tenantId, id, -b.amount, `Payment received (${b.method})`, ctx.userId]);
    await audit(ctx, "customer.credit_settled", "customer", id, { balance: c.credit_balance }, { paid: b.amount });
  });

  // ---------- audit log ----------
  route("get", "/audit", { perm: "audit.view" }, async (ctx, req) => {
    const q = req.query as { action?: string; limit?: string };
    return (await ctx.db.query(`SELECT a.id, a.action, a.entity, a.entity_id, a.before, a.after, a.at, a.device_id, u.name AS user_name
      FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE ($1::text IS NULL OR a.action ILIKE $1||'%') ORDER BY a.id DESC LIMIT $2`, [q.action || null, Math.min(Number(q.limit) || 100, 500)])).rows;
  });

  // ---------- subscription ----------
  route("get", "/subscription", {}, async (ctx) => {
    const t = (await ctx.db.query("SELECT plan,trial_ends_at,paid_until FROM tenants")).rows[0];
    const until = [t.trial_ends_at, t.paid_until].filter(Boolean).sort().pop() ?? null;
    const today = ctx.outlet.business_date;
    const days = until ? Math.round((Date.parse(until) - Date.parse(today)) / 86400000) : null;
    return { ...t, until, daysLeft: days, locked: days !== null && days < 0, inTrial: !!t.trial_ends_at && (!t.paid_until || t.paid_until < t.trial_ends_at), plans: PLANS };
  });
  route("post", "/subscription/renew", { perm: "subscription.manage" }, async (ctx, req) => {
    const b = z.object({ plan: z.enum(["cafe_starter", "cafe_pro", "hotel", "hotel_plus"]), months: z.union([z.literal(1), z.literal(12)]), reference: z.string().optional() }).parse(req.body);
    const t = (await ctx.db.query("SELECT plan,paid_until FROM tenants")).rows[0];
    const start = t.paid_until && t.paid_until > ctx.outlet.business_date ? t.paid_until : ctx.outlet.business_date;
    const until = addDays(start, b.months === 12 ? 365 : 30);   // yearly = 12 months for the price of 10, same calendar year
    await ctx.db.query("UPDATE tenants SET plan=$1, paid_until=$2", [b.plan, until]);
    const plan = PLANS.find((p) => p.id === b.plan)!;
    await audit(ctx, "subscription.renewed", "tenant", ctx.tenantId, t, { plan: b.plan, months: b.months, amount: plan.monthly * (b.months === 12 ? 10 : 1), reference: b.reference, until });
    return { until };
  });

  // ---------- print queue (print bridge) ----------
  route("get", "/print/pending", { perm: ["kitchen.view", "bill.pay"] }, async (ctx) =>
    (await ctx.db.query("SELECT id,kind,title,body,created_at FROM print_jobs WHERE outlet_id=$1 AND status='pending' ORDER BY created_at LIMIT 50", [ctx.outlet.id])).rows);
  route("post", "/print/:id/done", { perm: ["kitchen.view", "bill.pay"] }, async (ctx, req) => {
    const ok = z.object({ ok: z.boolean() }).parse(req.body).ok;
    await ctx.db.query("UPDATE print_jobs SET status=$1, printed_at=now() WHERE id=$2", [ok ? "printed" : "failed", (req.params as { id: string }).id]);
  });
}
