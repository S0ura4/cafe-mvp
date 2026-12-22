import webpush from "web-push";
import type pg from "pg";
import { withTenant } from "../db.js";

let keys: Promise<{ publicKey: string; privateKey: string }> | null = null;
export function vapid(pool: pg.Pool) {
  return (keys ??= (async () => {
    const made = webpush.generateVAPIDKeys();
    await pool.query("INSERT INTO app_keys (name,value) VALUES ('vapid',$1) ON CONFLICT DO NOTHING", [JSON.stringify(made)]);
    return JSON.parse((await pool.query("SELECT value FROM app_keys WHERE name='vapid'")).rows[0].value);
  })().catch((e) => { keys = null; throw e; }));
}

/** Only the browser makers' push services: the server must never be made to POST to an address of a user's choosing. */
export const isPushEndpoint = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /(^|\.)(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/.test(u.hostname);
  } catch { return false; }
};

/** Ring the phones of whoever should hear about this call. `everyone` is the escalation when nobody answered. */
export async function ringStaff(pool: pg.Pool, tenantId: string, callId: string, everyone: boolean) {
  const { call, subs } = await withTenant(pool, tenantId, async (db) => {
    const call = (await db.query(`SELECT c.id, c.kind, c.outlet_id, t.name AS table_name,
        (SELECT waiter_id FROM orders o WHERE o.table_id=c.table_id AND o.status='open' ORDER BY opened_at LIMIT 1) AS waiter_id
      FROM table_calls c JOIN cafe_tables t ON t.id=c.table_id WHERE c.id=$1 AND c.answered_at IS NULL`, [callId])).rows[0];
    if (!call) return { call: null, subs: [] };
    const subs = (await db.query(`SELECT s.endpoint, s.p256dh, s.auth FROM push_subscriptions s JOIN users u ON u.id=s.user_id AND u.active
      WHERE (u.outlet_id IS NULL OR u.outlet_id=$1) AND (u.role IN ('owner','manager') OR u.id=$2 OR (u.role IN ('waiter','cashier') AND ($2::uuid IS NULL OR $3)))`,
      [call.outlet_id, call.waiter_id, everyone])).rows;
    return { call, subs };
  });
  if (!call || !subs.length) return;
  const k = await vapid(pool);
  const what = ({ waiter: "Asking for a waiter", bill: "Asking for the bill", water: "Asking for water", order: "Wants to order. Open the app to send it to the kitchen." } as Record<string, string>)[call.kind];
  const payload = JSON.stringify({ title: `Table ${call.table_name} is calling`, body: everyone ? `${what}. Nobody has answered yet.` : what, tag: `${call.id}:call:${everyone ? 1 : 0}` });
  await Promise.all(subs.map(async (s: any) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
        { TTL: 300, urgency: "high", timeout: 8000, vapidDetails: { subject: "https://cafe.souravkarki.com.np", ...k } });
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) await pool.query("SELECT forget_push($1)", [s.endpoint]);
    }
  }));
}
