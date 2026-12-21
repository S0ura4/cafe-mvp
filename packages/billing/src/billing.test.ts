import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { allocate, calculateBill, divRound, formatNpr, type BillInput } from "./index";

const std = { serviceChargeBp: 1000, vatBp: 1300, vatRegistered: true };

describe("calculateBill", () => {
  it("applies service charge before VAT (Rs 1000 -> 100 SC -> 143 VAT -> 1243)", () => {
    const r = calculateBill({ ...std, lines: [{ id: "a", qty: 1, unitPrice: 100000 }] });
    expect(r.netTotal).toBe(100000);
    expect(r.serviceCharge).toBe(10000);
    expect(r.vat).toBe(14300);
    expect(r.grandTotal).toBe(124300);
  });

  it("non-VAT business charges no VAT", () => {
    const r = calculateBill({ ...std, vatRegistered: false, lines: [{ id: "a", qty: 2, unitPrice: 25000 }] });
    expect(r.vat).toBe(0);
    expect(r.grandTotal).toBe(55000);
  });

  it("percent bill discount reduces SC and VAT bases", () => {
    const r = calculateBill({
      ...std,
      billDiscount: { kind: "percent", bp: 1000 },
      lines: [{ id: "a", qty: 1, unitPrice: 100000 }],
    });
    expect(r.netTotal).toBe(90000);
    expect(r.serviceCharge).toBe(9000);
    expect(r.vat).toBe(12870);
    expect(r.grandTotal).toBe(111870);
  });

  it("tax-inclusive price totals exactly the menu price", () => {
    const r = calculateBill({ ...std, lines: [{ id: "a", qty: 1, unitPrice: 50000, priceIncludesTax: true }] });
    expect(r.grandTotal).toBe(50000);
    expect(r.netTotal + r.serviceCharge + r.vat).toBe(50000);
  });

  it("non-serviceable and non-vatable lines are respected", () => {
    const r = calculateBill({
      ...std,
      lines: [
        { id: "food", qty: 1, unitPrice: 100000 },
        { id: "exempt", qty: 1, unitPrice: 50000, serviceChargeable: false, vatable: false },
      ],
    });
    expect(r.serviceCharge).toBe(10000);
    expect(r.vat).toBe(14300);
    expect(r.grandTotal).toBe(174300);
  });

  it("rounds grand total to the rupee with a visible adjustment", () => {
    const r = calculateBill({ ...std, roundToRupee: true, lines: [{ id: "a", qty: 1, unitPrice: 12345 }] });
    expect(r.grandTotal % 100).toBe(0);
    expect(Math.abs(r.roundingAdjustment)).toBeLessThan(100);
  });

  it("regression: all-inclusive bill whose only line has service charge but no VAT", () => {
    const r = calculateBill({ ...std, billDiscount: { kind: "percent", bp: 9439 }, lines: [{ id: "a", qty: 1, unitPrice: 2558352, priceIncludesTax: true, vatable: false }] });
    expect(r.vat).toBe(0);
    expect(r.netTotal + r.serviceCharge).toBe(r.grandTotal);
  });

  it("rejects bad input", () => {
    expect(() => calculateBill({ ...std, lines: [{ id: "a", qty: 1.5, unitPrice: 1 }] })).toThrow();
    expect(() => calculateBill({ ...std, lines: [{ id: "a", qty: 1, unitPrice: 100, lineDiscount: 200 }] })).toThrow();
    expect(() =>
      calculateBill({ ...std, billDiscount: { kind: "amount", amount: 999 }, lines: [{ id: "a", qty: 1, unitPrice: 100 }] }),
    ).toThrow();
  });
});

describe("helpers", () => {
  it("divRound is half-up", () => {
    expect(divRound(5, 2)).toBe(3);
    expect(divRound(4, 3)).toBe(1);
  });
  it("formatNpr", () => expect(formatNpr(123456789)).toBe("1,234,567.89"));
});

const lineArb = fc.record({
  qty: fc.integer({ min: 1, max: 20 }),
  unitPrice: fc.integer({ min: 0, max: 5_000_000 }),
  priceIncludesTax: fc.boolean(),
  serviceChargeable: fc.boolean(),
  vatable: fc.boolean(),
});

describe("invariants (property tests)", () => {
  const billArb = fc.record({
    lines: fc.array(lineArb, { minLength: 1, maxLength: 12 }).map((ls) => ls.map((l, i) => ({ ...l, id: `l${i}` }))),
    serviceChargeBp: fc.constantFrom(0, 500, 1000),
    vatBp: fc.constantFrom(0, 1300),
    vatRegistered: fc.boolean(),
    roundToRupee: fc.boolean(),
    pct: fc.integer({ min: 0, max: 10000 }),
  });

  it("line figures sum to invoice figures; totals add up; nothing negative", () => {
    fc.assert(
      fc.property(billArb, ({ pct, ...b }) => {
        const input: BillInput = { ...b, billDiscount: { kind: "percent", bp: pct } };
        const r = calculateBill(input);
        const sum = (k: "net" | "serviceCharge" | "vat" | "total") => r.lines.reduce((a, l) => a + l[k], 0);
        expect(sum("net")).toBe(r.netTotal);
        expect(sum("serviceCharge")).toBe(r.serviceCharge);
        expect(sum("vat")).toBe(r.vat);
        expect(r.grandTotal).toBe(r.netTotal + r.serviceCharge + r.vat + r.roundingAdjustment);
        for (const l of r.lines) for (const v of [l.net, l.serviceCharge, l.vat]) expect(v).toBeGreaterThanOrEqual(0);
        expect(r.vat).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 20000 },
    );
  });

  it("line order does not change invoice totals", () => {
    fc.assert(
      fc.property(billArb, ({ pct, ...b }) => {
        const a = calculateBill({ ...b, billDiscount: { kind: "percent", bp: pct } });
        const z = calculateBill({ ...b, lines: [...b.lines].reverse(), billDiscount: { kind: "percent", bp: pct } });
        expect(z.grandTotal).toBe(a.grandTotal);
        expect(z.vat).toBe(a.vat);
        expect(z.serviceCharge).toBe(a.serviceCharge);
      }),
      { numRuns: 10000 },
    );
  });

  it("allocate sums exactly", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e9 }), fc.array(fc.integer({ min: 0, max: 1e6 }), { minLength: 1, maxLength: 20 }), (t, w) => {
        const p = allocate(t, w);
        const total = w.reduce((a, b) => a + b, 0);
        expect(p.reduce((a, b) => a + b, 0)).toBe(total === 0 ? 0 : t);
      }),
    );
  });
});
