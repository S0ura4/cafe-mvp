import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Role } from "@app/shared";

if (process.env.NODE_ENV === "production" && (process.env.JWT_SECRET ?? "").length < 24) {
  throw new Error("JWT_SECRET must be set (24+ characters) in production");
}
const SECRET = process.env.JWT_SECRET ?? "dev-secret-change-me";

export interface TokenPayload { uid: string; tid: string; role: Role; oid: string | null; exp: number }

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function signToken(p: Omit<TokenPayload, "exp">, ttlSec = 60 * 60 * 12): string {
  const body = b64(JSON.stringify({ ...p, exp: Math.floor(Date.now() / 1000) + ttlSec }));
  return `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`;
}

export function verifyToken(t: string | undefined): TokenPayload | null {
  if (!t) return null;
  const [body, sig] = t.split(".");
  if (!body || !sig) return null;
  const good = createHmac("sha256", SECRET).update(body).digest("base64url");
  if (sig.length !== good.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  const p = JSON.parse(Buffer.from(body, "base64url").toString()) as TokenPayload;
  return p.exp > Date.now() / 1000 ? p : null;
}

export function hashPin(pin: string): string {
  const salt = randomBytes(8).toString("hex");
  return `${salt}:${scryptSync(pin, salt, 32).toString("hex")}`;
}
export function checkPin(pin: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const h = scryptSync(pin, salt, 32);
  return timingSafeEqual(h, Buffer.from(hash, "hex"));
}
