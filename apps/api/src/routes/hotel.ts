import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { guestCategoryOf, uuidv7 } from "@app/shared";
import { audit, bad, HttpError, makeRouter, notFound, type Ctx, type Env } from "../framework.js";
import { adDate, addDays, bsOf, computeBill, issueInvoice, tenantInfo, type BillLine } from "../lib/invoice.js";
import { closeDay } from "./billing.js";
import { loadOrder, toBill } from "./cafe.js";
import { cashExpenses } from "./expenses.js";

const pad = (n: number, w: number) => String(n).padStart(w, "0");
const H = { module: "hotel" as const };

// ---------- rates ----------
interface Night { date: string; currency: "NPR" | "USD"; amount: number; npr: number }

async function nightRate(ctx: Ctx, o: { ratePlanId: string; roomTypeId: string; category: string; date: string; exchange: number }): Promise<Night> {
  const rows = (await ctx.db.query("SELECT * FROM rate_plan_rates WHERE rate_plan_id=$1 AND room_type_id=$2 AND guest_category=$3", [o.ratePlanId, o.roomTypeId, o.category])).rows;
  const seasonal = rows.find((r: any) => r.season_start && r.season_end && r.season_start <= o.date && o.date <= r.season_end);
  const r = seasonal ?? rows.find((x: any) => !x.season_start);
  if (!r) {
    // Nepali guests fall back to the room type's base rate (room only).
    if (o.category === "nepali") {
      const t = (await ctx.db.query("SELECT base_rate FROM room_types WHERE id=$1", [o.roomTypeId])).rows[0];
      return { date: o.date, currency: "NPR", amount: t.base_rate, npr: t.base_rate };
    }
    throw bad(`No ${o.category} rate is set for this room type on this rate plan`);
  }
  const dow = adDate(o.date).getDay();
  const amount = (dow === 5 || dow === 6) && r.weekend_amount ? r.weekend_amount : r.amount;
  return { date: o.date, currency: r.currency, amount, npr: r.currency === "USD" ? Math.round(amount * o.exchange) : amount };
}

async function quote(ctx: Ctx, roomId: string, ratePlanId: string, checkIn: string, checkOut: string, category: string, exchange?: number) {
  const room = (await ctx.db.query("SELECT r.*, t.name AS type_name FROM rooms r JOIN room_types t ON t.id=r.type_id WHERE r.id=$1", [roomId])).rows[0];
  if (!room) throw notFound("Room not found");
  const ex = exchange ?? ctx.outlet.exchange_rate;
  const nights: Night[] = [];
  for (let d = checkIn; d < checkOut; d = addDays(d, 1)) nights.push(await nightRate(ctx, { ratePlanId, roomTypeId: room.type_id, category, date: d, exchange: ex }));
  if (!nights.length) throw bad("Check-out must be after check-in");
  const currency = nights[0]!.currency;
  return { room, nights, currency, exchange: ex, total: nights.reduce((a, n) => a + n.amount, 0), totalNpr: nights.reduce((a, n) => a + n.npr, 0) };
}

async function available(ctx: Ctx, roomId: string, ci: string, co: string, exclude?: string) {
  const c = (await ctx.db.query(`SELECT v.code, g.name FROM reservations v JOIN guests g ON g.id=v.guest_id
    WHERE v.room_id=$1 AND v.status IN ('confirmed','in_house') AND v.check_in < $3 AND v.check_out > $2 AND ($4::uuid IS NULL OR v.id <> $4) LIMIT 1`, [roomId, ci, co, exclude ?? null])).rows[0];
  if (c) throw new HttpError(409, `That room is already booked for those dates (${c.code}, ${c.name})`);
}

// ---------- folios ----------
async function folioLines(ctx: Ctx, folioId: string) {
  const all = (await ctx.db.query("SELECT * FROM folio_lines WHERE folio_id=$1 ORDER BY created_at, id", [folioId])).rows;
  const reversed = new Set(all.filter((l: any) => l.reverses_id).map((l: any) => l.reverses_id as string));
  const live = all.filter((l: any) => l.kind !== "deposit" && !l.reverses_id && !reversed.has(l.id));
  const deposits = all.filter((l: any) => l.kind === "deposit").reduce((a: number, l: any) => a + l.unit_price, 0);
  return { all, live, deposits };
}
const folioBill = (l: any): BillLine => ({ id: l.id, description: l.description, qty: l.qty, unitPrice: l.unit_price, priceIncludesTax: l.price_includes_tax, vatable: l.vatable, serviceChargeable: l.service_chargeable, discount: l.discount, kind: l.kind });

async function loadReservation(ctx: Ctx, id: string) {
  const v = (await ctx.db.query(`SELECT v.*, r.number AS room_number, r.hk_status, t.name AS type_name, g.name AS guest_name, g.phone AS guest_phone, g.nationality, g.id_type, g.id_number, g.visa_no, g.visa_expiry, g.email, g.address AS guest_address,
      p.name AS plan_name, p.meal FROM reservations v JOIN rooms r ON r.id=v.room_id JOIN room_types t ON t.id=r.type_id JOIN guests g ON g.id=v.guest_id JOIN rate_plans p ON p.id=v.rate_plan_id WHERE v.id=$1`, [id])).rows[0];
  if (!v) throw notFound("Reservation not found");
  const tenant = await tenantInfo(ctx);
  const folios = (await ctx.db.query("SELECT * FROM folios WHERE reservation_id=$1 ORDER BY label DESC", [id])).rows;
  const outFolios = [] as any[];
  for (const f of folios) {
    const { all, live, deposits } = await folioLines(ctx, f.id);
    const calc = live.length ? computeBill(ctx, live.map(folioBill), null, tenant.vat_registered) : null;
    outFolios.push({ ...f, lines: all.map((l: any) => ({ ...l, reversed: all.some((x: any) => x.reverses_id === l.id) })), deposits, calc, total: calc?.grandTotal ?? 0, due: Math.max(0, (calc?.grandTotal ?? 0) - deposits) });
  }
  return { ...v, folios: outFolios };
}

async function postRoomNight(ctx: Ctx, v: any, date: string): Promise<number> {
  const folio = (await ctx.db.query("SELECT id FROM folios WHERE reservation_id=$1 AND label='guest'", [v.id])).rows[0];
  const exists = (await ctx.db.query("SELECT 1 FROM folio_lines WHERE folio_id=$1 AND kind='room' AND business_date=$2 AND reverses_id IS NULL", [folio.id, date])).rowCount;
  if (exists) return 0;
  const room = (await ctx.db.query("SELECT type_id, number FROM rooms WHERE id=$1", [v.room_id])).rows[0];
  const n = await nightRate(ctx, { ratePlanId: v.rate_plan_id, roomTypeId: room.type_id, category: v.guest_category, date, exchange: Number(v.exchange_rate ?? ctx.outlet.exchange_rate) });
  const desc = `Room ${room.number} · night of ${bsOf(date)} BS${n.currency === "USD" ? ` (USD ${(n.amount / 100).toFixed(2)} @ ${Number(v.exchange_rate ?? ctx.outlet.exchange_rate)})` : ""}`;
  await ctx.db.query(`INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,qty,unit_price,business_date,posted_by) VALUES ($1,$2,$3,'room',$4,1,$5,$6,$7)`,
    [uuidv7(), ctx.tenantId, folio.id, desc, n.npr, date, ctx.userId]);
  return n.npr;
}

const guestSchema = z.object({
  id: z.string().uuid().optional(), name: z.string().trim().min(2), phone: z.string().optional(), email: z.string().optional(), nationality: z.string().default("Nepal"),
  idType: z.string().optional(), idNumber: z.string().optional(), visaNo: z.string().optional(), visaExpiry: z.string().optional(), address: z.string().optional(),
});

export function hotelRoutes(app: FastifyInstance, env: Env) {
  const route = makeRouter(app, env);
  const front = { ...H, perm: ["hotel.front", "hotel.manage"] as ("hotel.front" | "hotel.manage")[] };
  const manage = { ...H, perm: "hotel.manage" as const };

  // ---------------- setup ----------------
  route("get", "/hotel/setup", { ...H, perm: ["hotel.front", "hotel.manage", "hotel.housekeeping"] }, async (ctx) => {
    const types = (await ctx.db.query("SELECT * FROM room_types WHERE outlet_id=$1 ORDER BY base_rate", [ctx.outlet.id])).rows;
    const rooms = (await ctx.db.query("SELECT r.*, t.name AS type_name, t.code AS type_code FROM rooms r JOIN room_types t ON t.id=r.type_id WHERE r.outlet_id=$1 ORDER BY r.number", [ctx.outlet.id])).rows;
    const plans = (await ctx.db.query("SELECT * FROM rate_plans WHERE outlet_id=$1 ORDER BY name", [ctx.outlet.id])).rows;
    const rates = (await ctx.db.query("SELECT x.* FROM rate_plan_rates x JOIN rate_plans p ON p.id=x.rate_plan_id WHERE p.outlet_id=$1", [ctx.outlet.id])).rows;
    return { types, rooms, plans: plans.map((p: any) => ({ ...p, rates: rates.filter((r: any) => r.rate_plan_id === p.id) })) };
  });
  route("post", "/hotel/room-types", manage, async (ctx, req) => {
    const b = z.object({ name: z.string().min(2), code: z.string().min(1).max(6), capacity: z.number().int().min(1), amenities: z.array(z.string()).default([]), baseRate: z.number().int().min(0) }).parse(req.body);
    const id = uuidv7();
    await ctx.db.query("INSERT INTO room_types (id,tenant_id,outlet_id,name,code,capacity,amenities,base_rate) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [id, ctx.tenantId, ctx.outlet.id, b.name, b.code, b.capacity, b.amenities, b.baseRate]);
    await audit(ctx, "hotel.room_type_created", "room_type", id, null, b);
    return { id };
  });
  route("put", "/hotel/room-types/:id", manage, async (ctx, req) => {
    const b = z.object({ name: z.string().min(2), code: z.string().min(1).max(6), capacity: z.number().int().min(1), amenities: z.array(z.string()).default([]), baseRate: z.number().int().min(0) }).parse(req.body);
    await ctx.db.query("UPDATE room_types SET name=$1,code=$2,capacity=$3,amenities=$4,base_rate=$5 WHERE id=$6", [b.name, b.code, b.capacity, b.amenities, b.baseRate, (req.params as { id: string }).id]);
    await audit(ctx, "hotel.room_type_updated", "room_type", (req.params as { id: string }).id, null, b);
  });
  route("post", "/hotel/rooms", manage, async (ctx, req) => {
    const b = z.object({ number: z.string().min(1), typeId: z.string().uuid(), floor: z.number().int().default(1) }).parse(req.body);
    if ((await ctx.db.query("SELECT 1 FROM rooms WHERE outlet_id=$1 AND number=$2", [ctx.outlet.id, b.number])).rowCount) throw bad("That room number exists");
    const id = uuidv7();
    await ctx.db.query("INSERT INTO rooms (id,tenant_id,outlet_id,type_id,number,floor) VALUES ($1,$2,$3,$4,$5,$6)", [id, ctx.tenantId, ctx.outlet.id, b.typeId, b.number, b.floor]);
    await audit(ctx, "hotel.room_created", "room", id, null, b);
    return { id };
  });
  route("delete", "/hotel/rooms/:id", manage, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    if ((await ctx.db.query("SELECT 1 FROM reservations WHERE room_id=$1", [id])).rowCount) throw bad("This room has bookings, so it cannot be deleted. Mark it out of order instead.");
    await ctx.db.query("DELETE FROM rooms WHERE id=$1", [id]);
    await audit(ctx, "hotel.room_deleted", "room", id, null, null);
  });
  route("post", "/hotel/rate-plans", manage, async (ctx, req) => {
    const b = z.object({ name: z.string().min(2), meal: z.enum(["room_only", "bed_breakfast", "half_board"]) }).parse(req.body);
    const id = uuidv7();
    await ctx.db.query("INSERT INTO rate_plans (id,tenant_id,outlet_id,name,meal) VALUES ($1,$2,$3,$4,$5)", [id, ctx.tenantId, ctx.outlet.id, b.name, b.meal]);
    await audit(ctx, "hotel.rate_plan_created", "rate_plan", id, null, b);
    return { id };
  });
  route("put", "/hotel/rate-plans/:id/rates", manage, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ rates: z.array(z.object({ roomTypeId: z.string().uuid(), guestCategory: z.enum(["nepali", "saarc", "foreign"]), currency: z.enum(["NPR", "USD"]), amount: z.number().int().min(0),
      weekendAmount: z.number().int().min(0).nullable().optional(), seasonStart: z.string().nullable().optional(), seasonEnd: z.string().nullable().optional() })) }).parse(req.body);
    await ctx.db.query("DELETE FROM rate_plan_rates WHERE rate_plan_id=$1", [id]);
    for (const r of b.rates) await ctx.db.query(`INSERT INTO rate_plan_rates (id,tenant_id,rate_plan_id,room_type_id,guest_category,currency,amount,weekend_amount,season_start,season_end)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [uuidv7(), ctx.tenantId, id, r.roomTypeId, r.guestCategory, r.currency, r.amount, r.weekendAmount ?? null, r.seasonStart || null, r.seasonEnd || null]);
    await audit(ctx, "hotel.rates_updated", "rate_plan", id, null, { rows: b.rates.length });
  });

  // ---------------- room board ----------------
  route("get", "/hotel/board", front, async (ctx, req) => {
    const q = req.query as { from?: string; days?: string };
    const from = q.from || ctx.outlet.business_date;
    const days = Math.min(Number(q.days) || 10, 31);
    const to = addDays(from, days);
    const bd = ctx.outlet.business_date;
    const rooms = (await ctx.db.query("SELECT r.id,r.number,r.floor,r.hk_status,t.name AS type_name,t.code AS type_code FROM rooms r JOIN room_types t ON t.id=r.type_id WHERE r.outlet_id=$1 ORDER BY r.number", [ctx.outlet.id])).rows;
    const stays = (await ctx.db.query(`SELECT v.id,v.code,v.room_id,v.check_in,v.check_out,v.status,v.deposit_required,v.deposit_paid,g.name AS guest_name,v.company_name
      FROM reservations v JOIN guests g ON g.id=v.guest_id WHERE v.outlet_id=$1 AND v.status IN ('confirmed','in_house') AND v.check_in < $3 AND v.check_out > $2 ORDER BY v.check_in`, [ctx.outlet.id, from, to])).rows;
    const occupied = (await ctx.db.query("SELECT count(DISTINCT room_id)::int AS n FROM reservations WHERE outlet_id=$1 AND status='in_house' AND check_in <= $2 AND check_out > $2", [ctx.outlet.id, bd])).rows[0].n;
    const arrivals = (await ctx.db.query("SELECT count(*)::int AS n FROM reservations WHERE outlet_id=$1 AND status='confirmed' AND check_in = $2", [ctx.outlet.id, bd])).rows[0].n;
    const departures = (await ctx.db.query("SELECT count(*)::int AS n FROM reservations WHERE outlet_id=$1 AND status='in_house' AND check_out = $2", [ctx.outlet.id, bd])).rows[0].n;
    return { from, days, businessDate: bd,
      rooms: rooms.map((r: any) => ({ ...r, stays: stays.filter((s: any) => s.room_id === r.id).map((s: any) => ({ ...s, due: s.status === "confirmed" && s.deposit_paid < s.deposit_required })) })),
      today: { occupied, total: rooms.length, arrivals, departures, dirty: rooms.filter((r: any) => r.hk_status === "dirty").length } };
  });

  route("get", "/hotel/quote", front, async (ctx, req) => {
    const q = z.object({ roomId: z.string().uuid(), ratePlanId: z.string().uuid(), checkIn: z.string(), checkOut: z.string(), nationality: z.string().default("Nepal") }).parse(req.query);
    const r = await quote(ctx, q.roomId, q.ratePlanId, q.checkIn, q.checkOut, guestCategoryOf(q.nationality));
    return { currency: r.currency, exchange: r.exchange, nights: r.nights, total: r.total, totalNpr: r.totalNpr, category: guestCategoryOf(q.nationality) };
  });

  // ---------------- guests ----------------
  route("get", "/guests", front, async (ctx, req) => {
    const q = ((req.query as { q?: string }).q ?? "").trim();
    return (await ctx.db.query(`SELECT g.*, (SELECT count(*)::int FROM reservations v WHERE v.guest_id=g.id AND v.status IN ('checked_out','in_house')) AS stays
      FROM guests g WHERE ($1='' OR g.name ILIKE '%'||$1||'%' OR g.phone ILIKE '%'||$1||'%' OR g.id_number ILIKE '%'||$1||'%') ORDER BY g.name LIMIT 100`, [q])).rows;
  });
  route("get", "/guests/:id", front, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const g = (await ctx.db.query("SELECT * FROM guests WHERE id=$1", [id])).rows[0];
    if (!g) throw notFound();
    const stays = (await ctx.db.query("SELECT v.id,v.code,v.check_in,v.check_out,v.status,r.number AS room FROM reservations v JOIN rooms r ON r.id=v.room_id WHERE v.guest_id=$1 ORDER BY v.check_in DESC", [id])).rows;
    return { ...g, stays };
  });

  // ---------------- reservations ----------------
  route("get", "/reservations", front, async (ctx, req) => {
    const q = req.query as { status?: string; q?: string };
    return (await ctx.db.query(`SELECT v.id,v.code,v.check_in,v.check_out,v.status,v.source,v.agent_name,v.company_name,v.deposit_required,v.deposit_paid,v.currency,
        r.number AS room, g.name AS guest, g.nationality, p.name AS plan
      FROM reservations v JOIN rooms r ON r.id=v.room_id JOIN guests g ON g.id=v.guest_id JOIN rate_plans p ON p.id=v.rate_plan_id
      WHERE v.outlet_id=$1 AND ($2::text IS NULL OR v.status=$2) AND ($3::text IS NULL OR g.name ILIKE '%'||$3||'%' OR v.code ILIKE '%'||$3||'%' OR r.number=$3)
      ORDER BY CASE v.status WHEN 'in_house' THEN 0 WHEN 'confirmed' THEN 1 ELSE 2 END, v.check_in DESC LIMIT 200`, [ctx.outlet.id, q.status || null, q.q || null])).rows;
  });

  route("get", "/reservations/:id", { ...H, perm: ["hotel.front", "hotel.manage", "bill.pay"] }, async (ctx, req) => loadReservation(ctx, (req.params as { id: string }).id));

  route("get", "/hotel/in-house", { ...H, perm: ["hotel.front", "hotel.manage", "bill.pay", "order.create"] }, async (ctx) =>
    (await ctx.db.query(`SELECT v.id, v.code, r.number AS room, g.name AS guest, v.check_out FROM reservations v JOIN rooms r ON r.id=v.room_id JOIN guests g ON g.id=v.guest_id
      WHERE v.outlet_id=$1 AND v.status='in_house' ORDER BY r.number`, [ctx.outlet.id])).rows);

  route("post", "/reservations", front, async (ctx, req) => {
    const b = z.object({ guest: guestSchema, roomId: z.string().uuid(), ratePlanId: z.string().uuid(), checkIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), checkOut: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      adults: z.number().int().min(1).default(1), source: z.enum(["walk_in", "phone", "agent", "online"]).default("walk_in"), agentName: z.string().optional(),
      companyName: z.string().optional(), companyPan: z.string().optional(), depositRequired: z.number().int().min(0).default(0), notes: z.string().optional() }).parse(req.body);
    if (b.checkIn < ctx.outlet.business_date) throw bad("Check-in cannot be before today's business date");
    if (b.checkOut <= b.checkIn) throw bad("Check-out must be after check-in");
    if (b.companyPan && !/^\d{9}$/.test(b.companyPan)) throw bad("Company PAN must be 9 digits");
    await available(ctx, b.roomId, b.checkIn, b.checkOut);
    const category = guestCategoryOf(b.guest.nationality);
    const qt = await quote(ctx, b.roomId, b.ratePlanId, b.checkIn, b.checkOut, category);
    let gid = b.guest.id;
    if (!gid) {
      gid = uuidv7();
      await ctx.db.query("INSERT INTO guests (id,tenant_id,name,phone,email,nationality,id_type,id_number,visa_no,visa_expiry,address) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [gid, ctx.tenantId, b.guest.name, b.guest.phone ?? null, b.guest.email ?? null, b.guest.nationality, b.guest.idType ?? null, b.guest.idNumber ?? null, b.guest.visaNo ?? null, b.guest.visaExpiry || null, b.guest.address ?? null]);
    }
    const n = (await ctx.db.query("SELECT next_series_number($1,$2,'all','reservation') AS n", [ctx.tenantId, ctx.outlet.id])).rows[0].n;
    const id = uuidv7();
    await ctx.db.query(`INSERT INTO reservations (id,tenant_id,outlet_id,code,guest_id,room_id,rate_plan_id,check_in,check_out,adults,source,agent_name,company_name,company_pan,guest_category,currency,exchange_rate,deposit_required,notes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [id, ctx.tenantId, ctx.outlet.id, `R-${pad(n, 4)}`, gid, b.roomId, b.ratePlanId, b.checkIn, b.checkOut, b.adults, b.source, b.agentName ?? null, b.companyName ?? null, b.companyPan || null, category, qt.currency, qt.exchange, b.depositRequired, b.notes ?? null]);
    await ctx.db.query("INSERT INTO folios (id,tenant_id,reservation_id,label) VALUES ($1,$2,$3,'guest')", [uuidv7(), ctx.tenantId, id]);
    await audit(ctx, "reservation.created", "reservation", id, null, { code: `R-${pad(n, 4)}`, room: qt.room.number, checkIn: b.checkIn, checkOut: b.checkOut, source: b.source });
    ctx.emit("hotel");
    return { id, code: `R-${pad(n, 4)}`, quote: { currency: qt.currency, total: qt.total, nights: qt.nights.length } };
  });

  route("put", "/reservations/:id/dates", front, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ checkIn: z.string().optional(), checkOut: z.string().optional(), roomId: z.string().uuid().optional() }).parse(req.body);
    const v = (await ctx.db.query("SELECT * FROM reservations WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!v) throw notFound();
    if (!["confirmed", "in_house"].includes(v.status)) throw bad("This stay can no longer be changed");
    const ci = v.status === "in_house" ? v.check_in : (b.checkIn ?? v.check_in);
    const co = b.checkOut ?? v.check_out;
    const roomId = b.roomId ?? v.room_id;
    if (co <= ci) throw bad("Check-out must be after check-in");
    if (v.status === "confirmed" && ci < ctx.outlet.business_date) throw bad("Check-in cannot be in the past");
    if (v.status === "in_house" && co <= ctx.outlet.business_date) throw bad("Use check-out to end a stay today");
    if (b.roomId && b.roomId !== v.room_id && v.status === "in_house") throw bad("Move an in-house guest from the folio screen after housekeeping releases the new room");
    await available(ctx, roomId, ci, co, id);
    await quote(ctx, roomId, v.rate_plan_id, ci, co, v.guest_category, Number(v.exchange_rate)); // make sure every night has a rate
    await ctx.db.query("UPDATE reservations SET check_in=$1, check_out=$2, room_id=$3 WHERE id=$4", [ci, co, roomId, id]);
    await audit(ctx, "reservation.dates_changed", "reservation", id, { checkIn: v.check_in, checkOut: v.check_out, roomId: v.room_id }, { checkIn: ci, checkOut: co, roomId });
    ctx.emit("hotel");
  });

  route("post", "/reservations/:id/deposit", front, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ amount: z.number().int().positive(), method: z.enum(["cash", "card", "fonepay", "esewa_khalti"]) }).parse(req.body);
    const v = (await ctx.db.query("SELECT id,status,code FROM reservations WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!v || !["confirmed", "in_house"].includes(v.status)) throw bad("Deposits can only be taken on active bookings");
    const folio = (await ctx.db.query("SELECT id FROM folios WHERE reservation_id=$1 AND label='guest'", [id])).rows[0];
    await ctx.db.query(`INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,qty,unit_price,vatable,service_chargeable,business_date,posted_by)
      VALUES ($1,$2,$3,'deposit',$4,1,$5,false,false,$6,$7)`, [uuidv7(), ctx.tenantId, folio.id, `Advance deposit (${b.method})`, b.amount, ctx.outlet.business_date, ctx.userId]);
    await ctx.db.query("UPDATE reservations SET deposit_paid = deposit_paid + $1 WHERE id=$2", [b.amount, id]);
    await audit(ctx, "reservation.deposit", "reservation", id, null, b);
    ctx.emit("hotel");
  });

  route("post", "/reservations/:id/cancel", front, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ reason: z.string().trim().min(3, "A reason is required"), noShow: z.boolean().default(false), refundDeposit: z.boolean().default(false) }).parse(req.body);
    const v = (await ctx.db.query("SELECT * FROM reservations WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!v || v.status !== "confirmed") throw bad("Only a confirmed booking can be cancelled");
    if (b.refundDeposit && v.deposit_paid > 0) {
      const folio = (await ctx.db.query("SELECT id FROM folios WHERE reservation_id=$1 AND label='guest'", [id])).rows[0];
      await ctx.db.query(`INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,qty,unit_price,vatable,service_chargeable,business_date,posted_by)
        VALUES ($1,$2,$3,'deposit','Deposit refunded',1,$4,false,false,$5,$6)`, [uuidv7(), ctx.tenantId, folio.id, -v.deposit_paid, ctx.outlet.business_date, ctx.userId]);
      await ctx.db.query("UPDATE reservations SET deposit_paid = 0 WHERE id=$1", [id]);
    }
    await ctx.db.query("UPDATE reservations SET status=$1, cancel_reason=$2 WHERE id=$3", [b.noShow ? "no_show" : "cancelled", b.reason, id]);
    await audit(ctx, b.noShow ? "reservation.no_show" : "reservation.cancelled", "reservation", id, { status: v.status }, { reason: b.reason, depositRefunded: b.refundDeposit && v.deposit_paid > 0 ? v.deposit_paid : 0 });
    ctx.emit("hotel");
  });

  route("post", "/reservations/:id/check-in", front, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ guest: z.object({ nationality: z.string(), idType: z.string().trim().min(2, "Pick an ID type"), idNumber: z.string().trim().min(3, "ID or passport number is required"), visaNo: z.string().optional(), visaExpiry: z.string().optional(), phone: z.string().optional(), address: z.string().optional() }), adults: z.number().int().min(1).optional() }).parse(req.body);
    const v = (await ctx.db.query("SELECT v.*, r.number AS room, r.hk_status FROM reservations v JOIN rooms r ON r.id=v.room_id WHERE v.id=$1 FOR UPDATE OF v", [id])).rows[0];
    if (!v) throw notFound();
    if (v.status !== "confirmed") throw bad("This booking is not waiting for check-in");
    if (v.check_in > ctx.outlet.business_date) throw bad(`Arrival is on ${v.check_in}, not today`);
    if (!["clean", "inspected"].includes(v.hk_status)) throw new HttpError(409, `Room ${v.room} is ${v.hk_status === "dirty" ? "not cleaned yet" : "out of order"}`);
    const category = guestCategoryOf(b.guest.nationality);
    if (category === "foreign" && !b.guest.visaNo?.trim()) throw bad("Foreign guests need a visa number");
    await ctx.db.query("UPDATE guests SET nationality=$1, id_type=$2, id_number=$3, visa_no=$4, visa_expiry=$5, phone=coalesce($6,phone), address=coalesce($7,address) WHERE id=$8",
      [b.guest.nationality, b.guest.idType, b.guest.idNumber, b.guest.visaNo || null, b.guest.visaExpiry || null, b.guest.phone ?? null, b.guest.address ?? null, v.guest_id]);
    await ctx.db.query("UPDATE reservations SET status='in_house', checked_in_at=now(), guest_category=$1, adults=coalesce($2,adults) WHERE id=$3", [category, b.adults ?? null, id]);
    if (v.company_name) await ctx.db.query("INSERT INTO folios (id,tenant_id,reservation_id,label) VALUES ($1,$2,$3,'company') ON CONFLICT DO NOTHING", [uuidv7(), ctx.tenantId, id]);
    await audit(ctx, "reservation.checked_in", "reservation", id, null, { room: v.room, idType: b.guest.idType });
    ctx.emit("hotel");
  });

  // ---------------- folio ----------------
  route("post", "/folios/:id/lines", front, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ kind: z.enum(["laundry", "extra"]), description: z.string().trim().min(2), qty: z.number().int().min(1).default(1), unitPrice: z.number().int().positive(), vatable: z.boolean().default(true), serviceChargeable: z.boolean().default(false) }).parse(req.body);
    const f = (await ctx.db.query("SELECT f.*, v.status AS rstatus FROM folios f JOIN reservations v ON v.id=f.reservation_id WHERE f.id=$1", [id])).rows[0];
    if (!f) throw notFound();
    if (f.status !== "open" || f.rstatus !== "in_house") throw bad("Charges can only be added to an in-house guest's open folio");
    const lid = uuidv7();
    await ctx.db.query(`INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,qty,unit_price,vatable,service_chargeable,business_date,posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [lid, ctx.tenantId, id, b.kind, b.description, b.qty, b.unitPrice, b.vatable, b.serviceChargeable, ctx.outlet.business_date, ctx.userId]);
    await audit(ctx, "folio.charged", "folio_line", lid, null, b);
    ctx.emit("hotel");
  });
  route("post", "/folios/lines/:lineId/reverse", front, async (ctx, req) => {
    const lineId = (req.params as { lineId: string }).lineId;
    const b = z.object({ reason: z.string().trim().min(3, "A reason is required") }).parse(req.body);
    const l = (await ctx.db.query("SELECT l.*, f.status AS fstatus FROM folio_lines l JOIN folios f ON f.id=l.folio_id WHERE l.id=$1", [lineId])).rows[0];
    if (!l) throw notFound();
    if (l.fstatus !== "open") throw bad("This folio is already settled");
    if (l.kind === "deposit" || l.reverses_id) throw bad("This line cannot be reversed");
    if (["room", "restaurant"].includes(l.kind) && ctx.role !== "root" && ctx.role !== "owner" && ctx.role !== "manager") throw new HttpError(403, "A manager must reverse room and restaurant charges");
    if ((await ctx.db.query("SELECT 1 FROM folio_lines WHERE reverses_id=$1", [lineId])).rowCount) throw bad("Already reversed");
    await ctx.db.query(`INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,qty,unit_price,price_includes_tax,vatable,service_chargeable,discount,reverses_id,source_order_id,business_date,note,posted_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`, [uuidv7(), ctx.tenantId, l.folio_id, l.kind, `Reversal: ${l.description}`, l.qty, l.unit_price, l.price_includes_tax, l.vatable, l.service_chargeable, l.discount, lineId, l.source_order_id, ctx.outlet.business_date, b.reason, ctx.userId]);
    await audit(ctx, "folio.line_reversed", "folio_line", lineId, { description: l.description, amount: l.qty * l.unit_price }, { reason: b.reason });
    ctx.emit("hotel");
  });
  /** Split folio: move a charge between the guest's folio and the company's folio. */
  route("post", "/folios/lines/:lineId/move", front, async (ctx, req) => {
    const lineId = (req.params as { lineId: string }).lineId;
    const { to } = z.object({ to: z.enum(["guest", "company"]) }).parse(req.body);
    const l = (await ctx.db.query("SELECT l.*, f.reservation_id, f.label, f.status AS fstatus FROM folio_lines l JOIN folios f ON f.id=l.folio_id WHERE l.id=$1", [lineId])).rows[0];
    if (!l) throw notFound();
    if (l.label === to) throw bad("It is already on that folio");
    if (l.kind === "deposit" || l.reverses_id) throw bad("This line cannot be moved");
    if (l.fstatus !== "open") throw bad("This folio is already settled");
    let dest = (await ctx.db.query("SELECT id,status FROM folios WHERE reservation_id=$1 AND label=$2", [l.reservation_id, to])).rows[0];
    const res = (await ctx.db.query("SELECT company_name FROM reservations WHERE id=$1", [l.reservation_id])).rows[0];
    if (to === "company" && !res.company_name) throw bad("Add a company name to the booking first");
    if (!dest) { dest = { id: uuidv7(), status: "open" }; await ctx.db.query("INSERT INTO folios (id,tenant_id,reservation_id,label) VALUES ($1,$2,$3,$4)", [dest.id, ctx.tenantId, l.reservation_id, to]); }
    if (dest.status !== "open") throw bad("The other folio is already settled");
    const ins = `INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,qty,unit_price,price_includes_tax,vatable,service_chargeable,discount,reverses_id,source_order_id,business_date,note,posted_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`;
    await ctx.db.query(ins, [uuidv7(), ctx.tenantId, l.folio_id, l.kind, `Moved to ${to} folio: ${l.description}`, l.qty, l.unit_price, l.price_includes_tax, l.vatable, l.service_chargeable, l.discount, lineId, l.source_order_id, ctx.outlet.business_date, "folio split", ctx.userId]);
    await ctx.db.query(ins, [uuidv7(), ctx.tenantId, dest.id, l.kind, l.description, l.qty, l.unit_price, l.price_includes_tax, l.vatable, l.service_chargeable, l.discount, null, l.source_order_id, l.business_date, "moved from " + l.label, ctx.userId]);
    await audit(ctx, "folio.line_moved", "folio_line", lineId, { from: l.label }, { to });
    ctx.emit("hotel");
  });

  /** Check-out: one tax invoice per folio, deposits applied, then the room goes to housekeeping. */
  route("post", "/reservations/:id/check-out", { ...H, perm: ["hotel.front", "hotel.manage", "bill.pay"] }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ folio: z.enum(["guest", "company"]).default("guest"),
      payments: z.array(z.object({ method: z.enum(["cash", "card", "fonepay", "esewa_khalti", "credit"]), amount: z.number().int().positive(), reference: z.string().optional() })).default([]),
      buyerName: z.string().optional(), buyerPan: z.string().optional(), customerId: z.string().uuid().nullable().optional() }).parse(req.body);
    const v = (await ctx.db.query("SELECT * FROM reservations WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!v) throw notFound();
    if (v.status !== "in_house") throw bad("This guest is not checked in");
    const folio = (await ctx.db.query("SELECT * FROM folios WHERE reservation_id=$1 AND label=$2 FOR UPDATE", [id, b.folio])).rows[0];
    if (!folio) throw notFound("No such folio");
    if (folio.status !== "open") throw bad("This folio is already settled");
    if (b.folio === "guest") {   // a guest who leaves before any night was posted still pays one night
      const hasRoom = (await ctx.db.query("SELECT 1 FROM folio_lines WHERE folio_id=$1 AND kind='room'", [folio.id])).rowCount;
      if (!hasRoom) await postRoomNight(ctx, v, ctx.outlet.business_date);
    }
    const { live, deposits } = await folioLines(ctx, folio.id);
    if (!live.length) throw bad("There is nothing on this folio to bill");
    const tenant = await tenantInfo(ctx);
    const calc = computeBill(ctx, live.map(folioBill), null, tenant.vat_registered);
    const applied = b.folio === "guest" ? Math.min(deposits, calc.grandTotal) : 0;
    const payments: any[] = [...b.payments];
    if (applied > 0) payments.unshift({ method: "deposit", amount: applied });
    const guest = (await ctx.db.query("SELECT name FROM guests WHERE id=$1", [v.guest_id])).rows[0];
    const room = (await ctx.db.query("SELECT number FROM rooms WHERE id=$1", [v.room_id])).rows[0];
    const isUsd = v.currency === "USD";
    const inv = await issueInvoice(ctx, {
      source: "folio", sourceId: folio.id, lines: live.map(folioBill), payments,
      buyerName: b.buyerName || (b.folio === "company" ? v.company_name : guest.name), buyerPan: b.buyerPan || (b.folio === "company" ? v.company_pan : null),
      customerId: b.customerId ?? null, tableLabel: `Room ${room.number} · ${v.code}`,
      exchangeRate: isUsd ? Number(v.exchange_rate) : null, usdTotal: isUsd ? Math.round((calc.grandTotal / Number(v.exchange_rate)) * 100) / 100 : null,
    });
    await ctx.db.query("UPDATE folios SET status='settled', invoice_id=$1 WHERE id=$2", [inv.id, folio.id]);
    // Deposit beyond the bill is refunded.
    if (b.folio === "guest" && deposits > applied) {
      await ctx.db.query(`INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,qty,unit_price,vatable,service_chargeable,business_date,posted_by) VALUES ($1,$2,$3,'deposit','Unused deposit refunded',1,$4,false,false,$5,$6)`,
        [uuidv7(), ctx.tenantId, folio.id, -(deposits - applied), ctx.outlet.business_date, ctx.userId]);
    }
    // When no other folio still has charges, the stay is over.
    const others = (await ctx.db.query("SELECT id FROM folios WHERE reservation_id=$1 AND status='open'", [id])).rows;
    let stayOver = true;
    for (const f of others) { if ((await folioLines(ctx, f.id)).live.length) stayOver = false; else await ctx.db.query("UPDATE folios SET status='settled' WHERE id=$1", [f.id]); }
    if (stayOver) {
      await ctx.db.query("UPDATE reservations SET status='checked_out', checked_out_at=now(), check_out = CASE WHEN $1::date > check_in AND $1::date < check_out THEN $1::date ELSE check_out END WHERE id=$2", [ctx.outlet.business_date, id]);
      await ctx.db.query("UPDATE rooms SET hk_status='dirty' WHERE id=$1", [v.room_id]);
      await ctx.db.query("INSERT INTO housekeeping_tasks (id,tenant_id,outlet_id,room_id,task) VALUES ($1,$2,$3,$4,'clean')", [uuidv7(), ctx.tenantId, ctx.outlet.id, v.room_id]);
      await audit(ctx, "reservation.checked_out", "reservation", id, null, { room: room.number });
    }
    ctx.emit("hotel"); ctx.emit("housekeeping");
    return { invoiceId: inv.id, billNumber: inv.billNumber, total: inv.calc.grandTotal, stayOver };
  });

  // ---------------- charge a restaurant bill to a room ----------------
  route("post", "/orders/:id/to-room", { module: "cafe", perm: "bill.pay" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ reservationId: z.string().uuid(), folio: z.enum(["guest", "company"]).default("guest") }).parse(req.body);
    if (!ctx.outlet.hotel_enabled) throw bad("This outlet has no hotel");
    const order = (await ctx.db.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!order) throw notFound();
    if (order.status !== "open") throw bad("This order is already closed");
    const v = (await ctx.db.query("SELECT v.*, r.number FROM reservations v JOIN rooms r ON r.id=v.room_id WHERE v.id=$1", [b.reservationId])).rows[0];
    if (!v || v.status !== "in_house" || v.outlet_id !== ctx.outlet.id) throw bad("Pick a guest who is checked in here");
    const folio = (await ctx.db.query("SELECT id,status FROM folios WHERE reservation_id=$1 AND label=$2", [b.reservationId, b.folio])).rows[0];
    if (!folio || folio.status !== "open") throw bad("That folio is not open");
    const o = await loadOrder(ctx, id);
    if (!o.calc || !o.lines.length) throw bad("Nothing to charge");
    for (const [i, l] of o.lines.entries()) {
      await ctx.db.query(`INSERT INTO folio_lines (id,tenant_id,folio_id,kind,description,qty,unit_price,price_includes_tax,vatable,service_chargeable,discount,source_order_id,business_date,posted_by)
        VALUES ($1,$2,$3,'restaurant',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [uuidv7(), ctx.tenantId, folio.id, `${order.order_no} · ${l.name}`, l.qty, l.unit_price, l.price_includes_tax, l.vatable, l.service_chargeable, o.calc.lines[i]!.discount, id, ctx.outlet.business_date, ctx.userId]);
    }
    await ctx.db.query("UPDATE orders SET status='to_room', closed_at=now(), reservation_id=$1 WHERE id=$2", [b.reservationId, id]);
    await ctx.db.query("UPDATE kitchen_tickets SET status='served', served_at=coalesce(served_at, now()) WHERE order_id=$1 AND status='ready'", [id]);
    await audit(ctx, "order.charged_to_room", "order", id, null, { room: v.number, reservation: v.code, total: o.calc.grandTotal });
    ctx.emit("orders"); ctx.emit("tables"); ctx.emit("hotel"); ctx.emit("kitchen");
    return { room: v.number, total: o.calc.grandTotal };
  });

  // ---------------- housekeeping ----------------
  route("get", "/housekeeping", { ...H, perm: ["hotel.housekeeping", "hotel.front", "hotel.manage"] }, async (ctx) => {
    const bd = ctx.outlet.business_date;
    return (await ctx.db.query(`SELECT r.id, r.number, r.floor, r.hk_status, t.name AS type_name,
        EXISTS (SELECT 1 FROM reservations v WHERE v.room_id=r.id AND v.status='in_house') AS occupied,
        EXISTS (SELECT 1 FROM reservations v WHERE v.room_id=r.id AND v.status='confirmed' AND v.check_in=$2) AS arrival_today
      FROM rooms r JOIN room_types t ON t.id=r.type_id WHERE r.outlet_id=$1
      ORDER BY CASE r.hk_status WHEN 'dirty' THEN 0 WHEN 'out_of_order' THEN 2 WHEN 'inspected' THEN 3 ELSE 1 END, r.number`, [ctx.outlet.id, bd])).rows;
  });
  route("post", "/rooms/:id/hk", { ...H, perm: ["hotel.housekeeping", "hotel.front", "hotel.manage"] }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ status: z.enum(["clean", "dirty", "inspected", "out_of_order"]) }).parse(req.body);
    const r = (await ctx.db.query("SELECT number, hk_status FROM rooms WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!r) throw notFound();
    if (ctx.role === "housekeeping" && !["clean", "dirty"].includes(b.status)) throw new HttpError(403, "Housekeeping can mark rooms clean or dirty");
    if (b.status === "out_of_order" && ctx.role !== "root" && ctx.role !== "owner" && ctx.role !== "manager") throw new HttpError(403, "A manager must take a room out of order");
    if (b.status === "inspected" && r.hk_status !== "clean") throw bad("Only a clean room can be inspected");
    if ((b.status === "out_of_order") && (await ctx.db.query("SELECT 1 FROM reservations WHERE room_id=$1 AND status='in_house'", [id])).rowCount) throw bad("A guest is in this room");
    await ctx.db.query("UPDATE rooms SET hk_status=$1 WHERE id=$2", [b.status, id]);
    if (b.status === "clean") await ctx.db.query("UPDATE housekeeping_tasks SET status='done', done_at=now() WHERE room_id=$1 AND status='open' AND task='clean'", [id]);
    await audit(ctx, "room.status", "room", id, { status: r.hk_status }, { status: b.status, room: r.number });
    ctx.emit("housekeeping"); ctx.emit("hotel");
  });

  // ---------------- guest register ----------------
  route("get", "/hotel/guest-register", { ...H, perm: ["hotel.front", "hotel.manage", "reports.view"] }, async (ctx, req) => {
    const q = req.query as { date?: string; format?: string };
    const date = q.date || ctx.outlet.business_date;
    const rows = (await ctx.db.query(`SELECT r.number AS room, g.name, g.nationality, g.id_type, g.id_number, coalesce(g.visa_no,'') AS visa_no, coalesce(g.visa_expiry::text,'') AS visa_expiry,
        coalesce(g.phone,'') AS phone, coalesce(g.address,'') AS address, v.check_in, v.check_out, v.adults, v.status
      FROM reservations v JOIN guests g ON g.id=v.guest_id JOIN rooms r ON r.id=v.room_id
      WHERE v.outlet_id=$1 AND v.status IN ('in_house','checked_out') AND v.check_in <= $2 AND v.check_out >= $2 ORDER BY (g.nationality='Nepal'), r.number`, [ctx.outlet.id, date])).rows;
    const cols = [["room", "Room"], ["name", "Guest name"], ["nationality", "Nationality"], ["id_type", "ID type"], ["id_number", "ID / passport no."], ["visa_no", "Visa no."], ["visa_expiry", "Visa expiry"], ["phone", "Phone"], ["address", "Address"], ["check_in", "Arrival"], ["check_out", "Departure"]];
    if (q.format === "csv") {
      const cell = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      ctx.reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="guest-register-${date}.csv"`);
      return "\ufeff" + [cols.map((c) => c[1]).join(","), ...rows.map((r: any) => cols.map((c) => cell(r[c[0]!])).join(","))].join("\r\n");
    }
    return { date, bs: bsOf(date), cols: cols.map(([key, label]) => ({ key, label })), rows, note: "Format to be confirmed with police and immigration." };
  });

  // ---------------- night audit ----------------
  route("get", "/night-audit", { ...H, perm: ["hotel.manage", "day.close"] }, async (ctx) => {
    const bd = ctx.outlet.business_date;
    const inHouse = (await ctx.db.query(`SELECT v.id, v.code, v.check_out, r.number AS room, g.name AS guest FROM reservations v JOIN rooms r ON r.id=v.room_id JOIN guests g ON g.id=v.guest_id
      WHERE v.outlet_id=$1 AND v.status='in_house' ORDER BY r.number`, [ctx.outlet.id])).rows;
    const toPost = inHouse.filter((v: any) => v.check_out > bd);
    const dueOut = inHouse.filter((v: any) => v.check_out <= bd);
    const noShows = (await ctx.db.query(`SELECT v.id, v.code, r.number AS room, g.name AS guest, v.deposit_paid FROM reservations v JOIN rooms r ON r.id=v.room_id JOIN guests g ON g.id=v.guest_id
      WHERE v.outlet_id=$1 AND v.status='confirmed' AND v.check_in <= $2`, [ctx.outlet.id, bd])).rows;
    const open = (await ctx.db.query("SELECT count(*)::int AS n FROM orders WHERE outlet_id=$1 AND status='open'", [ctx.outlet.id])).rows[0].n;
    const cash = (await ctx.db.query("SELECT coalesce(sum(amount),0)::bigint AS s FROM payments WHERE outlet_id=$1 AND business_date=$2 AND method='cash'", [ctx.outlet.id, bd])).rows[0].s;
    const last = (await ctx.db.query("SELECT * FROM night_audits WHERE outlet_id=$1 ORDER BY business_date DESC LIMIT 1", [ctx.outlet.id])).rows[0] ?? null;
    return { businessDate: bd, bs: bsOf(bd), roomsToPost: toPost.length, toPost, dueOut, noShows, openOrders: open, cashSales: cash, cashExpenses: await cashExpenses(ctx, bd), last };
  });
  route("post", "/night-audit", { ...H, perm: ["hotel.manage", "day.close"] }, async (ctx, req) => {
    const b = z.object({ countedCash: z.number().int().min(0), openingCash: z.number().int().min(0).default(0), notes: z.string().optional() }).parse(req.body);
    const bd = ctx.outlet.business_date;
    const inHouse = (await ctx.db.query("SELECT * FROM reservations WHERE outlet_id=$1 AND status='in_house' FOR UPDATE", [ctx.outlet.id])).rows;
    const overdue = inHouse.filter((v: any) => v.check_out <= bd);
    if (overdue.length) throw bad(`${overdue.length} guest${overdue.length > 1 ? "s are" : " is"} due to leave today: check them out or extend their stay first`);
    const open = (await ctx.db.query("SELECT count(*)::int AS n FROM orders WHERE outlet_id=$1 AND status='open'", [ctx.outlet.id])).rows[0].n;
    if (open) throw bad(`${open} open restaurant order${open > 1 ? "s" : ""} must be billed, charged to a room or cancelled first`);
    let posted = 0, amount = 0;
    for (const v of inHouse) { const a = await postRoomNight(ctx, v, bd); if (a) { posted++; amount += a; } }
    const ns = (await ctx.db.query("UPDATE reservations SET status='no_show', cancel_reason='No-show at night audit' WHERE outlet_id=$1 AND status='confirmed' AND check_in <= $2 RETURNING id", [ctx.outlet.id, bd])).rowCount ?? 0;
    const close = await closeDay(ctx, b.countedCash, b.openingCash, b.notes);
    await ctx.db.query("INSERT INTO night_audits (id,tenant_id,outlet_id,business_date,rooms_posted,amount_posted,no_shows,closed_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [uuidv7(), ctx.tenantId, ctx.outlet.id, bd, posted, amount, ns, ctx.userId]);
    await audit(ctx, "night_audit", "outlet", ctx.outlet.id, { businessDate: bd }, { posted, amount, noShows: ns, nextDate: close.nextDate });
    ctx.emit("hotel");
    return { posted, amount, noShows: ns, ...close };
  });
}
