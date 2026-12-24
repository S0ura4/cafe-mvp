import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@app/shared";
import { audit, bad, makeRouter, notFound, type Ctx, type Env } from "../framework.js";
import { cashExpenses } from "./expenses.js";
import { addDays, adDate, bsOf, fyOf, loadInvoice, receiptText, tenantInfo } from "../lib/invoice.js";

/** Close the business day for the current outlet: cash count, lock, roll the date. Shared with night audit. */
export async function closeDay(ctx: Ctx, countedCash: number, openingCash: number, notes?: string) {
  const bd = ctx.outlet.business_date;
  const open = (await ctx.db.query("SELECT count(*)::int AS n FROM orders WHERE outlet_id=$1 AND status='open'", [ctx.outlet.id])).rows[0].n;
  if (open) throw bad(`${open} open order${open > 1 ? "s" : ""} must be billed or cancelled before closing the day`);
  const cash = (await ctx.db.query("SELECT coalesce(sum(amount),0)::bigint AS s FROM payments WHERE outlet_id=$1 AND business_date=$2 AND method='cash'", [ctx.outlet.id, bd])).rows[0].s;
  const sales = (await ctx.db.query("SELECT coalesce(sum(grand_total),0)::bigint AS s FROM invoices WHERE outlet_id=$1 AND ad_date=$2", [ctx.outlet.id, bd])).rows[0].s;
  const expected = openingCash + cash - (await cashExpenses(ctx, bd));
  const id = uuidv7();
  try {
    await ctx.db.query(`INSERT INTO day_closes (id,tenant_id,outlet_id,business_date,opening_cash,expected_cash,counted_cash,difference,sales_total,notes,closed_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [id, ctx.tenantId, ctx.outlet.id, bd, openingCash, expected, countedCash, countedCash - expected, sales, notes ?? null, ctx.userId]);
  } catch { throw bad("This day is already closed"); }
  await ctx.db.query("UPDATE outlets SET business_date=$1 WHERE id=$2", [addDays(bd, 1), ctx.outlet.id]);
  await audit(ctx, "day.closed", "outlet", ctx.outlet.id, { businessDate: bd }, { expected, countedCash, difference: countedCash - expected, nextDate: addDays(bd, 1) });
  ctx.emit("day");
  return { id, businessDate: bd, expected, counted: countedCash, difference: countedCash - expected, sales, nextDate: addDays(bd, 1) };
}

export function billingRoutes(app: FastifyInstance, env: Env) {
  const route = makeRouter(app, env);

  route("get", "/invoices", { perm: ["bill.pay", "bill.reprint", "reports.view", "bill.void"] }, async (ctx, req) => {
    const q = req.query as { q?: string; from?: string; to?: string };
    return (await ctx.db.query(`SELECT i.id,i.bill_number,i.bs_date,i.ad_date,i.buyer_name,i.grand_total,i.table_label,i.created_at,
        (SELECT coalesce(sum(amount),0)::bigint FROM credit_notes c WHERE c.invoice_id=i.id) AS credited
      FROM invoices i WHERE i.outlet_id=$1 AND ($2::text IS NULL OR i.bill_number ILIKE '%'||$2||'%' OR i.buyer_name ILIKE '%'||$2||'%' OR i.buyer_pan = $2)
        AND ($3::date IS NULL OR i.ad_date >= $3) AND ($4::date IS NULL OR i.ad_date <= $4) ORDER BY i.bill_no DESC, i.created_at DESC LIMIT 200`,
      [ctx.outlet.id, q.q || null, q.from || null, q.to || null])).rows;
  });

  /** Preview only: the real number is taken under a row lock at payment time. */
  route("get", "/billing/next-number", { perm: ["bill.pay"] }, async (ctx) => {
    const fy = fyOf(ctx.outlet.business_date);
    const last = (await ctx.db.query("SELECT last_no FROM bill_series WHERE outlet_id=$1 AND fiscal_year=$2 AND kind='invoice'", [ctx.outlet.id, fy])).rows[0]?.last_no ?? 0;
    return { number: `${ctx.outlet.code}-${fy}-${String(last + 1).padStart(6, "0")}` };
  });

  route("get", "/invoices/:id", { perm: ["bill.pay", "bill.reprint", "reports.view", "bill.void"] }, async (ctx, req) => {
    const inv = await loadInvoice(ctx, (req.params as { id: string }).id);
    if (!inv) throw notFound("Bill not found");
    const t = await tenantInfo(ctx);
    return { ...inv, tenant: { name: t.name, pan: t.pan, vat_registered: t.vat_registered } };
  });

  /** Each print is logged. The first is the original; every later one is marked "Copy of Original" with its number. */
  route("post", "/invoices/:id/print", { perm: ["bill.pay", "bill.reprint"] }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const inv = await loadInvoice(ctx, id);
    if (!inv) throw notFound("Bill not found");
    const before = inv.printCount;
    if (before > 0 && ctx.role !== "root" && ctx.role !== "owner" && ctx.role !== "manager" && ctx.role !== "cashier" && ctx.role !== "receptionist") throw bad("Only front-of-house staff can reprint");
    await ctx.db.query("INSERT INTO invoice_prints (id,tenant_id,invoice_id,printed_by) VALUES ($1,$2,$3,$4)", [uuidv7(), ctx.tenantId, id, ctx.userId]);
    const printCount = before + 1;
    const isCopy = before > 0;
    if (isCopy) await audit(ctx, "invoice.reprinted", "invoice", id, null, { printCount });
    const t = await tenantInfo(ctx);
    const text = receiptText(inv, t, inv.outlet_name, isCopy, printCount);
    if (isCopy) await ctx.db.query("INSERT INTO print_jobs (id,tenant_id,outlet_id,kind,title,body) VALUES ($1,$2,$3,'receipt',$4,$5)", [uuidv7(), ctx.tenantId, ctx.outlet.id, `Copy of ${inv.bill_number}`, text]);
    return { isCopy, printCount, text };
  });

  /** A void is a credit note: a new numbered row with a mandatory reason. The invoice itself never changes. */
  route("post", "/invoices/:id/void", { perm: "bill.void" }, async (ctx, req) => {
    const id = (req.params as { id: string }).id;
    const b = z.object({ reason: z.string().trim().min(3, "A reason is required"), amount: z.number().int().positive().optional() }).parse(req.body);
    const inv = await loadInvoice(ctx, id);
    if (!inv) throw notFound("Bill not found");
    const remaining = inv.grand_total - inv.credited;
    if (remaining <= 0) throw bad("This bill is already fully cancelled");
    const amount = b.amount ?? remaining;
    if (amount > remaining) throw bad("That is more than the bill's remaining value");
    const bd = ctx.outlet.business_date;
    const fy = fyOf(bd);
    const no = (await ctx.db.query("SELECT next_series_number($1,$2,$3,'credit_note') AS n", [ctx.tenantId, inv.outlet_id, fy])).rows[0].n as number;
    const number = `${inv.outlet_id === ctx.outlet.id ? ctx.outlet.code : "CN"}-CN-${fy}-${String(no).padStart(6, "0")}`;
    const cnId = uuidv7();
    await ctx.db.query(`INSERT INTO credit_notes (id,tenant_id,invoice_id,reason,amount,created_by,outlet_id,fiscal_year,credit_note_no,credit_note_number,bs_date,ad_date)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [cnId, ctx.tenantId, id, b.reason, amount, ctx.userId, inv.outlet_id, fy, no, number, bsOf(bd), bd]);
    // If the guest owed us on credit, the debt shrinks in proportion.
    const creditPaid = inv.payments.filter((p: any) => p.method === "credit").reduce((a: number, p: any) => a + p.amount, 0);
    if (creditPaid > 0 && inv.customer_id) {
      const back = Math.min(creditPaid, Math.round((creditPaid * amount) / inv.grand_total));
      await ctx.db.query("UPDATE customers SET credit_balance = greatest(0, credit_balance - $1) WHERE id=$2", [back, inv.customer_id]);
      await ctx.db.query("INSERT INTO credit_ledger (id,tenant_id,customer_id,delta,reason,invoice_id,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)", [uuidv7(), ctx.tenantId, inv.customer_id, -back, `Credit note ${number}`, id, ctx.userId]);
    }
    await audit(ctx, "invoice.voided", "invoice", id, { bill: inv.bill_number, total: inv.grand_total }, { creditNote: number, amount, reason: b.reason });
    ctx.emit("invoices");
    return { id: cnId, creditNoteNumber: number };
  });

  // ---------------- day close ----------------
  route("get", "/day-close", { perm: "day.close" }, async (ctx) => {
    const bd = ctx.outlet.business_date;
    const by = (await ctx.db.query("SELECT method, coalesce(sum(amount),0)::bigint AS amount, count(*)::int AS n FROM payments WHERE outlet_id=$1 AND business_date=$2 GROUP BY method ORDER BY method", [ctx.outlet.id, bd])).rows;
    const sales = (await ctx.db.query("SELECT coalesce(sum(grand_total),0)::bigint AS s, count(*)::int AS n FROM invoices WHERE outlet_id=$1 AND ad_date=$2", [ctx.outlet.id, bd])).rows[0];
    const credited = (await ctx.db.query("SELECT coalesce(sum(amount),0)::bigint AS s FROM credit_notes WHERE outlet_id=$1 AND ad_date=$2", [ctx.outlet.id, bd])).rows[0].s;
    const open = (await ctx.db.query("SELECT count(*)::int AS n FROM orders WHERE outlet_id=$1 AND status='open'", [ctx.outlet.id])).rows[0].n;
    const last = (await ctx.db.query("SELECT business_date, counted_cash, difference FROM day_closes WHERE outlet_id=$1 ORDER BY business_date DESC LIMIT 1", [ctx.outlet.id])).rows[0] ?? null;
    const history = (await ctx.db.query("SELECT d.*, u.name AS closed_by_name FROM day_closes d LEFT JOIN users u ON u.id=d.closed_by WHERE d.outlet_id=$1 ORDER BY d.business_date DESC LIMIT 14", [ctx.outlet.id])).rows;
    const cash = by.find((p: any) => p.method === "cash")?.amount ?? 0;
    return { businessDate: bd, bs: bsOf(bd), bills: sales.n, sales: sales.s, credited, byMethod: by, cashSales: cash, cashExpenses: await cashExpenses(ctx, bd), openOrders: open, last, history, hotel: ctx.outlet.hotel_enabled };
  });
  route("post", "/day-close", { perm: "day.close" }, async (ctx, req) => {
    const b = z.object({ countedCash: z.number().int().min(0), openingCash: z.number().int().min(0).default(0), notes: z.string().optional() }).parse(req.body);
    if (ctx.outlet.hotel_enabled) throw bad("This outlet has a hotel: close the day with Night audit");
    return closeDay(ctx, b.countedCash, b.openingCash, b.notes);
  });
}

export { adDate };
