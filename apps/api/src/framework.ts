import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { can, type Perm, type Role } from "@app/shared";
import { verifyToken } from "./auth.js";
import { withTenant, type Db } from "./db.js";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const bad = (m: string) => new HttpError(400, m);
export const notFound = (m = "Not found") => new HttpError(404, m);

export interface Outlet {
  id: string; tenant_id: string; name: string; code: string; cafe_enabled: boolean; hotel_enabled: boolean;
  service_charge_bp: number; vat_bp: number; business_date: string; void_limit: number; exchange_rate: number; late_after_min: number;
}
export interface Ctx {
  db: Db; tenantId: string; userId: string; role: Role; userName: string;
  outlet: Outlet; allOutlets: boolean;
  emit(topic: string): void;
  req: FastifyRequest;
  reply: FastifyReply;
}

export interface Realtime { emit(tenantId: string, outletId: string, topic: string): void }

export interface RouteOpts {
  perm?: Perm | Perm[];            // any of
  module?: "cafe" | "hotel";
  noAuth?: boolean;
  noTenant?: boolean;
  allowOutletAll?: boolean;
}

export interface Env { pool: Pool; rt: Realtime }

export function makeRouter(app: FastifyInstance, env: Env) {
  return function route<R>(method: "get" | "post" | "put" | "delete", path: string, opts: RouteOpts, handler: (ctx: Ctx, req: FastifyRequest) => Promise<R>) {
    app[method](path, async (req, reply) => {
      const tok = verifyToken(req.headers.authorization?.replace(/^Bearer /, ""));
      if (!tok || tok.uid === "root") throw new HttpError(401, "Please log in");
      const events: { outlet: string; topic: string }[] = [];
      const result = await withTenant(env.pool, tok.tid, async (db) => {
        const hdr = (req.headers["x-outlet-id"] as string | undefined) ?? tok.oid ?? undefined;
        const outlets = (await db.query("SELECT * FROM outlets ORDER BY name")).rows as Outlet[];
        const all = hdr === "all";
        const outlet = (all ? outlets[0] : outlets.find((o) => o.id === hdr)) ?? outlets.find((o) => o.id === tok.oid) ?? outlets[0];
        if (!outlet) throw new HttpError(400, "No outlet set up");
        if (all && !opts.allowOutletAll) throw new HttpError(400, "Pick one outlet");
        const u = (await db.query("SELECT id, name, role, active, outlet_id FROM users WHERE id=$1", [tok.uid])).rows[0];
        if (!u || !u.active) throw new HttpError(401, "Account disabled");
        const role = u.role as Role;
        if (u.outlet_id && u.outlet_id !== outlet.id) throw new HttpError(403, "Not your outlet");
        if (opts.perm) {
          const need = Array.isArray(opts.perm) ? opts.perm : [opts.perm];
          if (!need.some((p) => can(role, p))) throw new HttpError(403, "You do not have permission for this");
        }
        if (opts.module === "cafe" && !outlet.cafe_enabled) throw new HttpError(403, "Cafe module is off for this outlet");
        if (opts.module === "hotel" && !outlet.hotel_enabled) throw new HttpError(403, "Hotel module is off for this outlet");
        if (method !== "get" && !path.startsWith("/subscription")) {
          const t = (await db.query("SELECT trial_ends_at, paid_until FROM tenants LIMIT 1")).rows[0];
          const until = [t?.trial_ends_at, t?.paid_until].filter(Boolean).sort().pop();
          if (until && until < outlet.business_date) throw new HttpError(402, "Subscription expired: the system is read-only until it is renewed");
        }
        const ctx: Ctx = { db, tenantId: tok.tid, userId: u.id, role, userName: u.name, outlet, allOutlets: all,
          emit: (topic) => events.push({ outlet: outlet.id, topic }), req, reply };
        return handler(ctx, req);
      });
      for (const e of events) env.rt.emit(tok.tid, e.outlet, e.topic);
      if (typeof result === "string" && (reply.getHeader("content-type") as string | undefined)?.startsWith("text/")) return result;
      return result ?? { ok: true };
    });
  };
}

export async function audit(ctx: Ctx, action: string, entity: string, entityId: string | null, before: unknown, after: unknown) {
  await ctx.db.query(
    "INSERT INTO audit_log (tenant_id,user_id,device_id,action,entity,entity_id,before,after) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    [ctx.tenantId, ctx.userId, (ctx.req.headers["user-agent"] as string | undefined)?.slice(0, 80) ?? null, action, entity, entityId,
      before === undefined || before === null ? null : JSON.stringify(before), after === undefined || after === null ? null : JSON.stringify(after)],
  );
}
