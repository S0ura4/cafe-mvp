/** Shared constants and helpers used by both API and web app. */

/** UUID v7 (time-ordered), generated on the device per the offline-later rules. */
export function uuidv7(): string {
  const ms = BigInt(Date.now());
  const rnd = crypto.getRandomValues(new Uint8Array(10));
  const b = new Uint8Array(16);
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b.set(rnd, 6);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const ROLES = ["owner", "manager", "cashier", "waiter", "kitchen", "receptionist", "housekeeping"] as const;
/** Staff roles an owner can hand out. "root" is the platform admin and is never assignable. */
export type Role = (typeof ROLES)[number] | "root";

export const PERMS = [
  "order.create", "order.void", "bill.pay", "bill.discount", "bill.void", "bill.reprint",
  "menu.edit", "stock.edit", "reports.view", "staff.manage", "settings.manage", "audit.view",
  "customers.manage", "day.close", "kitchen.view", "tables.manage",
  "hotel.front", "hotel.manage", "hotel.housekeeping", "subscription.manage",
] as const;
export type Perm = (typeof PERMS)[number];

const ALL = [...PERMS] as Perm[];
export const ROLE_PERMS: Record<Role, Perm[]> = {
  root: ALL,
  owner: ALL,
  manager: ALL.filter((p) => p !== "subscription.manage"),
  cashier: ["order.create", "order.void", "bill.pay", "bill.discount", "bill.reprint", "customers.manage", "day.close", "kitchen.view", "reports.view", "hotel.front"],
  waiter: ["order.create", "kitchen.view"],
  kitchen: ["kitchen.view"],
  receptionist: ["hotel.front", "bill.pay", "bill.reprint", "customers.manage", "order.create", "kitchen.view"],
  housekeeping: ["hotel.housekeeping"],
};
export const can = (role: Role, p: Perm) => ROLE_PERMS[role]?.includes(p) ?? false;

export const PAYMENT_METHODS = ["cash", "card", "fonepay", "esewa_khalti", "credit"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const GUEST_CATEGORIES = ["nepali", "saarc", "foreign"] as const;
export type GuestCategory = (typeof GUEST_CATEGORIES)[number];
export const SAARC = ["India", "Bangladesh", "Bhutan", "Maldives", "Pakistan", "Sri Lanka", "Afghanistan"];
export const guestCategoryOf = (nationality: string): GuestCategory =>
  nationality === "Nepal" ? "nepali" : SAARC.includes(nationality) ? "saarc" : "foreign";

/** Void/cancel amount above which a manager PIN is needed (paisa). Configurable per outlet. */
export const DEFAULT_VOID_LIMIT = 50_000;

/** Two rounds of the same dish read as one line. Display only: stored lines and tax sums are untouched. */
export function groupLines<T extends { qty: number }>(lines: T[], key: (l: T) => string): T[] {
  const seen = new Map<string, T>();
  for (const l of lines) {
    const had = seen.get(key(l));
    if (had) had.qty += l.qty;
    else seen.set(key(l), { ...l });
  }
  return [...seen.values()];
}
