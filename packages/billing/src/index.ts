/**
 * Shared billing engine (backlog C5). Pure functions, integer money only.
 *
 * Conventions
 *  - Money is an integer number of paisa (1 NPR = 100 paisa). Never floats.
 *  - Rates are basis points: 1300 = 13.00 %.
 *  - Order of calculation (product spec, "Tax and charges"):
 *      net  = line amounts - discounts
 *      service charge = rate x net            (before VAT)
 *      VAT  = rate x (net + service charge)   (VAT applies on top of service charge)
 *  - Rounding is half-up, applied ONCE per invoice component (not per line), so
 *    the invoice totals are independent of line order. Per-line figures are
 *    allocated with the largest-remainder method so they always sum to the
 *    invoice figure exactly (needed for credit notes and the sales register).
 *
 * ASSUMPTIONS to confirm with the tax consultant (backlog F3/C5):
 *  1. Rounding per invoice component vs per line.
 *  2. Tax-inclusive prices include BOTH service charge and VAT.
 *  3. Service charge is itself subject to VAT.
 *  4. Optional rounding of the grand total to whole rupees is shown as a
 *     separate `roundingAdjustment`, never hidden in a tax figure.
 */

export type Paisa = number;
export type Bp = number;

export interface LineInput {
  /** Caller-supplied id so results can be matched back to lines. */
  id: string;
  /** Whole units. (Weighed goods are out of scope for the MVP.) */
  qty: number;
  /** Price of one unit in paisa, as entered on the menu. */
  unitPrice: Paisa;
  /** Does `unitPrice` already include service charge and VAT? */
  priceIncludesTax?: boolean;
  /** Fixed discount on this line, in paisa. */
  lineDiscount?: Paisa;
  /** Default true. */
  serviceChargeable?: boolean;
  /** Default true. Ignored for non-VAT businesses. */
  vatable?: boolean;
}

export type BillDiscount =
  | { kind: "amount"; amount: Paisa }
  | { kind: "percent"; bp: Bp };

export interface BillInput {
  lines: LineInput[];
  billDiscount?: BillDiscount;
  /** e.g. 1000 for 10 %. 0 = none. */
  serviceChargeBp: Bp;
  /** e.g. 1300. Ignored when `vatRegistered` is false. */
  vatBp: Bp;
  /** false => PAN-only business: no VAT is charged or extracted. */
  vatRegistered: boolean;
  /** Round the grand total to the nearest whole rupee. */
  roundToRupee?: boolean;
}

export interface LineResult {
  id: string;
  gross: Paisa; // qty x unitPrice, as entered
  discount: Paisa; // line discount + allocated bill discount
  net: Paisa; // amount before service charge and VAT
  serviceCharge: Paisa;
  vat: Paisa;
  total: Paisa; // net + serviceCharge + vat
}

export interface BillResult {
  lines: LineResult[];
  grossTotal: Paisa;
  discountTotal: Paisa;
  netTotal: Paisa;
  serviceCharge: Paisa;
  /** Amount VAT was charged on (net vatable + service charge). */
  vatableAmount: Paisa;
  vat: Paisa;
  roundingAdjustment: Paisa;
  grandTotal: Paisa;
}

export class BillingError extends Error {}

const BP = 10_000;

/** Half-up integer division for non-negative numerators. */
export function divRound(num: number, den: number): number {
  if (den <= 0 || num < 0) throw new BillingError("divRound needs num>=0, den>0");
  return Math.floor((2 * num + den) / (2 * den));
}

/**
 * round(a * b / c), half-up, computed in BigInt so the product cannot lose
 * precision (a bill in the millions of rupees times a weight overflows 2^53).
 */
export function mulDivRound(a: number, b: number, c: number): number {
  if (a < 0 || b < 0 || c <= 0) throw new BillingError("mulDivRound needs a,b>=0, c>0");
  const A = BigInt(a), B = BigInt(b), C = BigInt(c);
  return Number((2n * A * B + C) / (2n * C));
}

function assertInt(v: number, what: string, min = 0): void {
  if (!Number.isSafeInteger(v) || v < min) {
    throw new BillingError(`${what} must be an integer >= ${min}, got ${v}`);
  }
}

/**
 * Split `total` across `weights` so parts are proportional and sum to `total`
 * exactly (largest remainder; ties go to the smaller key, then the earlier item, so results do not depend on line order).
 */
export function allocate(total: Paisa, weights: number[], keys?: string[]): Paisa[] {
  assertInt(total, "allocate total");
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total === 0 || sum === 0) return weights.map(() => 0);
  const T = BigInt(total), S = BigInt(sum);
  const parts = weights.map((w) => Number((T * BigInt(w)) / S));
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = weights
    .map((w, i) => ({ i, rem: (T * BigInt(w)) % S }))
    .sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : 0) || (keys ? (keys[a.i]! < keys[b.i]! ? -1 : keys[a.i]! > keys[b.i]! ? 1 : 0) : 0) || a.i - b.i);
  for (let k = 0; left > 0; k++, left--) parts[order[k]!.i]! += 1;
  return parts;
}

export function calculateBill(input: BillInput): BillResult {
  assertInt(input.serviceChargeBp, "serviceChargeBp");
  assertInt(input.vatBp, "vatBp");
  const vatBp = input.vatRegistered ? input.vatBp : 0;
  const scBp = input.serviceChargeBp;

  // 1. Gross and line discounts.
  const base = input.lines.map((l) => {
    assertInt(l.qty, `qty of ${l.id}`, 1);
    assertInt(l.unitPrice, `unitPrice of ${l.id}`);
    const gross = l.qty * l.unitPrice;
    const lineDiscount = l.lineDiscount ?? 0;
    assertInt(lineDiscount, `lineDiscount of ${l.id}`);
    if (lineDiscount > gross) throw new BillingError(`discount exceeds amount on ${l.id}`);
    return { l, gross, lineDiscount, afterLine: gross - lineDiscount };
  });
  const afterLineTotal = base.reduce((a, b) => a + b.afterLine, 0);

  // 2. Bill-level discount, allocated pro rata to lines.
  let billDisc = 0;
  const bd = input.billDiscount;
  if (bd) {
    if (bd.kind === "percent") {
      assertInt(bd.bp, "discount bp");
      if (bd.bp > BP) throw new BillingError("discount over 100 %");
      billDisc = mulDivRound(afterLineTotal, bd.bp, BP);
    } else {
      assertInt(bd.amount, "discount amount");
      billDisc = bd.amount;
    }
    if (billDisc > afterLineTotal) throw new BillingError("discount exceeds bill");
  }
  const billShare = allocate(billDisc, base.map((b) => b.afterLine), base.map((b) => b.l.id));
  const entered = base.map((b, i) => ({ ...b, amount: b.afterLine - billShare[i]! }));

  // 3. Per line: split `amount` into net / service charge / VAT.
  //    Exclusive lines: net = amount.  Inclusive lines: net is backed out of amount.
  //    Rounding happens on the group sums below, then is pushed back down to lines.
  const isIncl = (l: LineInput) => l.priceIncludesTax === true;
  const scOn = (l: LineInput) => l.serviceChargeable !== false && scBp > 0;
  const vatOn = (l: LineInput) => l.vatable !== false && vatBp > 0;

  // Net for inclusive lines: amount / ((1+sc)(1+vat)) with only the taxes that apply.
  const nets: number[] = new Array(entered.length).fill(0);
  const inclIdx: number[] = [];
  entered.forEach((e, i) => {
    if (!isIncl(e.l)) nets[i] = e.amount;
    else inclIdx.push(i);
  });
  // Group inclusive lines by which taxes apply so each group backs out one factor.
  const groups = new Map<string, number[]>();
  for (const i of inclIdx) {
    const l = entered[i]!.l;
    const key = `${scOn(l) ? 1 : 0}${vatOn(l) ? 1 : 0}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(i);
  }
  for (const [key, idxs] of groups) {
    const sc = key[0] === "1" ? scBp : 0;
    const vt = key[1] === "1" ? vatBp : 0;
    const amountSum = idxs.reduce((a, i) => a + entered[i]!.amount, 0);
    const netSum = mulDivRound(amountSum, BP * BP, (BP + sc) * (BP + vt));
    const parts = allocate(netSum, idxs.map((i) => entered[i]!.amount), idxs.map((i) => entered[i]!.l.id));
    idxs.forEach((i, k) => (nets[i] = parts[k]!));
  }

  // 4. Invoice-level service charge and VAT.
  const scBase = entered.reduce((a, e, i) => a + (scOn(e.l) ? nets[i]! : 0), 0);
  let serviceCharge = mulDivRound(scBase, scBp, BP);
  const allIncl = inclIdx.length === entered.length && inclIdx.length > 0;
  const inclTarget = inclIdx.reduce((a, i) => a + entered[i]!.amount, 0);
  const anyVatLine = entered.some((e) => vatOn(e.l));
  // All-inclusive bill with no VAT line: service charge is the last tax, so it
  // absorbs rounding drift and the bill totals exactly the menu price.
  if (allIncl && !anyVatLine && scBase > 0) serviceCharge = inclTarget - nets.reduce((a, b) => a + b, 0);
  const scShare = allocate(serviceCharge, entered.map((e, i) => (scOn(e.l) ? nets[i]! : 0)), entered.map((e) => e.l.id));

  const vatLineBase = entered.map((e, i) => (vatOn(e.l) ? nets[i]! + scShare[i]! : 0));
  const vatableAmount = vatLineBase.reduce((a, b) => a + b, 0);
  let vat = mulDivRound(vatableAmount, vatBp, BP);

  // Inclusive-priced bills must total exactly what the menu promised: any
  // rounding drift is absorbed by VAT (the last component), never by the guest.
  if (allIncl && vatableAmount > 0) {
    const netSum = nets.reduce((a, b) => a + b, 0);
    vat = inclTarget - netSum - serviceCharge;
  }
  const vatShare = allocate(vat, vatLineBase, entered.map((e) => e.l.id));

  const lines: LineResult[] = entered.map((e, i) => ({
    id: e.l.id,
    gross: e.gross,
    discount: e.lineDiscount + billShare[i]!,
    net: nets[i]!,
    serviceCharge: scShare[i]!,
    vat: vatShare[i]!,
    total: nets[i]! + scShare[i]! + vatShare[i]!,
  }));

  const netTotal = nets.reduce((a, b) => a + b, 0);
  const unrounded = netTotal + serviceCharge + vat;
  let roundingAdjustment = 0;
  if (input.roundToRupee) roundingAdjustment = divRound(unrounded, 100) * 100 - unrounded;

  return {
    lines,
    grossTotal: base.reduce((a, b) => a + b.gross, 0),
    discountTotal: base.reduce((a, b) => a + b.lineDiscount, 0) + billDisc,
    netTotal,
    serviceCharge,
    vatableAmount,
    vat,
    roundingAdjustment,
    grandTotal: unrounded + roundingAdjustment,
  };
}

/** Format paisa as "1,234.50" (display only). */
export function formatNpr(p: Paisa): string {
  const sign = p < 0 ? "-" : "";
  const a = Math.abs(p);
  const rupees = Math.floor(a / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${rupees}.${String(a % 100).padStart(2, "0")}`;
}
