import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { rs } from "../lib";
import { Empty, Icon, Loading, Modal, photoUrl } from "../ui";

interface Opt { id: string; kind: string; name: string; price_delta: number }
interface Item { id: string; category_id: string; name: string; note: string | null; price: number; available: boolean; photo: string | null; options: Opt[] }
interface MenuData { name: string; address: string | null; logo: string | null; accent: string | null; categories: { id: string; name: string }[]; items: Item[] }
interface TableInfo {
  table: string; menu: string; phone: string | null; review: string | null;
  call: { kind: string; answered: boolean } | null;
  order: { status: "waiting" | "accepted" | "declined"; items: string[] } | null;
  bills: { lines: { name: string; qty: number; amount: number }[]; discount: number; service: number; vat: number; total: number }[];
}
interface Line { key: string; item: Item; optionIds: string[]; label: string; price: number; qty: number }

// plain fetch: a guest has no token, and a staff member's token must never be sent from here
const get = async <T,>(url: string): Promise<T> => { const r = await fetch(url); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "Could not load"); return r.json(); };
async function send(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (!r?.ok) throw new Error((await r?.json().catch(() => null))?.error ?? "That did not go through. Please try again.");
}

/** The poster QR: read the menu, nothing else. */
export default function GuestMenu() {
  const { slug } = useParams();
  return <Menu slug={slug!} />;
}

type Tab = "menu" | "order" | "bill" | "bell";

/** The table QR: menu, order, bill and bell for this one table. */
export function TableMenu() {
  const { slug } = useParams();
  const table = useQuery<TableInfo>({ queryKey: ["guest-table", slug], refetchInterval: 5_000, queryFn: () => get<TableInfo>(`/api/public/table/${slug}`) });
  const [tab, setTab] = useState<Tab>("menu");
  const [cart, setCart] = useState<Line[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rate, setRate] = useState(false);
  const t = table.data;
  if (table.isLoading) return <Loading />;
  if (!t) return <Empty>{(table.error as Error).message}. Please ask the staff.</Empty>;

  const change = (line: Omit<Line, "qty">, by: number) => setCart((c) => {
    const had = c.find((x) => x.key === line.key);
    if (!had) return by > 0 ? [...c, { ...line, qty: 1 }] : c;
    return c.map((x) => (x.key === line.key ? { ...x, qty: Math.min(10, x.qty + by) } : x)).filter((x) => x.qty > 0);
  });
  const act = async (url: string, body: unknown, after?: () => void) => {
    setBusy(true); setError("");
    try { await send(url, body); after?.(); } catch (e) { setError((e as Error).message); }
    await table.refetch(); setBusy(false);
  };
  const count = cart.reduce((a, c) => a + c.qty, 0);
  const sum = cart.reduce((a, c) => a + c.qty * c.price, 0);
  // once the bill is asked for, invite remarks, one time per visit
  const call = (kind: string) => act(`/api/public/table/${slug}/call`, { kind }, () => { if (kind === "bill" && !sessionStorage.getItem(`rated:${slug}`)) setRate(true); });
  const calling = t.call && <div className={`note ${t.call.answered ? "good" : "warn"}`} role="status"><strong>{t.call.answered ? "Someone is on the way." : "Staff have been called. Please wait a moment."}</strong></div>;
  const asked = t.order && (
    <div className={`note ${t.order.status === "accepted" ? "good" : "warn"}`} role="status">
      <strong>{t.order.status === "waiting" ? "Order sent to the staff. Waiting for them to confirm." : t.order.status === "accepted" ? "Your order is in the kitchen." : "Staff will come to you about your order."}</strong>
      <div>{t.order.items.join(", ")}</div>
    </div>
  );
  const TABS: [Tab, string, React.ReactNode, number][] = [["menu", "Menu", Icon.list, 0], ["order", "Order", Icon.bag, count], ["bill", "Bill", Icon.bill, 0], ["bell", "Bell", Icon.bell, 0]];

  return (
    <>
      {tab === "menu" ? <Menu slug={t.menu} table={t.table} cart={cart} change={change} /> : (
        <main className="guest at-table">
          <header><div><h1>Table {t.table}</h1></div></header>
          {error && <div className="note warn" role="alert">{error}</div>}
          {tab === "order" && <>
            {asked}
            {!cart.length && !t.order && <Empty>Nothing picked yet. Add items from the menu.</Empty>}
            <ul>{cart.map((c) => (
              <li key={c.key}>
                <div className="grow"><b>{c.label}</b><div className="muted small">{rs(c.price * c.qty)}</div></div>
                <div className="qty"><button aria-label={`One less ${c.label}`} onClick={() => change(c, -1)}>−</button><b>{c.qty}</b><button aria-label={`One more ${c.label}`} onClick={() => change(c, 1)}>+</button></div>
              </li>
            ))}</ul>
            {cart.length > 0 && <div className="col" style={{ marginTop: 12 }}>
              <input aria-label="Note for the staff" placeholder="Note, e.g. less spicy" maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="row sp"><span className="muted">Before service charge and VAT</span><b>{rs(sum)}</b></div>
              <button className="btn primary lg" disabled={busy || t.order?.status === "waiting"} onClick={() => act(`/api/public/table/${slug}/order`, { note: note || undefined, lines: cart.map((c) => ({ menuItemId: c.item.id, qty: c.qty, optionIds: c.optionIds })) }, () => { setCart([]); setNote(""); })}>{Icon.send}Send order</button>
            </div>}
          </>}
          {tab === "bill" && <>
            {!t.bills.length && <Empty>Nothing on this table’s bill yet.</Empty>}
            {t.bills.map((b, k) => (
              <section key={k} aria-label={`Bill ${k + 1}`}>
                <ul>{b.lines.map((l, i) => <li key={i}><div className="grow">{l.qty} × {l.name}</div><div className="price">{rs(l.amount)}</div></li>)}</ul>
                <dl className="totals">
                  {b.discount > 0 && <><dt>Discount</dt><dd>−{rs(b.discount)}</dd></>}
                  {b.service > 0 && <><dt>Service charge</dt><dd>{rs(b.service)}</dd></>}
                  {b.vat > 0 && <><dt>VAT</dt><dd>{rs(b.vat)}</dd></>}
                  <dt className="big">Total so far</dt><dd className="bigv">{rs(b.total)}</dd>
                </dl>
              </section>
            ))}
            {calling}
            {t.bills.length > 0 && <button className="btn lg" style={{ width: "100%", marginTop: 12 }} onClick={() => setRate(true)}>Rate your visit</button>}
            {t.bills.length > 0 && (!t.call || t.call.answered || t.call.kind !== "bill") && <button className="btn primary lg" style={{ width: "100%", marginTop: 12 }} disabled={busy} onClick={() => call("bill")}>{Icon.bill}Ask for the bill</button>}
          </>}
          {tab === "bell" && <div className="col">
            {calling}
            {(!t.call || t.call.answered) && <>
              <button className="bigbell" disabled={busy} onClick={() => call("waiter")}>{Icon.bell}<span>Call waiter</span></button>
              <button className="btn lg" disabled={busy} onClick={() => call("water")}>Ask for water</button>
            </>}
            {t.phone && <a className="phonelink" href={`tel:${t.phone.replace(/[^+0-9]/g, "")}`}>{Icon.phone} Or phone us: {t.phone}</a>}
          </div>}
        </main>
      )}
      {rate && <Feedback slug={slug!} review={t.review} onClose={() => { sessionStorage.setItem(`rated:${slug}`, "1"); setRate(false); }} />}
      <nav className="gtabs" aria-label="Table">
        {TABS.map(([key, label, icon, n]) => <button key={key} className={tab === key ? "on" : ""} aria-current={tab === key ? "page" : undefined} onClick={() => { setError(""); setTab(key); }}>{icon}<span>{label}</span>{n > 0 && <i className="badge">{n}</i>}</button>)}
      </nav>
    </>
  );
}

function Menu({ slug, table, cart, change }: { slug: string; table?: string; cart?: Line[]; change?: (l: Omit<Line, "qty">, by: number) => void }) {
  const menu = useQuery<MenuData>({ queryKey: ["guest-menu", slug], refetchInterval: 60_000, queryFn: () => get<MenuData>(`/api/public/menu/${slug}`) });
  const [q, setQ] = useState("");
  const [picking, setPicking] = useState<Item | null>(null);
  const [looking, setLooking] = useState<Item | null>(null);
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
  const add = (item: Item, optionIds: string[] = []) => {
    const opts = item.options.filter((o) => optionIds.includes(o.id));
    change!({ key: `${item.id}|${[...optionIds].sort().join(",")}`, item, optionIds, label: opts.length ? `${item.name} (${opts.map((o) => o.name).join(", ")})` : item.name, price: item.price + opts.reduce((a, o) => a + o.price_delta, 0) }, 1);
    setPicking(null);
  };

  return (
    <main className={`guest ${table ? "at-table" : ""}`}>
      <header>
        {m.logo && <img className="outlet-logo" src={m.logo} alt="" />}
        <div><h1>{m.name}</h1>{table ? <b>Table {table}</b> : m.address && <div className="muted small">{m.address}</div>}</div>
      </header>
      <div className="gbar">
        <input type="search" aria-label="Search the menu" placeholder="Search the menu" value={q} onChange={(e) => setQ(e.target.value)} />
        {!find && <nav aria-label="Categories">{sections.map((c) => <button key={c.id} className="cat" onClick={() => document.getElementById(c.id)?.scrollIntoView({ behavior: "smooth" })}>{c.name}</button>)}</nav>}
      </div>
      {sections.map((c) => (
        <section key={c.id} id={c.id} aria-label={c.name}>
          <h2>{c.name}</h2>
          <ul>{c.items.map((i) => {
            const n = cart?.filter((x) => x.item.id === i.id).reduce((a, x) => a + x.qty, 0) ?? 0;
            return (
              <li key={i.id} className={i.available ? "" : "off"}>
                {i.photo && <button className="thumb big" aria-label={`Photo of ${i.name}`} onClick={() => setLooking(i)}><img src={photoUrl(i.photo)} alt="" loading="lazy" /></button>}
                <div className="grow">
                  <b>{i.name}</b>
                  {i.note && <div className="muted small">{i.note}</div>}
                  {i.options.length > 0 && <div className="muted small">{i.options.map((o) => (o.kind === "variant" ? `${o.name} ${rs(i.price + o.price_delta)}` : `+ ${o.name}${o.price_delta ? ` ${rs(o.price_delta)}` : ""}`)).join(" · ")}</div>}
                </div>
                <div className="price">
                  {rs(i.price)}
                  {!i.available ? <span className="chip gray">Sold out</span> : change && <button className="btn outline sm" aria-label={`Add ${i.name}`} onClick={() => (i.options.length ? setPicking(i) : add(i))}>{n ? `Add (${n})` : "Add"}</button>}
                </div>
              </li>
            );
          })}</ul>
        </section>
      ))}
      {!sections.length && <Empty>{find ? "Nothing matches that." : "The menu is being prepared."}</Empty>}
      <p className="hint">Prices in Nepali rupees. Service charge and VAT may be added to the bill.</p>
      {looking && <Modal title={looking.name} onClose={() => setLooking(null)}><img className="dishphoto" src={photoUrl(looking.photo!)} alt={looking.name} /></Modal>}
      {picking && <Pick item={picking} onClose={() => setPicking(null)} onAdd={(ids) => add(picking, ids)} />}
    </main>
  );
}

function Pick({ item, onClose, onAdd }: { item: Item; onClose: () => void; onAdd: (ids: string[]) => void }) {
  const [size, setSize] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const sizes = item.options.filter((o) => o.kind === "variant");
  return (
    <Modal title={item.name} onClose={onClose}>
      {sizes.length > 0 && <div className="col">
        <label className="check"><input type="radio" name="size" checked={!size} onChange={() => setSize("")} />Regular · {rs(item.price)}</label>
        {sizes.map((o) => <label key={o.id} className="check"><input type="radio" name="size" checked={size === o.id} onChange={() => setSize(o.id)} />{o.name} · {rs(item.price + o.price_delta)}</label>)}
      </div>}
      {item.options.filter((o) => o.kind === "addon").map((o) => <label key={o.id} className="check"><input type="checkbox" checked={extras.includes(o.id)} onChange={(e) => setExtras(e.target.checked ? [...extras, o.id] : extras.filter((x) => x !== o.id))} />{o.name}{o.price_delta ? ` (+${rs(o.price_delta)})` : ""}</label>)}
      <button className="btn primary lg" onClick={() => onAdd([...(size ? [size] : []), ...extras])}>Add to order</button>
    </Modal>
  );
}

function Feedback({ slug, review, onClose }: { slug: string; review: string | null; onClose: () => void }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"ask" | "busy" | "done">("ask");
  const [error, setError] = useState("");
  const submit = async () => {
    setState("busy"); setError("");
    try { await send(`/api/public/table/${slug}/feedback`, { rating, comment: comment || undefined }); setState("done"); }
    catch (e) { setError((e as Error).message); setState("ask"); }
  };
  // the Google button is offered to everyone, whatever they rated: asking only happy guests breaks Google's rules
  const google = review && <a className="btn lg linkish" href={review} target="_blank" rel="noreferrer">Review us on Google</a>;
  return (
    <Modal title={state === "done" ? "Thank you" : "Your bill is coming. How was it?"} onClose={onClose}>
      {state === "done" ? <p className="hint">Your remarks are with our team.</p> : <>
        <div className="stars" role="radiogroup" aria-label="Rating">{[1, 2, 3, 4, 5].map((n) => <button key={n} role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} className={n <= rating ? "on" : ""} onClick={() => setRating(n)}>★</button>)}</div>
        <textarea aria-label="Remarks" placeholder="Remarks for us (optional)" maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />
        {error && <div className="note warn" role="alert">{error}</div>}
        <button className="btn primary lg" disabled={!rating || state === "busy"} onClick={submit}>Send remarks</button>
      </>}
      {google}
    </Modal>
  );
}
