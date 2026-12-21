import { existsSync } from "node:fs";
import { join } from "node:path";
import fastifyStatic from "@fastify/static";
import { Server } from "socket.io";
import { buildApp } from "./app.js";
import { verifyToken } from "./auth.js";
import { makePool, withTenant } from "./db.js";

const pool = makePool();
let io: Server | null = null;
const app = await buildApp(pool, {
  emit: (tid, oid, topic) => io?.to(`${tid}:${oid}`).emit("change", topic),
});

const web = join(import.meta.dirname, "..", "..", "web", "dist");
if (existsSync(web)) {
  await app.register(fastifyStatic, { root: web, wildcard: false });
  app.setNotFoundHandler((req, reply) => (req.method === "GET" && !req.url.startsWith("/api") ? reply.sendFile("index.html") : reply.status(404).send({ error: "Not found" })));
}

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: "0.0.0.0" });
io = new Server(app.server, { cors: { origin: true } });
io.use((socket, next) => (verifyToken(socket.handshake.auth?.token) ? next() : next(new Error("unauthorized"))));
io.on("connection", (socket) => {
  const tok = verifyToken(socket.handshake.auth?.token)!;
  socket.on("join", async (outletId: string) => {
    const ok = await withTenant(pool, tok.tid, async (db) => (await db.query("SELECT 1 FROM outlets WHERE id=$1", [outletId])).rowCount);
    if (ok) { for (const r of socket.rooms) if (r !== socket.id) socket.leave(r); socket.join(`${tok.tid}:${outletId}`); }
  });
});
console.log(`API on http://localhost:${port}`);
