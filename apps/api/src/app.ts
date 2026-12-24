import { ensureRoot } from "./auth.js";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { ZodError } from "zod";
import type { Pool } from "pg";
import { HttpError, type Realtime } from "./framework.js";
import { coreRoutes } from "./routes/core.js";
import { cafeRoutes } from "./routes/cafe.js";
import { billingRoutes } from "./routes/billing.js";
import { reportRoutes } from "./routes/reports.js";
import { hotelRoutes } from "./routes/hotel.js";
import { publicRoutes } from "./routes/public.js";
import { bellRoutes } from "./routes/bell.js";
import { expenseRoutes } from "./routes/expenses.js";

export async function buildApp(pool: Pool, rt: Realtime = { emit() {} }) {
  const app = Fastify({ logger: process.env.NODE_ENV === "test" ? false : { level: "warn" } });
  await ensureRoot(pool);
  await app.register(cors, { origin: true, exposedHeaders: ["content-disposition"] });

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
    if (err instanceof ZodError) return reply.status(400).send({ error: err.issues[0]?.message ? `${err.issues[0].path.join(".") || "input"}: ${err.issues[0].message}`.replace(/^input: /, "") : "Invalid input" });
    if (err?.code === "23514") return reply.status(400).send({ error: "That value is not allowed" });
    if (err?.code === "23505") return reply.status(409).send({ error: "That already exists" });
    if (err?.code === "23503") return reply.status(409).send({ error: "That is still in use" });
    if (err?.code === "42501") return reply.status(403).send({ error: "Not allowed" });
    if (err?.code === "22P02") return reply.status(400).send({ error: "Invalid id" });
    app.log.error(err);
    return reply.status(500).send({ error: "Something went wrong on our side" });
  });

  const env = { pool, rt };
  await app.register(async (api) => {
    api.get("/health", async () => ({ ok: true }));
    coreRoutes(api, env);
    cafeRoutes(api, env);
    billingRoutes(api, env);
    reportRoutes(api, env);
    hotelRoutes(api, env);
    publicRoutes(api, env);
    bellRoutes(api, env);
    expenseRoutes(api, env);
  }, { prefix: "/api" });
  return app;
}
