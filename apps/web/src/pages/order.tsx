import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { MoveMergeModal, SplitModal } from "../orderops";
import { NavButton, Shell } from "../shell";
import { ApiError, post, rs, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { photoUrl, Chip, Field, Icon, Loading, Modal, useToast } from "../ui";

interface Opt { id: string; kind: "variant" | "addon"; name: string; price_delta: number }
interface Item { id: string; category_id: string; station: string; name: string; note: string | null; photo: string | null; price: number; available: boolean; stock_qty: number | null; options: Opt[] }
interface Cart { key: string; item: Item; optionIds: string[]; label: string; price: number; qty: number }

const REASONS = ["Guest changed mind", "Wrong item entered", "Kitchen ran out", "Served wrong dish", "Long wait"];
const KIND: Record<string, string> = { dine_in: "Dine-in", takeaway: "Takeaway", phone: "Phone order", room_service: "Room service" };

export default function Order() {
  const { id } = useParams();
  const nav = useNavigate();
  const { me, outlet } = useSession();
  const order = useGet<any>(`/orders/${id}`);
  const menu = useGet<{ popular: string[]; categories: { id: string; name: string }[]; items: Item[] }>("/menu");
  const [cat, setCat] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<Cart[]>([]);
  const [note, setNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [optFor, setOptFor] = useState<Item | null>(null);
  const [sentOpen, setSentOpen] = useState(false);
  const [cancelLine, setCancelLine] = useState<any>(null);
  const [op, setOp] = useState<null | "split" | "move">(null);
  const toast = useToast();

  const send = useAct(() => post<{ toPrepare: number }>(`/orders/${id}/send`, { note: note || undefined, lines: cart.map((c) => ({ menuItemId: c.item.id, qty: c.qty, optionIds: c.optionIds })) }),
    { onDone: (r: any) => { toast(r.toPrepare ? "Sent to be prepared" : "Added to the bill", "ok"); setCart([]); setNote(""); nav(home); } });

  const o = order.data;
  const popular = menu.data?.popular ?? [];
  const cats = [...(popular.length ? [{ id: "popular", name: "Popular" }] : []), ...(menu.data?.categories ?? [])];
  const items = useMemo(() => {
    const all = menu.data?.items ?? [];
    if (q.trim()) return all.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()));
    const open = cat ?? cats[0]?.id;
    if (open === "popular") return popular.flatMap((id) => all.filter((i) => i.id === id));
    return all.filter((i) => i.category_id === open);
  }, [menu.data, q, cat, cats]);
  if (!o || !menu.data) return <Shell title="Order"><Loading /></Shell>;
  // one predictable way back, never browser history (which could be anywhere)
  const home = me.perms.includes("order.create") ? "/tables" : "/billing";

  const qtyOf = (itemId: string) => cart.filter((c) => c.item.id === itemId).reduce((a, c) => a + c.qty, 0);
  const add = (item: Item, optionIds: string[] = []) => {
    const opts = item.options.filter((x) => optionIds.includes(x.id));
    const key = item.id + "|" + [...optionIds].sort().join(",");
    const price = item.price + opts.reduce((a, x) => a + x.price_delta, 0);
    setCart((c) => (c.some((x) => x.key === key) ? c.map((x) => (x.key === key ? { ...x, qty: x.qty + 1 } : x)) : [...c, { key, item, optionIds, label: opts.length ? `${item.name} (${opts.map((x) => x.name).join(", ")})` : item.name, price, qty: 1 }]));
  };
  const dec = (itemId: string) => setCart((c) => { const i = [...c].reverse().findIndex((x) => x.item.id === itemId); if (i < 0) return c; const idx = c.length - 1 - i; return c.map((x, j) => (j === idx ? { ...x, qty: x.qty - 1 } : x)).filter((x) => x.qty > 0); });
  // the last round is everything sent in one go; sold-out dishes are left off and named
  const newest = o.lines.reduce((m: string, l: any) => (l.created_at > m ? l.created_at : m), "");
  const lastRound: any[] = o.lines.filter((l: any) => l.created_at === newest);
  const repeat = () => {
    const skipped: string[] = [];
    for (const l of lastRound) {
      const item = menu.data!.items.find((i) => i.id === l.menu_item_id);
      if (!item || !item.available || (item.stock_qty !== null && item.stock_qty < l.qty)) { skipped.push(l.name); continue; }
      const ids = item.options.filter((x) => (l.options ?? []).includes(x.name)).map((x) => x.id);
      for (let n = 0; n < l.qty; n++) add(item, ids);
    }
    if (skipped.length) toast(`Not available now: ${skipped.join(", ")}`, "err");
  };
  const count = cart.reduce((a, c) => a + c.qty, 0);
  const sub = cart.reduce((a, c) => a + c.qty * c.price, 0);
  const sent = o.lines.length;
  const closed = o.status !== "open";
  const noPrep = count > 0 && cart.every((c) => c.item.station === "direct");
  const sentQty = o.lines.reduce((a: number, l: any) => a + l.qty, 0);

  return (
    <Shell ownHeader>
    <div className="phone">
      <header>
        <button className="iconbtn" aria-label="Back" onClick={() => nav(home)}>{Icon.back}</button>
        <div className="grow">
          <div style={{ fontFamily: "var(--head)", fontWeight: 700, fontSize: 20 }}>{o.table_name ? `Table ${o.table_name}${o.area_name ? ` · ${o.area_name}` : ""}` : o.label}</div>
          <div className="muted small">{KIND[o.kind]} · {o.guests} guest{o.guests > 1 ? "s" : ""} · Waiter: {o.waiter_name?.split(" ")[0]} · Order #{o.order_no}</div>
        </div>
        <NavButton />
      </header>
      {!closed && sent > 0 && (
        <div className="tools">
          <button onClick={() => setSentOpen(true)}>{Icon.list}Sent ({sent})</button>
          <button disabled={sentQty < 2} onClick={() => setOp("split")}>{Icon.split}Split</button>
          <button onClick={() => setOp("move")}>{Icon.merge}Merge / move</button>
          {me.perms.includes("bill.pay") && <button onClick={() => nav(`/billing/${o.id}`)}>{Icon.bill}Bill</button>}
        </div>
      )}

      <div style={{ padding: "12px 16px 4px" }}>
        <label htmlFor="search" className="sr">Search menu</label>
        <input id="search" placeholder="Search menu: momo, chiya…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!q && <nav className="cats" aria-label="Menu categories">{cats.map((c) => <button key={c.id} className={`cat ${(cat ?? cats[0]?.id) === c.id ? "on" : ""}`} onClick={() => setCat(c.id)}>{c.name}</button>)}</nav>}

      <div style={{ flex: 1, padding: "4px 16px 8px", display: "flex", flexDirection: "column", gap: 8 }}>
        {closed && <div className="note warn"><strong>This order is {o.status === "to_room" ? "charged to a room" : o.status}.</strong> It cannot be changed.</div>}
        {items.map((it) => {
          const n = qtyOf(it.id);
          const out = !it.available || (it.stock_qty !== null && it.stock_qty <= 0);
          return (
            <div key={it.id} className={`mitem ${out ? "off" : ""}`}>
              {it.photo && <img className="thumb" src={photoUrl(it.photo)} alt="" loading="lazy" />}
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{it.name}{it.station === "direct" && <span className="chip gray" style={{ marginLeft: 8 }}>No prep</span>}</div>
                <div className="muted small">{it.note}{it.options.length ? " · options" : ""}</div>
                <div style={{ fontSize: 14, fontWeight: 600, marginTop: 4 }}>Rs. {(it.price / 100).toLocaleString("en-IN")}{it.stock_qty !== null && it.stock_qty <= 10 && it.stock_qty > 0 ? <span className="chip amber" style={{ marginLeft: 8 }}>{it.stock_qty} left</span> : null}</div>
              </div>
              {out ? <Chip kind="gray">Unavailable</Chip> : closed ? null : n > 0 ? (
                <div className="qty"><button aria-label={`Remove one ${it.name}`} onClick={() => dec(it.id)}>−</button><b>{n}</b><button className="plus" aria-label={`Add one ${it.name}`} onClick={() => (it.options.length ? setOptFor(it) : add(it))}>+</button></div>
              ) : (
                <button className="btn outline" onClick={() => (it.options.length ? setOptFor(it) : add(it))}>Add</button>
              )}
            </div>
          );
        })}
        {!items.length && <div className="empty">Nothing matches “{q}”.</div>}
      </div>

      {!closed && (
        <footer>
          <div className="row sp small muted">
            <span>{count} new item{count === 1 ? "" : "s"}{note ? ` · note: ${note}` : ""}</span>
            <button className="btn sm" style={{ border: 0, background: "none", color: "var(--teal-ink)", textDecoration: "underline" }} onClick={() => setSentOpen(true)}>Sent earlier: {sent} item{sent === 1 ? "" : "s"}</button>
          </div>
          <div className="row sp" style={{ alignItems: "baseline" }}>
            <span className="muted small">Subtotal (before {outlet.service_charge_bp / 100}% service{outlet.vat_bp ? ` + ${outlet.vat_bp / 100}% VAT` : ""})</span>
            <span style={{ fontFamily: "var(--head)", fontSize: 22, fontWeight: 700 }}>{rs(sub)}</span>
          </div>
          {!count && lastRound.length > 0 && <button className="btn repeat" onClick={repeat}>Repeat last round: {lastRound.map((l) => `${l.qty} × ${l.name}`).join(", ")}</button>}
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <button className="btn" style={{ flex: 1, height: 52, borderRadius: 14 }} onClick={() => setNoteOpen(true)}>{Icon.note}Note</button>
            <button className="btn primary" style={{ flex: 2, height: 52, borderRadius: 14, fontSize: 16 }} disabled={!count || send.isPending} onClick={() => send.mutate(undefined)}>{send.isPending ? "Sending…" : <>{Icon.send}{noPrep ? "Add to bill" : "Send order"}</>}</button>
          </div>
        </footer>
      )}
      {closed && <footer><button className="btn lg" onClick={() => setSentOpen(true)}>View items ({sent})</button></footer>}

      {noteOpen && (
        <Modal title="Note for the kitchen" onClose={() => setNoteOpen(false)}>
          <div className="row">{["less spicy", "no onion", "extra spicy", "pack separately", "no sugar"].map((n) => <button key={n} className="tab" onClick={() => setNote(n)}>{n}</button>)}</div>
          <Field label="Your note"><textarea value={note} onChange={(e) => setNote(e.target.value)} autoFocus /></Field>
          <button className="btn primary lg" onClick={() => setNoteOpen(false)}>Save note</button>
        </Modal>
      )}
      {optFor && <OptionPicker item={optFor} onClose={() => setOptFor(null)} onAdd={(ids) => { add(optFor, ids); setOptFor(null); }} />}
      {sentOpen && (
        <Modal title="Sent to kitchen" onClose={() => setSentOpen(false)}>
          {!o.lines.length && <div className="empty">Nothing sent yet.</div>}
          {o.lines.map((l: any) => (
            <div key={l.id} className="row sp" style={{ borderBottom: "1px solid var(--line2)", paddingBottom: 8 }}>
              <div className="grow"><b>{l.qty} × {l.name}</b><div className="muted small">{rs(l.unit_price * l.qty)}</div></div>
              {!closed && <button className="btn sm danger" onClick={() => { setSentOpen(false); setCancelLine(l); }}>Cancel</button>}
            </div>
          ))}
          {o.calc && <div className="row sp bold"><span>Total with tax</span><span>{rs(o.calc.grandTotal)}</span></div>}
          {!closed && me.perms.includes("bill.pay") && <button className="btn primary" onClick={() => nav(`/billing/${o.id}`)}>Go to bill</button>}
          {!closed && !o.bill_requested && <button className="btn" onClick={async () => { await post(`/orders/${o.id}/bill-request`); order.refetch(); setSentOpen(false); }}>Guest asked for the bill</button>}
        </Modal>
      )}
      {op === "split" && <SplitModal o={o} onClose={() => setOp(null)} onDone={(nid) => nav(`/order/${nid}`)} />}
      {op === "move" && <MoveMergeModal o={o} onClose={() => setOp(null)} onDone={() => order.refetch()} />}
      {cancelLine && <CancelLine orderId={o.id} line={cancelLine} onClose={() => setCancelLine(null)} />}
    </div>
    </Shell>
  );
}

function OptionPicker({ item, onClose, onAdd }: { item: Item; onClose: () => void; onAdd: (ids: string[]) => void }) {
  const variants = item.options.filter((o) => o.kind === "variant");
  const addons = item.options.filter((o) => o.kind === "addon");
  const [v, setV] = useState<string>("");
  const [a, setA] = useState<string[]>([]);
  const price = item.price + [...variants.filter((x) => x.id === v), ...addons.filter((x) => a.includes(x.id))].reduce((s, x) => s + x.price_delta, 0);
  return (
    <Modal title={item.name} onClose={onClose}>
      {variants.length > 0 && <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="small muted" style={{ marginBottom: 6 }}>Size</legend>
        <div className="col">
          <label className="check"><input type="radio" name="v" checked={v === ""} onChange={() => setV("")} />Regular · {rs(item.price)}</label>
          {variants.map((o) => <label key={o.id} className="check"><input type="radio" name="v" checked={v === o.id} onChange={() => setV(o.id)} />{o.name} · {rs(item.price + o.price_delta)}</label>)}
        </div></fieldset>}
      {addons.length > 0 && <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="small muted" style={{ marginBottom: 6 }}>Add-ons</legend>
        <div className="col">{addons.map((o) => <label key={o.id} className="check"><input type="checkbox" checked={a.includes(o.id)} onChange={(e) => setA(e.target.checked ? [...a, o.id] : a.filter((x) => x !== o.id))} />{o.name}{o.price_delta ? ` (+${rs(o.price_delta)})` : ""}</label>)}</div></fieldset>}
      <button className="btn primary lg" onClick={() => onAdd([...(v ? [v] : []), ...a])}>Add · {rs(price)}</button>
    </Modal>
  );
}

function CancelLine({ orderId, line, onClose }: { orderId: string; line: any; onClose: () => void }) {
  const [reason, setReason] = useState(REASONS[0]!);
  const [other, setOther] = useState("");
  const [pin, setPin] = useState("");
  const [needPin, setNeedPin] = useState(false);
  const act = useAct(() => post(`/orders/${orderId}/lines/${line.id}/cancel`, { reason: reason === "Other" ? other : reason, managerPin: pin || undefined }), { ok: "Item cancelled", onDone: onClose });
  return (
    <Modal title={`Cancel ${line.qty} × ${line.name}`} onClose={onClose}>
      <p className="hint">The kitchen is told, stock is returned, and the cancellation is recorded with your name.</p>
      <Field label="Reason (required)"><select value={reason} onChange={(e) => setReason(e.target.value)}>{[...REASONS, "Other"].map((r) => <option key={r}>{r}</option>)}</select></Field>
      {reason === "Other" && <Field label="Write the reason"><input value={other} onChange={(e) => setOther(e.target.value)} /></Field>}
      {needPin && <Field label="Manager PIN (needed for items this large)"><input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} autoFocus /></Field>}
      <button className="btn danger lg" disabled={act.isPending || (reason === "Other" && other.trim().length < 2)}
        onClick={() => act.mutate(undefined, { onError: (e) => { if ((e as ApiError).status === 403 && /PIN/.test(e.message)) setNeedPin(true); } })}>Cancel item</button>
    </Modal>
  );
}
