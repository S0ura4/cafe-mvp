import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { rs } from "../lib";
import { Empty, Loading } from "../ui";

interface Menu {
  name: string; business: string; address: string | null; logo: string | null; accent: string | null;
  categories: { id: string; name: string }[];
  items: { id: string; category_id: string; name: string; note: string | null; price: number; price_includes_tax: boolean; available: boolean; options: { kind: string; name: string; price_delta: number }[] }[];
}

/** What a guest sees after scanning. No login, nothing to press that changes anything. */
export default function GuestMenu() {
  const { slug } = useParams();
  // plain fetch: a guest has no token, and a staff member's token must not be sent here
  const menu = useQuery<Menu>({
    queryKey: ["guest-menu", slug], refetchInterval: 60_000,
    queryFn: async () => { const r = await fetch(`/api/public/menu/${slug}`); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "Could not load the menu"); return r.json(); },
  });
  const [q, setQ] = useState("");
  const m = menu.data;
  useEffect(() => {
    if (!m) return;
    document.title = `Menu · ${m.name}`;
    if (m.accent) document.documentElement.style.setProperty("--accent", m.accent);
  }, [m]);

  if (menu.isLoading) return <Loading />;
  if (!m) return <Empty>{(menu.error as Error).message}. Please ask the staff for a menu.</Empty>;
  const find = q.trim().toLowerCase();
  const sections = m.categories.map((c) => ({ ...c, items: m.items.filter((i) => i.category_id === c.id && (!find || i.name.toLowerCase().includes(find))) })).filter((c) => c.items.length);

  return (
    <main className="guest">
      <header>
        {m.logo && <img className="outlet-logo" src={m.logo} alt="" />}
        <div><h1>{m.name}</h1>{m.address && <div className="muted small">{m.address}</div>}</div>
      </header>
      <div className="gbar">
        <input type="search" aria-label="Search the menu" placeholder="Search the menu" value={q} onChange={(e) => setQ(e.target.value)} />
        {!find && <nav aria-label="Categories">{sections.map((c) => <button key={c.id} className="cat" onClick={() => document.getElementById(c.id)?.scrollIntoView({ behavior: "smooth" })}>{c.name}</button>)}</nav>}
      </div>
      {sections.map((c) => (
        <section key={c.id} id={c.id} aria-label={c.name}>
          <h2>{c.name}</h2>
          <ul>{c.items.map((i) => (
            <li key={i.id} className={i.available ? "" : "off"}>
              <div className="grow">
                <b>{i.name}</b>
                {i.note && <div className="muted small">{i.note}</div>}
                {i.options.length > 0 && <div className="muted small">{i.options.map((o) => (o.kind === "variant" ? `${o.name} ${rs(i.price + o.price_delta)}` : `+ ${o.name}${o.price_delta ? ` ${rs(o.price_delta)}` : ""}`)).join(" · ")}</div>}
              </div>
              <div className="price">{rs(i.price)}{!i.available && <span className="chip gray">Sold out</span>}</div>
            </li>
          ))}</ul>
        </section>
      ))}
      {!sections.length && <Empty>{find ? "Nothing matches that." : "The menu is being prepared."}</Empty>}
      <p className="hint">Prices in Nepali rupees. Service charge and VAT may be added to the bill. Please order with our staff.</p>
    </main>
  );
}
