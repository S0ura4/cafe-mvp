import { groupLines } from "@app/shared";
import { calculateBill, formatNpr, type BillInput, type BillResult } from "@app/billing";
import { adToBs, fiscalYearLabel, formatBs } from "@app/calendar";
import { uuidv7 } from "@app/shared";
import { audit, bad, type Ctx } from "../framework.js";

export interface BillLine {
  id: string; description: string; qty: number; unitPrice: number;
  priceIncludesTax: boolean; vatable: boolean; serviceChargeable: boolean;
  menuItemId?: string | null; kind?: string; discount?: number;
}
export interface PayIn { method: "cash" | "card" | "fonepay" | "esewa_khalti" | "credit" | "deposit"; amount: number; reference?: string }
export type Discount = { kind: "amount" | "percent"; value: number } | null;

export const adDate = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y!, m! - 1, d!); };
export const addDays = (s: string, n: number) => { const d = adDate(s); d.setDate(d.getDate() + n); return ymd(d); };
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const bsOf = (s: string) => formatBs(adToBs(adDate(s)));
export const fyOf = (s: string) => fiscalYearLabel(adToBs(adDate(s)));

export function computeBill(ctx: Ctx, lines: BillLine[], discount: Discount, vatRegistered: boolean): BillResult {
  const input: BillInput = {
    lines: lines.map((l) => ({ id: l.id, qty: l.qty, unitPrice: l.unitPrice, priceIncludesTax: l.priceIncludesTax, vatable: l.vatable, serviceChargeable: l.serviceChargeable, lineDiscount: l.discount ?? 0 })),
    serviceChargeBp: ctx.outlet.service_charge_bp, vatBp: ctx.outlet.vat_bp, vatRegistered,
    billDiscount: discount && discount.value > 0 ? (discount.kind === "percent" ? { kind: "percent", bp: discount.value } : { kind: "amount", amount: discount.value }) : undefined,
  };
  try { return calculateBill(input); } catch (e) { throw bad((e as Error).message); }
}

export async function tenantInfo(ctx: Ctx) {
  return (await ctx.db.query("SELECT * FROM tenants LIMIT 1")).rows[0];
}

export interface IssueParams {
  source: "order" | "folio"; sourceId: string; lines: BillLine[]; discount?: Discount;
  buyerName?: string | null; buyerPan?: string | null; customerId?: string | null;
  payments: PayIn[]; tableLabel?: string | null; exchangeRate?: number | null; usdTotal?: number | null;
}

export async function issueInvoice(ctx: Ctx, p: IssueParams) {
  if (!p.lines.length) throw bad("Nothing to bill");
  if (p.buyerPan && !/^\d{9}$/.test(p.buyerPan)) throw bad("Buyer PAN must be 9 digits");
  const tenant = await tenantInfo(ctx);
  const calc = computeBill(ctx, p.lines, p.discount ?? null, tenant.vat_registered);
  const paid = p.payments.reduce((a, x) => a + x.amount, 0);
  if (p.payments.some((x) => !Number.isInteger(x.amount) || x.amount <= 0)) throw bad("Payment amounts must be positive");
  if (paid !== calc.grandTotal) throw bad(`Payments (${formatNpr(paid)}) must equal the total (${formatNpr(calc.grandTotal)})`);
  if (p.payments.some((x) => x.method === "credit") && !p.customerId) throw bad("Pick a customer for credit");

  const bd = ctx.outlet.business_date;
  const fy = fyOf(bd);
  const no = (await ctx.db.query("SELECT next_series_number($1,$2,$3,'invoice') AS n", [ctx.tenantId, ctx.outlet.id, fy])).rows[0].n as number;
  const billNumber = `${ctx.outlet.code}-${fy}-${String(no).padStart(6, "0")}`;
  const id = uuidv7();
  await ctx.db.query(
    `INSERT INTO invoices (id,tenant_id,outlet_id,fiscal_year,bill_no,bill_number,bs_date,ad_date,buyer_name,buyer_pan,
       gross_total,discount_total,net_total,service_charge,vat,rounding_adjustment,grand_total,created_by,customer_id,source,source_id,
       service_charge_bp,vat_bp,vat_registered,exchange_rate,usd_total,table_label)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)`,
    [id, ctx.tenantId, ctx.outlet.id, fy, no, billNumber, bsOf(bd), bd, p.buyerName ?? null, p.buyerPan ?? null,
      calc.grossTotal, calc.discountTotal, calc.netTotal, calc.serviceCharge, calc.vat, calc.roundingAdjustment, calc.grandTotal, ctx.userId,
      p.customerId ?? null, p.source, p.sourceId, ctx.outlet.service_charge_bp, tenant.vat_registered ? ctx.outlet.vat_bp : 0,
      tenant.vat_registered, p.exchangeRate ?? null, p.usdTotal ?? null, p.tableLabel ?? null],
  );
  for (const [i, l] of p.lines.entries()) {
    const r = calc.lines[i]!;
    await ctx.db.query(
      `INSERT INTO invoice_lines (id,tenant_id,invoice_id,description,qty,unit_price,discount,net,service_charge,vat,total,menu_item_id,kind,sort)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [uuidv7(), ctx.tenantId, id, l.description, l.qty, l.unitPrice, r.discount, r.net, r.serviceCharge, r.vat, r.total, l.menuItemId ?? null, l.kind ?? "item", i],
    );
  }
  for (const pay of p.payments) {
    await ctx.db.query(
      "INSERT INTO payments (id,tenant_id,outlet_id,invoice_id,method,amount,reference,business_date,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [uuidv7(), ctx.tenantId, ctx.outlet.id, id, pay.method, pay.amount, pay.reference ?? null, bd, ctx.userId]);
    if (pay.method === "credit") {
      await ctx.db.query("UPDATE customers SET credit_balance = credit_balance + $1 WHERE id=$2", [pay.amount, p.customerId]);
      await ctx.db.query("INSERT INTO credit_ledger (id,tenant_id,customer_id,delta,reason,invoice_id,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [uuidv7(), ctx.tenantId, p.customerId, pay.amount, `Bill ${billNumber}`, id, ctx.userId]);
    }
  }
  await audit(ctx, "invoice.issued", "invoice", id, null, { billNumber, total: calc.grandTotal, payments: p.payments });
  const invoice = await loadInvoice(ctx, id);
  await ctx.db.query("INSERT INTO print_jobs (id,tenant_id,outlet_id,kind,title,body) VALUES ($1,$2,$3,'receipt',$4,$5)",
    [uuidv7(), ctx.tenantId, ctx.outlet.id, `Bill ${billNumber}`, receiptText(invoice, tenant, ctx.outlet.name, false, 0)]);
  ctx.emit("invoices");
  return { id, billNumber, calc };
}

export async function loadInvoice(ctx: Ctx, id: string) {
  const inv = (await ctx.db.query(`SELECT i.*, o.name AS outlet_name, o.address AS outlet_address, u.name AS cashier
      FROM invoices i JOIN outlets o ON o.id=i.outlet_id LEFT JOIN users u ON u.id=i.created_by WHERE i.id=$1`, [id])).rows[0];
  if (!inv) return null;
  const [lines, pays, cns, prints] = await Promise.all([
    ctx.db.query("SELECT * FROM invoice_lines WHERE invoice_id=$1 ORDER BY sort", [id]),
    ctx.db.query("SELECT method, amount, reference FROM payments WHERE invoice_id=$1 ORDER BY created_at", [id]),
    ctx.db.query("SELECT cn.*, u.name AS by_name FROM credit_notes cn LEFT JOIN users u ON u.id=cn.created_by WHERE invoice_id=$1 ORDER BY created_at", [id]),
    ctx.db.query("SELECT count(*)::int AS n FROM invoice_prints WHERE invoice_id=$1", [id]),
  ]);
  const credited = cns.rows.reduce((a: number, c: { amount: number }) => a + c.amount, 0);
  return { ...inv, lines: lines.rows, payments: pays.rows, creditNotes: cns.rows, printCount: prints.rows[0].n as number,
    credited, status: credited >= inv.grand_total ? "cancelled" : credited > 0 ? "part_credited" : "active" };
}

const METHOD_LABEL: Record<string, string> = { cash: "Cash", card: "Card", fonepay: "Fonepay QR", esewa_khalti: "eSewa / Khalti", credit: "Customer credit", deposit: "Advance deposit", room: "Room" };
export const methodLabel = (m: string) => METHOD_LABEL[m] ?? m;

export function receiptText(inv: any, tenant: any, outletName: string, isCopy: boolean, printCount: number, width = 42): string {
  const line = "-".repeat(width);
  const center = (s: string) => " ".repeat(Math.max(0, Math.floor((width - s.length) / 2))) + s;
  const two = (a: string, b: string) => a + " ".repeat(Math.max(1, width - a.length - b.length)) + b;
  const out: string[] = [center(tenant.name), center(outletName)];
  if (tenant.pan) out.push(center(`${tenant.vat_registered ? "VAT" : "PAN"} No: ${tenant.pan}`));
  out.push(center(inv.vat_registered ? "TAX INVOICE" : "INVOICE"));
  if (isCopy) out.push(center(`*** COPY OF ORIGINAL (print #${printCount}) ***`));
  out.push(line, two("Bill no:", inv.bill_number), two("Date:", `${inv.bs_date} BS`), two("", `${typeof inv.ad_date === "string" ? inv.ad_date : ymd(inv.ad_date)} AD`));
  if (inv.table_label) out.push(two("Table:", inv.table_label));
  if (inv.buyer_name) out.push(two("Buyer:", inv.buyer_name));
  if (inv.buyer_pan) out.push(two("Buyer PAN:", inv.buyer_pan));
  out.push(line);
  for (const l of groupLines<any>(inv.lines, (x) => `${x.description}|${x.unit_price}`)) {
    out.push(`${l.qty} x ${l.description}`.slice(0, width));
    out.push(two(`   @ ${formatNpr(l.unit_price)}`, formatNpr(l.qty * l.unit_price)));
  }
  out.push(line, two("Subtotal", formatNpr(inv.gross_total)));
  if (inv.discount_total > 0) out.push(two("Discount", "-" + formatNpr(inv.discount_total)));
  if (inv.service_charge > 0) out.push(two(`Service charge ${inv.service_charge_bp / 100}%`, formatNpr(inv.service_charge)));
  if (inv.vat_registered) out.push(two(`VAT ${inv.vat_bp / 100}%`, formatNpr(inv.vat)));
  out.push(two("TOTAL (Rs.)", formatNpr(inv.grand_total)), line);
  for (const p of inv.payments ?? []) out.push(two(methodLabel(p.method), formatNpr(p.amount)));
  out.push(line, center("Thank you!"));
  return out.join("\n");
}
