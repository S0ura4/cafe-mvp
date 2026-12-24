import type { FastifyInstance } from "fastify";
import { makeRouter, type Ctx, type Env } from "../framework.js";
import { addDays } from "../lib/invoice.js";

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const rupees = (p: number) => (p / 100).toFixed(2);

function range(ctx: Ctx) {
  const q = ctx.req.query as { from?: string; to?: string; format?: string };
  const to = q.to || ctx.outlet.business_date;
  const from = q.from || addDays(to, -6);
  return { from, to, csv: q.format === "csv" };
}
const scope = (ctx: Ctx) => (ctx.allOutlets ? null : ctx.outlet.id);

/** Return rows, or a CSV download if ?format=csv (opens directly in Excel). */
function out(ctx: Ctx, name: string, cols: { key: string; label: string; money?: boolean }[], rows: any[], extra: object = {}) {
  if (range(ctx).csv) {
    ctx.reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${name}.csv"`);
    return "\ufeff" + [cols.map((c) => csvCell(c.label)).join(","), ...rows.map((r) => cols.map((c) => csvCell(c.money ? rupees(r[c.key] ?? 0) : r[c.key])).join(","))].join("\r\n");
  }
  return { cols, rows, ...extra };
}

export function reportRoutes(app: FastifyInstance, env: Env) {
  const route = makeRouter(app, env);
  const P = { perm: "reports.view" as const, allowOutletAll: true };

  route("get", "/reports/daily", P, async (ctx) => {
    const { from, to } = range(ctx);
    const rows = (await ctx.db.query(`SELECT i.ad_date AS date, min(i.bs_date) AS bs_date, count(*)::int AS bills, sum(i.gross_total)::bigint AS gross, sum(i.discount_total)::bigint AS discount,
        sum(i.net_total)::bigint AS net, sum(i.service_charge)::bigint AS service_charge, sum(i.vat)::bigint AS vat, sum(i.grand_total)::bigint AS total,
        coalesce((SELECT sum(c.amount) FROM credit_notes c WHERE c.ad_date = i.ad_date AND ($1::uuid IS NULL OR c.outlet_id=$1)),0)::bigint AS credited
      FROM invoices i WHERE ($1::uuid IS NULL OR i.outlet_id=$1) AND i.ad_date BETWEEN $2 AND $3 GROUP BY i.ad_date ORDER BY i.ad_date DESC`, [scope(ctx), from, to])).rows;
    return out(ctx, "daily-sales", [
      { key: "date", label: "Date (AD)" }, { key: "bs_date", label: "Date (BS)" }, { key: "bills", label: "Bills" }, { key: "gross", label: "Gross", money: true }, { key: "discount", label: "Discount", money: true },
      { key: "net", label: "Net", money: true }, { key: "service_charge", label: "Service charge", money: true }, { key: "vat", label: "VAT", money: true }, { key: "total", label: "Total", money: true }, { key: "credited", label: "Credit notes", money: true },
    ], rows, { from, to });
  });

  route("get", "/reports/items", P, async (ctx) => {
    const { from, to } = range(ctx);
    const rows = (await ctx.db.query(`SELECT l.description AS item, sum(l.qty)::int AS sold, sum(l.net)::bigint AS net, sum(l.total)::bigint AS total
      FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id WHERE ($1::uuid IS NULL OR i.outlet_id=$1) AND i.ad_date BETWEEN $2 AND $3 AND l.kind='item'
        AND NOT EXISTS (SELECT 1 FROM credit_notes c WHERE c.invoice_id=i.id GROUP BY c.invoice_id HAVING sum(c.amount) >= i.grand_total)
      GROUP BY l.description ORDER BY total DESC LIMIT 200`, [scope(ctx), from, to])).rows;
    return out(ctx, "sales-by-item", [{ key: "item", label: "Item" }, { key: "sold", label: "Sold" }, { key: "net", label: "Net sales", money: true }, { key: "total", label: "Sales incl. tax", money: true }], rows, { from, to });
  });

  route("get", "/reports/staff", P, async (ctx) => {
    const { from, to } = range(ctx);
    const rows = (await ctx.db.query(`SELECT coalesce(w.name, c.name) AS staff, count(*)::int AS bills, sum(i.grand_total)::bigint AS total
      FROM invoices i LEFT JOIN orders o ON i.source='order' AND o.id=i.source_id LEFT JOIN users w ON w.id=o.waiter_id LEFT JOIN users c ON c.id=i.created_by
      WHERE ($1::uuid IS NULL OR i.outlet_id=$1) AND i.ad_date BETWEEN $2 AND $3 GROUP BY 1 ORDER BY total DESC`, [scope(ctx), from, to])).rows;
    return out(ctx, "sales-by-staff", [{ key: "staff", label: "Staff" }, { key: "bills", label: "Bills" }, { key: "total", label: "Sales", money: true }], rows, { from, to });
  });

  route("get", "/reports/payments", P, async (ctx) => {
    const { from, to } = range(ctx);
    const rows = (await ctx.db.query(`SELECT method, count(*)::int AS bills, sum(amount)::bigint AS amount FROM payments p
      WHERE ($1::uuid IS NULL OR p.outlet_id=$1) AND p.business_date BETWEEN $2 AND $3 GROUP BY method ORDER BY amount DESC`, [scope(ctx), from, to])).rows;
    return out(ctx, "payments", [{ key: "method", label: "Method" }, { key: "bills", label: "Payments" }, { key: "amount", label: "Amount", money: true }], rows, { from, to });
  });

  /** IRD sales register: one row per bill, credit notes as negative rows. */
  route("get", "/reports/sales-register", P, async (ctx) => {
    const { from, to } = range(ctx);
    const inv = (await ctx.db.query(`SELECT i.bs_date, i.ad_date, i.bill_number, coalesce(i.buyer_name,'') AS buyer, coalesce(i.buyer_pan,'') AS pan,
        i.grand_total AS total, (i.net_total + i.service_charge) AS taxable, i.vat, i.created_at, 'Active' AS status
      FROM invoices i WHERE ($1::uuid IS NULL OR i.outlet_id=$1) AND i.ad_date BETWEEN $2 AND $3`, [scope(ctx), from, to])).rows;
    const cns = (await ctx.db.query(`SELECT c.bs_date, c.ad_date, c.credit_note_number AS bill_number, coalesce(i.buyer_name,'') AS buyer, coalesce(i.buyer_pan,'') AS pan,
        -c.amount AS total, -(round(c.amount::numeric * (i.net_total + i.service_charge) / i.grand_total))::bigint AS taxable,
        -(round(c.amount::numeric * i.vat / i.grand_total))::bigint AS vat, c.created_at, 'Credit note: ' || c.reason AS status
      FROM credit_notes c JOIN invoices i ON i.id=c.invoice_id WHERE ($1::uuid IS NULL OR c.outlet_id=$1) AND c.ad_date BETWEEN $2 AND $3`, [scope(ctx), from, to])).rows;
    const rows = [...inv.map((r: any) => ({ ...r, k: 0 })), ...cns.map((r: any) => ({ ...r, k: 1 }))].sort((a, b) => (a.ad_date < b.ad_date ? -1 : a.ad_date > b.ad_date ? 1 : a.k - b.k || (a.bill_number < b.bill_number ? -1 : a.bill_number > b.bill_number ? 1 : 0)));
    return out(ctx, "sales-register", [{ key: "bs_date", label: "Date (BS)" }, { key: "ad_date", label: "Date (AD)" }, { key: "bill_number", label: "Bill no." }, { key: "buyer", label: "Buyer" }, { key: "pan", label: "Buyer PAN" },
      { key: "total", label: "Total sales", money: true }, { key: "taxable", label: "Taxable amount", money: true }, { key: "vat", label: "VAT", money: true }, { key: "status", label: "Status" }], rows, { from, to });
  });

  route("get", "/reports/vat-summary", P, async (ctx) => {
    const { from, to } = range(ctx);
    const r = (await ctx.db.query(`SELECT count(*)::int AS bills, coalesce(sum(net_total),0)::bigint AS net, coalesce(sum(service_charge),0)::bigint AS service_charge,
        coalesce(sum(vat),0)::bigint AS vat, coalesce(sum(grand_total),0)::bigint AS total FROM invoices i WHERE ($1::uuid IS NULL OR i.outlet_id=$1) AND i.ad_date BETWEEN $2 AND $3`, [scope(ctx), from, to])).rows[0];
    const cn = (await ctx.db.query(`SELECT coalesce(sum(round(c.amount::numeric * i.vat / i.grand_total)),0)::bigint AS vat, coalesce(sum(c.amount),0)::bigint AS total
      FROM credit_notes c JOIN invoices i ON i.id=c.invoice_id WHERE ($1::uuid IS NULL OR c.outlet_id=$1) AND c.ad_date BETWEEN $2 AND $3`, [scope(ctx), from, to])).rows[0];
    const rows = [
      { line: "Taxable sales (net + service charge)", amount: r.net + r.service_charge },
      { line: "VAT charged", amount: r.vat },
      { line: "Less: VAT on credit notes", amount: -cn.vat },
      { line: "Net VAT payable", amount: r.vat - cn.vat },
      { line: "Total sales incl. tax", amount: r.total },
      { line: "Less: credit notes", amount: -cn.total },
    ];
    return out(ctx, "vat-summary", [{ key: "line", label: "Line" }, { key: "amount", label: "Amount (Rs.)", money: true }], rows, { from, to, bills: r.bills });
  });

  /** Cancelled-bills report required by the e-billing rules: credit notes and cancelled order items, each with a reason. */
  route("get", "/reports/cancelled", P, async (ctx) => {
    const { from, to } = range(ctx);
    const cns = (await ctx.db.query(`SELECT c.ad_date AS date, 'Credit note' AS kind, c.credit_note_number AS ref, i.bill_number AS against, c.amount, c.reason, u.name AS by FROM credit_notes c
      JOIN invoices i ON i.id=c.invoice_id LEFT JOIN users u ON u.id=c.created_by WHERE ($1::uuid IS NULL OR c.outlet_id=$1) AND c.ad_date BETWEEN $2 AND $3`, [scope(ctx), from, to])).rows;
    const lines = (await ctx.db.query(`SELECT o.business_date AS date, 'Cancelled item' AS kind, o.order_no AS ref, l.qty || ' x ' || l.name AS against, (l.qty * l.unit_price)::bigint AS amount, l.cancel_reason AS reason, u.name AS by
      FROM order_lines l JOIN orders o ON o.id=l.order_id LEFT JOIN users u ON u.id=l.cancelled_by WHERE l.status='cancelled' AND ($1::uuid IS NULL OR o.outlet_id=$1) AND o.business_date BETWEEN $2 AND $3`, [scope(ctx), from, to])).rows;
    const rows = [...cns, ...lines].sort((a, b) => (a.date < b.date ? 1 : -1));
    return out(ctx, "cancelled-bills", [{ key: "date", label: "Date" }, { key: "kind", label: "Type" }, { key: "ref", label: "Reference" }, { key: "against", label: "Against" }, { key: "amount", label: "Amount", money: true }, { key: "reason", label: "Reason" }, { key: "by", label: "By" }], rows, { from, to });
  });

  // ---------------- owner dashboard ----------------
  route("get", "/dashboard", P, async (ctx) => {
    const sc = scope(ctx);
    const date = ctx.outlet.business_date;
    const lastWeek = addDays(date, -7);
    const day = async (d: string) => (await ctx.db.query(`SELECT count(*)::int AS bills, coalesce(sum(grand_total),0)::bigint AS total, coalesce(sum(vat),0)::bigint AS vat
      FROM invoices WHERE ($1::uuid IS NULL OR outlet_id=$1) AND ad_date=$2`, [sc, d])).rows[0];
    const [today, prev] = [await day(date), await day(lastWeek)];
    const credited = (await ctx.db.query("SELECT coalesce(sum(amount),0)::bigint AS s FROM credit_notes WHERE ($1::uuid IS NULL OR outlet_id=$1) AND ad_date=$2", [sc, date])).rows[0].s;

    const spent = (await ctx.db.query("SELECT coalesce(sum(amount),0)::bigint AS s FROM expenses WHERE ($1::uuid IS NULL OR outlet_id=$1) AND business_date=$2 AND voided_at IS NULL", [sc, date])).rows[0].s;

    const rooms = (await ctx.db.query(`SELECT count(*) FILTER (WHERE hk_status <> 'out_of_order')::int AS total FROM rooms WHERE ($1::uuid IS NULL OR outlet_id=$1)`, [sc])).rows[0].total as number;
    const occ = (await ctx.db.query(`SELECT count(*)::int AS n FROM reservations WHERE ($1::uuid IS NULL OR outlet_id=$1) AND status='in_house' AND check_in <= $2 AND check_out > $2`, [sc, date])).rows[0].n as number;

    const hourRows = (await ctx.db.query(`SELECT extract(hour FROM created_at AT TIME ZONE 'Asia/Kathmandu')::int AS h, sum(grand_total)::bigint AS total FROM invoices
      WHERE ($1::uuid IS NULL OR outlet_id=$1) AND ad_date=$2 GROUP BY 1`, [sc, date])).rows;
    const hours = Array.from({ length: 14 }, (_, i) => ({ hour: 8 + i, total: Number(hourRows.find((r: any) => r.h === 8 + i)?.total ?? 0) }));

    const topItems = (await ctx.db.query(`SELECT l.description AS item, sum(l.qty)::int AS sold, sum(l.total)::bigint AS total FROM invoice_lines l JOIN invoices i ON i.id=l.invoice_id
      WHERE ($1::uuid IS NULL OR i.outlet_id=$1) AND i.ad_date=$2 AND l.kind='item' GROUP BY 1 ORDER BY total DESC LIMIT 5`, [sc, date])).rows;
    const payments = (await ctx.db.query(`SELECT method, count(*)::int AS bills, sum(amount)::bigint AS amount FROM payments WHERE ($1::uuid IS NULL OR outlet_id=$1) AND business_date=$2 GROUP BY 1 ORDER BY amount DESC`, [sc, date])).rows;
    const roomCharges = (await ctx.db.query(`SELECT count(DISTINCT source_order_id)::int AS bills, coalesce(sum(qty * unit_price - discount),0)::bigint AS amount FROM folio_lines
      WHERE kind='restaurant' AND business_date=$1 AND reverses_id IS NULL`, [date])).rows[0];

    // Needs attention
    const attention: { tone: "warn" | "good"; title: string; text: string }[] = [];
    const voids = (await ctx.db.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE (after->>'approvedBy') IS NOT NULL AND (after->>'approvedBy') <> (SELECT name FROM users WHERE id=a.user_id))::int AS approved
      FROM audit_log a WHERE a.action='order.line_cancelled' AND (a.at AT TIME ZONE 'Asia/Kathmandu')::date = $1::date AND (before->>'value')::bigint > $2`, [date, ctx.outlet.void_limit])).rows[0];
    if (voids.n) attention.push({ tone: "warn", title: `${voids.n} void${voids.n > 1 ? "s" : ""} over ${rupeesInt(ctx.outlet.void_limit)}`, text: `${voids.approved} approved by a manager` });
    const low = (await ctx.db.query("SELECT name, qty FROM stock_items WHERE ($1::uuid IS NULL OR outlet_id=$1) AND qty <= low_threshold ORDER BY qty LIMIT 6", [sc])).rows;
    if (low.length) attention.push({ tone: "warn", title: "Low stock:", text: low.map((s: any) => `${s.name} (${s.qty} left)`).join(", ") });
    const dep = (await ctx.db.query(`SELECT count(*)::int AS n FROM reservations WHERE ($1::uuid IS NULL OR outlet_id=$1) AND status='confirmed' AND deposit_paid < deposit_required AND check_in <= $2::date + 2 AND check_in >= $2`, [sc, date])).rows[0].n;
    if (dep) attention.push({ tone: "warn", title: `${dep} unpaid deposit${dep > 1 ? "s" : ""}`, text: "arrivals in the next 2 days" });
    const dc = (await ctx.db.query(`SELECT business_date, difference FROM day_closes WHERE ($1::uuid IS NULL OR outlet_id=$1) ORDER BY business_date DESC, closed_at DESC LIMIT 1`, [sc])).rows[0];
    if (dc) attention.push({ tone: "good", title: "Day closed " + (dc.business_date === addDays(date, -1) ? "yesterday" : dc.business_date), text: Math.abs(dc.difference) <= 2000 ? `cash matched within ${rupeesInt(Math.max(Math.abs(dc.difference), 100))}` : `cash was ${dc.difference > 0 ? "over" : "short"} by ${rupeesInt(Math.abs(dc.difference))}` });
    const sub = (await ctx.db.query("SELECT trial_ends_at, paid_until FROM tenants LIMIT 1")).rows[0];
    const until = [sub?.trial_ends_at, sub?.paid_until].filter(Boolean).sort().pop();
    if (until && Date.parse(until) - Date.parse(date) < 7 * 86400000) attention.push({ tone: "warn", title: "Subscription", text: `renews by ${until}` });

    const peak = hours.reduce((a, b) => (b.total > a.total ? b : a), hours[0]!);
    const dinner = hours.filter((h) => h.hour >= 18 && h.hour <= 20).reduce((a, h) => a + h.total, 0);
    const sum = hours.reduce((a, h) => a + h.total, 0);
    return {
      date, outlets: ctx.allOutlets ? "all" : ctx.outlet.name,
      kpi: { sales: today.total - credited, bills: today.bills, avg: today.bills ? Math.round(today.total / today.bills) : 0, vat: today.vat, expenses: spent, leftOver: today.total - credited - spent,
        prevSales: prev.total, prevBills: prev.bills, occupancy: rooms ? occ / rooms : null, occupied: occ, rooms },
      hours, peakHour: peak.total ? peak.hour : null, dinnerShare: sum ? dinner / sum : 0,
      topItems, payments, roomCharges, attention,
    };
  });
}
const rupeesInt = (p: number) => `Rs. ${Math.round(p / 100).toLocaleString("en-IN")}`;
