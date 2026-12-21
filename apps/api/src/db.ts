import pg from "pg";

// BIGINT columns hold paisa; they are far below 2^53, so plain numbers are safe.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric (exchange rate, usd)
pg.types.setTypeParser(1082, (v) => v); // date as 'YYYY-MM-DD' string, no timezone games

export const APP_URL = process.env.DATABASE_URL ?? "postgres://app_user:app_user_dev@localhost:54329/cafehotel";
export const OWNER_URL = process.env.OWNER_DATABASE_URL ?? "postgres://postgres:postgres@localhost:54329/cafehotel";

export type Db = pg.PoolClient;
export const makePool = (url = APP_URL) => new pg.Pool({ connectionString: url, max: 20 });

/** Run `fn` in a transaction scoped to one tenant (row-level security does the rest). */
export async function withTenant<T>(pool: pg.Pool, tenantId: string | null, fn: (db: Db) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    if (tenantId) await db.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const r = await fn(db);
    await db.query("COMMIT");
    return r;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}
