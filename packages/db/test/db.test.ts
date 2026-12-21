import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { migrate } from "../src/migrate";

const ADMIN = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:54329/postgres";
const DB = `test_${Date.now()}`;
const url = (user: string, pw: string) => `postgres://${user}:${pw}@localhost:54329/${DB}`;
const OWNER = url("postgres", "postgres");
const APP = url("app_user", "app_user_dev");

const T1 = randomUUID(), T2 = randomUUID(), O1 = randomUUID(), O2 = randomUUID();
const FY = "2083/84";

/** Run fn inside a transaction as app_user scoped to one tenant. */
async function asTenant<R>(c: pg.Client, tenant: string, fn: () => Promise<R>): Promise<R> {
  await c.query("BEGIN");
  try {
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
    const r = await fn();
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  }
}

async function issueInvoice(c: pg.Client, tenant: string, outlet: string): Promise<number> {
  return asTenant(c, tenant, async () => {
    const { rows } = await c.query("SELECT next_bill_number($1,$2,$3) AS n", [tenant, outlet, FY]);
    const n: number = rows[0].n;
    await c.query(
      `INSERT INTO invoices (id,tenant_id,outlet_id,fiscal_year,bill_no,bill_number,bs_date,ad_date,
         gross_total,discount_total,net_total,service_charge,vat,grand_total,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,'2083-09-06','2026-12-21',100,0,100,10,14,124,$7)`,
      [randomUUID(), tenant, outlet, FY, n, `KTM/${FY}/${String(n).padStart(6, "0")}`, randomUUID()],
    );
    return n;
  });
}

const clients: pg.Client[] = [];
async function appClient() {
  const c = new pg.Client({ connectionString: APP });
  await c.connect();
  clients.push(c);
  return c;
}

beforeAll(async () => {
  const a = new pg.Client({ connectionString: ADMIN });
  await a.connect();
  await a.query(`CREATE DATABASE ${DB}`);
  await a.end();
  await migrate(OWNER);
  const o = new pg.Client({ connectionString: OWNER });
  await o.connect();
  await o.query("INSERT INTO tenants(id,name) VALUES ($1,'A'),($2,'B')", [T1, T2]);
  await o.query("INSERT INTO outlets(id,tenant_id,name,code) VALUES ($1,$2,'A cafe','KTM'),($3,$4,'B cafe','PKR')", [O1, T1, O2, T2]);
  await o.end();
}, 60_000);

afterAll(async () => {
  await Promise.all(clients.map((c) => c.end()));
  const a = new pg.Client({ connectionString: ADMIN });
  await a.connect();
  await a.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  await a.end();
});

describe("tenant isolation (F8)", () => {
  it("a tenant sees only its own rows, and none without a tenant set", async () => {
    const c = await appClient();
    await issueInvoice(c, T1, O1);
    await issueInvoice(c, T2, O2);
    const mine = await asTenant(c, T1, () => c.query("SELECT tenant_id FROM invoices"));
    expect(mine.rows.every((r) => r.tenant_id === T1)).toBe(true);
    expect(mine.rowCount).toBeGreaterThan(0);
    expect((await c.query("SELECT 1 FROM invoices")).rowCount).toBe(0); // no tenant set
    expect((await asTenant(c, T1, () => c.query("SELECT 1 FROM outlets WHERE id=$1", [O2]))).rowCount).toBe(0);
  });

  it("cannot write a row for another tenant", async () => {
    const c = await appClient();
    await expect(
      asTenant(c, T1, () => c.query("INSERT INTO audit_log(tenant_id,action,entity) VALUES ($1,'x','y')", [T2])),
    ).rejects.toThrow(/row-level security/);
  });
});

describe("append-only invoices (C7)", () => {
  it("app role cannot UPDATE or DELETE invoices, lines, audit log", async () => {
    const c = await appClient();
    await issueInvoice(c, T1, O1);
    for (const sql of [
      "UPDATE invoices SET grand_total = 1",
      "DELETE FROM invoices",
      "UPDATE invoice_lines SET net = 1",
      "DELETE FROM audit_log",
      "UPDATE audit_log SET action = 'x'",
      "UPDATE credit_notes SET amount = 1",
    ]) {
      await expect(asTenant(c, T1, () => c.query(sql)), sql).rejects.toThrow(/permission denied/);
    }
  });

  it("rejects an invoice whose total does not add up", async () => {
    const c = await appClient();
    await expect(
      asTenant(c, T1, () =>
        c.query(
          `INSERT INTO invoices (id,tenant_id,outlet_id,fiscal_year,bill_no,bill_number,bs_date,ad_date,gross_total,discount_total,net_total,service_charge,vat,grand_total,created_by)
           VALUES ($1,$2,$3,$4,9999,'x','2083-09-06','2026-12-21',100,0,100,10,14,999,$5)`,
          [randomUUID(), T1, O1, FY, randomUUID()],
        ),
      ),
    ).rejects.toThrow(/check constraint/);
  });
});

describe("void and credit notes (C8)", () => {
  it("requires a non-blank reason", async () => {
    const c = await appClient();
    await issueInvoice(c, T1, O1);
    const inv = (await asTenant(c, T1, () => c.query("SELECT id FROM invoices LIMIT 1"))).rows[0].id;
    for (const reason of ["", "   "]) {
      await expect(
        asTenant(c, T1, () => c.query("INSERT INTO credit_notes(id,tenant_id,invoice_id,reason,amount,created_by) VALUES ($1,$2,$3,$4,124,$5)", [randomUUID(), T1, inv, reason, randomUUID()])),
      ).rejects.toThrow(/check constraint/);
    }
    await asTenant(c, T1, () => c.query("INSERT INTO credit_notes(id,tenant_id,invoice_id,reason,amount,created_by) VALUES ($1,$2,$3,'wrong item',124,$4)", [randomUUID(), T1, inv, randomUUID()]));
  });
});

describe("gap-free bill numbers (C6)", () => {
  it("10 cashiers x 20 bills at once: numbers are exactly 1..N with no gap or repeat", async () => {
    const cashiers = await Promise.all(Array.from({ length: 10 }, appClient));
    const before = (await asTenant(cashiers[0]!, T2, () => cashiers[0]!.query("SELECT last_no FROM bill_series WHERE outlet_id=$1", [O2]))).rows[0].last_no as number;
    const got = (await Promise.all(cashiers.map(async (c) => { const out: number[] = []; for (let i = 0; i < 20; i++) out.push(await issueInvoice(c, T2, O2)); return out; }))).flat();
    expect(new Set(got).size).toBe(200);
    expect([...got].sort((a, b) => a - b)).toEqual(Array.from({ length: 200 }, (_, i) => before + 1 + i));
  }, 60_000);

  it("a rolled-back bill does not burn a number", async () => {
    const c = await appClient();
    const last = async () => (await asTenant(c, T2, () => c.query("SELECT last_no FROM bill_series WHERE outlet_id=$1", [O2]))).rows[0].last_no as number;
    const n0 = await last();
    await expect(asTenant(c, T2, async () => { await c.query("SELECT next_bill_number($1,$2,$3)", [T2, O2, FY]); throw new Error("printer failed"); })).rejects.toThrow();
    expect(await last()).toBe(n0);
    expect(await issueInvoice(c, T2, O2)).toBe(n0 + 1);
  });

  it("series are separate per outlet and fiscal year", async () => {
    const c = await appClient();
    const n = await asTenant(c, T1, async () => (await c.query("SELECT next_bill_number($1,$2,'2084/85') AS n", [T1, O1])).rows[0].n);
    expect(n).toBe(1);
  });
});
