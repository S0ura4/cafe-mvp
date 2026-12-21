import { execFileSync } from "node:child_process";
import pg from "pg";
import { buildApp } from "../src/app.js";
import { makePool } from "../src/db.js";

export const TEST_DB = "cafehotel_test";
export const OWNER = `postgres://postgres:postgres@localhost:54329/${TEST_DB}`;
export const APPURL = `postgres://app_user:app_user_dev@localhost:54329/${TEST_DB}`;

export async function freshDb() {
  const a = new pg.Client({ connectionString: "postgres://postgres:postgres@localhost:54329/postgres" });
  await a.connect();
  await a.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await a.query(`CREATE DATABASE ${TEST_DB}`);
  await a.end();
  execFileSync("pnpm", ["seed"], { cwd: process.cwd(), env: { ...process.env, OWNER_DATABASE_URL: OWNER }, stdio: "pipe", shell: true });
}

export async function startApp() {
  const pool = makePool(APPURL);
  const app = await buildApp(pool);
  const owner = new pg.Pool({ connectionString: OWNER });
  let outletId: string | undefined;
  const api = async (method: string, url: string, body?: unknown, token?: string, outlet = outletId) => {
    const res = await app.inject({ method: method as any, url: "/api" + url, payload: body as any, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(outlet ? { "x-outlet-id": outlet } : {}) } });
    let json: any; try { json = res.json(); } catch { json = res.body; }
    return { status: res.statusCode, body: json, headers: res.headers };
  };
  const login = async (name: string, pin: string) => {
    const biz = await api("GET", "/auth/business/himal");
    const u = biz.body.staff.find((s: any) => s.name === name);
    const r = await api("POST", "/auth/login", { code: "himal", userId: u.id, pin });
    if (r.status !== 200) throw new Error(`login ${name}: ${JSON.stringify(r.body)}`);
    return r.body.token as string;
  };
  return { app, pool, owner, api, login, setOutlet: (id: string) => (outletId = id), close: async () => { await app.close(); await pool.end(); await owner.end(); } };
}
