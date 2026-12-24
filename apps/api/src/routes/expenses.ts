import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@app/shared";
import { audit, bad, makeRouter, notFound, type Ctx, type Env } from "../framework.js";
import { addDays, bsOf } from "../lib/invoice.js";

/** Cash taken out of the drawer for expenses on one business day. */
export async function cashExpenses(ctx: Ctx, date: string): Promise<number> {
  return (await ctx.db.query("SELECT coalesce(sum(amount),0)::bigint AS s FROM expenses WHERE outlet_id=$1 AND business_date=$2 AND paid_from='cash' AND voided_at IS NULL", [ctx.outlet.id, date])).rows[0].s;
}

export function expenseRoutes(app: FastifyInstance, env: Env) {
  const route = makeRouter(app, env);
  const P = { perm: "day.close" as const };

  /** One day's entries, plus sales minus expenses for each of the last 30 days. */
  route("get", "/expenses", P, async (ctx, req) => {
    const today = ctx.outlet.business_date;
    const date = z.string().date().catch(today).parse((req.query as { date?: string }).date);
    const rows = (await ctx.db.query(`SELECT e.id, e.amount, e.category, e.note, e.paid_from, e.business_date, e.created_by, u.name AS by, e.voided_at IS NOT NULL AS voided
      FROM expenses e LEFT JOIN users u ON u.id=e.created_by WHERE e.outlet_id=$1 AND e.business_date=$2 ORDER BY e.created_at DESC`, [ctx.outlet.id, date])).rows;
    const days = (await ctx.db.query(`SELECT date, sum(sales)::bigint AS sales, sum(spent)::bigint AS expenses, (sum(sales) - sum(spent))::bigint AS left_over FROM (
        SELECT ad_date AS date, grand_total AS sales, 0 AS spent FROM invoices WHERE outlet_id=$1 AND ad_date BETWEEN $2 AND $3
        UNION ALL SELECT ad_date, -amount, 0 FROM credit_notes WHERE outlet_id=$1 AND ad_date BETWEEN $2 AND $3
        UNION ALL SELECT business_date, 0, amount FROM expenses WHERE outlet_id=$1 AND business_date BETWEEN $2 AND $3 AND voided_at IS NULL
      ) t GROUP BY date ORDER BY date DESC`, [ctx.outlet.id, addDays(today, -29), today])).rows;
    return { today, date, bs: bsOf(date), rows, days };
  });

  route("post", "/expenses", P, async (ctx, req) => {
    const b = z.object({
      amount: z.number().int().positive(), category: z.string().trim().min(1).max(40), note: z.string().trim().max(200).optional(),
      paidFrom: z.enum(["cash", "other"]).default("cash"), date: z.string().date().optional(),
    }).parse(req.body);
    const today = ctx.outlet.business_date;
    const date = b.date ?? today;
    if (date > today) throw bad("The date cannot be in the future");
    // a closed day's drawer has already been counted, so only money from elsewhere may be added to it
    if (b.paidFrom === "cash" && date !== today) throw bad("Cash from the drawer can only be entered for the open day");
    const id = uuidv7();
    await ctx.db.query("INSERT INTO expenses (id,tenant_id,outlet_id,business_date,amount,category,note,paid_from,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [id, ctx.tenantId, ctx.outlet.id, date, b.amount, b.category, b.note || null, b.paidFrom, ctx.userId]);
    await audit(ctx, "expense.added", "expense", id, null, { date, ...b });
    ctx.emit("day");
    return { id };
  });

  route("post", "/expenses/:id/void", P, async (ctx, req) => {
    const { id } = req.params as { id: string };
    const e = (await ctx.db.query("SELECT * FROM expenses WHERE id=$1 AND outlet_id=$2 AND voided_at IS NULL FOR UPDATE", [id, ctx.outlet.id])).rows[0];
    if (!e) throw notFound("Expense not found");
    const boss = ctx.role === "owner" || ctx.role === "manager" || ctx.role === "root";
    if (!boss && e.created_by !== ctx.userId) throw bad("Only the owner or a manager can remove someone else's entry");
    if (e.paid_from === "cash" && e.business_date !== ctx.outlet.business_date) throw bad("That day is closed, its cash entries are locked");
    await ctx.db.query("UPDATE expenses SET voided_at=now(), voided_by=$2 WHERE id=$1", [id, ctx.userId]);
    await audit(ctx, "expense.voided", "expense", id, { amount: e.amount, category: e.category, date: e.business_date }, null);
    ctx.emit("day");
    return { ok: true };
  });
}
