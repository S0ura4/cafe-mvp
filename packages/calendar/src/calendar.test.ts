import { describe, expect, it } from "vitest";
import { adToBs, bsToAd, fiscalYearLabel, fiscalYearOfAd, formatDual } from "./index";

describe("calendar", () => {
  it("converts a known date", () => {
    expect(adToBs(new Date(2026, 11, 21))).toEqual({ year: 2083, month: 9, day: 6 });
    expect(bsToAd({ year: 2083, month: 9, day: 6 }).toDateString()).toBe(new Date(2026, 11, 21).toDateString());
  });
  it("round-trips every day across 3 years", () => {
    for (let t = new Date(2024, 0, 1); t < new Date(2027, 0, 1); t = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)) {
      expect(bsToAd(adToBs(t)).toDateString()).toBe(t.toDateString());
    }
  });
  it("fiscal year rolls over on 1 Shrawan", () => {
    expect(fiscalYearLabel({ year: 2083, month: 3, day: 31 })).toBe("2082/83"); // Ashadh
    expect(fiscalYearLabel({ year: 2083, month: 4, day: 1 })).toBe("2083/84"); // Shrawan
    expect(fiscalYearOfAd(new Date(2026, 11, 21))).toBe("2083/84");
  });
  it("shows both calendars", () => expect(formatDual(new Date(2026, 11, 21))).toBe("2083-09-06 BS (2026-12-21 AD)"));
});
