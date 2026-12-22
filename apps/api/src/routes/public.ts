import type { FastifyInstance } from "fastify";
import { withTenant } from "../db.js";
import { HttpError, type Env } from "../framework.js";

/** The only data anyone can read without logging in. Read-only, and every column is named: never SELECT * here. */
export function publicRoutes(app: FastifyInstance, env: Env) {
  // a table full of guests scanning at once should cost one database read
  const cache = new Map<string, { at: number; body: unknown }>();

  app.get("/public/photo/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const file = /^[0-9a-f-]{36}$/.test(id) ? (await env.pool.query("SELECT mime, data FROM resolve_photo($1)", [id])).rows[0] : null;
    if (!file) throw new HttpError(404, "No such picture");
    return reply.header("cache-control", "public, max-age=31536000, immutable").header("x-content-type-options", "nosniff").type(file.mime).send(file.data);
  });

  app.get("/public/menu/:slug", async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const hit = cache.get(slug);
    if (hit && Date.now() - hit.at < 10_000) return hit.body;
    const found = (await env.pool.query("SELECT tenant_id, outlet_id FROM resolve_menu($1)", [slug])).rows[0];
    if (!found) throw new HttpError(404, "This menu link is not active");
    const body = await withTenant(env.pool, found.tenant_id, async (db) => {
      const q = async (sql: string) => (await db.query(sql, [found.outlet_id])).rows;
      const [outlet] = await q("SELECT o.name, o.address, o.logo, o.accent, t.name AS business FROM outlets o JOIN tenants t ON t.id=o.tenant_id WHERE o.id=$1");
      const categories = await q("SELECT id, name FROM menu_categories WHERE outlet_id=$1 AND guest_visible ORDER BY sort, name");
      const items = await q(`SELECT m.id, m.category_id, m.name, m.note, m.price, m.price_includes_tax,
          (m.available AND (s.qty IS NULL OR s.qty > 0)) AS available, p.id AS photo
        FROM menu_items m JOIN menu_categories c ON c.id=m.category_id AND c.guest_visible LEFT JOIN stock_items s ON s.id=m.stock_item_id LEFT JOIN menu_photos p ON p.item_id=m.id
        WHERE m.outlet_id=$1 AND m.active ORDER BY m.sort, m.name`);
      const options = await q("SELECT o.id, o.item_id, o.kind, o.name, o.price_delta FROM menu_options o JOIN menu_items m ON m.id=o.item_id WHERE m.outlet_id=$1 ORDER BY o.kind, o.price_delta");
      return {
        ...outlet,
        categories: categories.filter((c) => items.some((i) => i.category_id === c.id)),
        items: items.map((i) => ({ ...i, options: options.filter((o) => o.item_id === i.id).map(({ item_id: _, ...o }) => o) })),
      };
    });
    if (cache.size > 500) cache.clear();
    cache.set(slug, { at: Date.now(), body });
    reply.header("cache-control", "public, max-age=10");
    return body;
  });
}
