/**
 * BS calendar utility (backlog C4). Wraps `nepali-date-converter` so the rest of
 * the app never depends on the library's API. Months are 1-based here (1 = Baisakh).
 * Fiscal year runs Shrawan (4) to Ashadh (3); FY label = "2083/84".
 */
import NepaliDate from "nepali-date-converter";

export interface BsDate { year: number; month: number; day: number }

export const BS_MONTHS = ["Baisakh","Jestha","Ashadh","Shrawan","Bhadra","Ashwin","Kartik","Mangsir","Poush","Magh","Falgun","Chaitra"] as const;

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export function adToBs(ad: Date): BsDate {
  const d = NepaliDate.fromAD(ad);
  return { year: d.getYear(), month: d.getMonth() + 1, day: d.getDate() };
}

export function bsToAd(bs: BsDate): Date {
  return new NepaliDate(bs.year, bs.month - 1, bs.day).toJsDate();
}

export function formatBs(bs: BsDate): string {
  return `${bs.year}-${pad(bs.month)}-${pad(bs.day)}`;
}

/** First calendar year of the fiscal year containing this BS date. */
export function fiscalYearStart(bs: BsDate): number {
  return bs.month >= 4 ? bs.year : bs.year - 1;
}

/** "2083/84" */
export function fiscalYearLabel(bs: BsDate): string {
  const y = fiscalYearStart(bs);
  return `${y}/${pad((y + 1) % 100)}`;
}

/** BS date from an AD date plus its fiscal year label, for bills and reports. */
export function fiscalYearOfAd(ad: Date): string {
  return fiscalYearLabel(adToBs(ad));
}

/** Both calendars side by side: "2083-09-06 BS (2026-12-21 AD)". */
export function formatDual(ad: Date): string {
  const a = `${ad.getFullYear()}-${pad(ad.getMonth() + 1)}-${pad(ad.getDate())}`;
  return `${formatBs(adToBs(ad))} BS (${a} AD)`;
}
