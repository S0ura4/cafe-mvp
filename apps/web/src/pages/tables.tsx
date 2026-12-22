import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { post, rs, useAct, useGet } from "../lib";
import { Shell } from "../shell";
import { useSession } from "../session";
import { ACCENTS } from "../theme";
import { Field, Icon, Loading, Modal } from "../ui";

interface Bill { id: string; order_no: string; total: number; guests: number }
interface Tbl { id: string; name: string; seats: number; area_id: string; status: "free" | "occupied" | "bill_printed"; order_id: string | null; total: number; waiter_name: string | null; guests: number | null; minutes: number | null; orders: Bill[] }
interface Call { id: string; table_id: string; kind: string; age_min: number; note: string | null; items: { qty: number; name: string }[] | null }
const ASKS: Record<string, string> = { waiter: "wants a waiter", bill: "wants the bill", water: "wants water", order: "wants to order" };
interface Area { id: string; name: string; color: string | null }
const STATE = { free: "Free", occupied: "Occupied", bill_printed: "Bill requested" };

export default function Tables() {
  const { can } = useSession();
  const nav = useNavigate();
  const floor = useGet<{ areas: Area[]; tables: Tbl[]; calls: Call[] }>("/floor");
  const [area, setArea] = useState<string | null>(null);
  const [pick, setPick] = useState<Tbl | null>(null);
  const [bills, setBills] = useState<Tbl | null>(null);
  const [guests, setGuests] = useState(2);
  const [other, setOther] = useState<null | "takeaway" | "phone">(null);
  const [contact, setContact] = useState("");
  const [manage, setManage] = useState(false);
  const answer = useAct((id: string) => post(`/calls/${id}/answer`), { ok: "Marked as answered" });
  const accept = useAct((id: string) => post(`/calls/${id}/accept`), { ok: "Sent to kitchen" });
  const decline = useAct((id: string) => post(`/calls/${id}/decline`), { ok: "Order declined. Please tell the table." });
  const [merging, setMerging] = useState<string[] | null>(null); // order ids, the first keeps the bill

  const open = useAct((b: { kind: string; tableId?: string; guests?: number; contact?: string }) => post<{ id: string }>("/orders", b), { onDone: (r) => nav(`/order/${r.id}`) });
  const merge = useAct((ids: string[]) => post(`/orders/${ids[0]}/absorb`, { orderIds: ids.slice(1) }), { ok: "Tables merged into one bill", onDone: () => setMerging(null) });

  if (!floor.data) return <Shell><Loading /></Shell>;
  const { areas, tables, calls } = floor.data;
  const cur = area ?? areas[0]?.id;
  const busy = tables.filter((t) => t.order_id);
  const nameOf = (orderId: string) => tables.find((t) => t.orders.some((b) => b.id === orderId))?.name ?? "?";
  const chosen = (merging ?? []).filter((id) => busy.some((t) => t.orders.some((b) => b.id === id)));

  const tap = (t: Tbl) => {
    if (merging) {
      const ids = t.orders.map((b) => b.id);
      if (ids.length) setMerging(chosen.includes(ids[0]!) ? chosen.filter((x) => !ids.includes(x)) : [...chosen, ...ids]);
    } else if (t.orders.length > 1) setBills(t);
    else if (t.order_id) nav(`/order/${t.order_id}`);
    else { setGuests(2); setPick(t); }
  };

  return (
    <Shell title="Tables">
      <main className="floor">
        <nav className="cats" aria-label="Areas">
          {areas.map((a) => {
            const n = busy.filter((t) => t.area_id === a.id).length;
            return <button key={a.id} className={`cat ${a.id === cur ? "on" : ""}`} onClick={() => setArea(a.id)}>{a.color && <i className="dot" style={{ background: a.color }} />}{a.name}{n > 0 && <span className="n">{n}</span>}</button>;
          })}
        </nav>
        {calls.map((c) => (
          <div key={c.id} className="callrow" role="status">
            {Icon.bell}<span className="grow"><b>Table {tables.find((t) => t.id === c.table_id)?.name}</b> {ASKS[c.kind]} · {c.age_min} min{c.items && <span className="callitems">{c.items.map((i) => `${i.qty} × ${i.name}`).join(", ")}{c.note ? ` · ${c.note}` : ""}</span>}</span>
            {c.kind === "order" ? (
              <>
                <button className="btn primary sm" disabled={accept.isPending} onClick={() => accept.mutate(c.id)}>Send to kitchen</button>
                <button className="btn sm" disabled={decline.isPending} onClick={() => decline.mutate(c.id)}>Decline</button>
              </>
            ) : <button className="btn primary sm" disabled={answer.isPending} onClick={() => answer.mutate(c.id)}>On my way</button>}
          </div>
        ))}
        {merging && <div className="note warn"><strong>Tap the tables to join.</strong> The first one you tap keeps the bill; the others become free.</div>}
        <div className="tgrid">
          {tables.filter((t) => t.area_id === cur).map((t) => {
            const sel = t.orders.some((b) => chosen.includes(b.id));
            const color = areas.find((a) => a.id === t.area_id)?.color;
            return (
              <button key={t.id} className={`tcard ${t.status} ${sel ? "sel" : ""} ${calls.some((c) => c.table_id === t.id) ? "calling" : ""}`} disabled={!!merging && !t.order_id} aria-pressed={merging ? sel : undefined} onClick={() => tap(t)}>
                {color && <i className="areabar" style={{ background: color }} />}
                <span className="row sp" style={{ width: "100%" }}><b>{t.name}</b><span className="meta">{Icon.users}{t.order_id ? t.orders.reduce((s, b) => s + b.guests, 0) : t.seats}</span></span>
                <span className="state">{STATE[t.status]}{t.orders.length > 1 ? ` · ${t.orders.length} bills` : ""}</span>
                {t.order_id && <span className="row sp" style={{ width: "100%" }}><strong>{rs(t.total)}</strong><span className="meta">{Icon.clock}{t.minutes ?? 0}m</span></span>}
                {sel && chosen.indexOf(t.orders[0]!.id) === 0 && <span className="keeps">Keeps the bill</span>}
              </button>
            );
          })}
          {!tables.some((t) => t.area_id === cur) && <div className="empty" style={{ gridColumn: "1/-1" }}>No tables in this area yet.</div>}
        </div>

        {merging ? (
          <div className="actionbar">
            <button className="btn" onClick={() => setMerging(null)}>Cancel</button>
            <button className="btn primary grow" disabled={chosen.length < 2 || merge.isPending} onClick={() => merge.mutate(chosen)}>{chosen.length < 2 ? "Pick at least 2 bills" : `Merge ${chosen.length} bills into ${nameOf(chosen[0]!)}`}</button>
          </div>
        ) : (
          <div className="tools">
            <button onClick={() => { setContact(""); setOther("takeaway"); }}>{Icon.bag}Takeaway</button>
            <button onClick={() => { setContact(""); setOther("phone"); }}>{Icon.phone}Phone</button>
            <button disabled={busy.length < 1 || busy.reduce((s, t) => s + t.orders.length, 0) < 2} onClick={() => setMerging([])}>{Icon.merge}Merge</button>
            {can("tables.manage") && <button onClick={() => setManage(true)}>{Icon.edit}Edit</button>}
          </div>
        )}

        {bills && (
          <Modal title={`Table ${bills.name}: ${bills.orders.length} bills`} onClose={() => setBills(null)}>
            {bills.orders.map((b) => <button key={b.id} className="obtn" onClick={() => nav(`/order/${b.id}`)}><b>Order #{b.order_no}</b><span className="small muted">{rs(b.total)} · {b.guests} guest{b.guests > 1 ? "s" : ""}</span></button>)}
          </Modal>
        )}
        {pick && (
          <Modal title={`Table ${pick.name}`} onClose={() => setPick(null)}>
            <Field label="How many guests?">
              <div className="qty" style={{ justifyContent: "center" }}>
                <button onClick={() => setGuests(Math.max(1, guests - 1))} aria-label="Fewer">−</button><b style={{ fontSize: 24, minWidth: 48 }}>{guests}</b><button className="plus" onClick={() => setGuests(guests + 1)} aria-label="More">+</button>
              </div>
            </Field>
            <button className="btn primary lg" disabled={open.isPending} onClick={() => open.mutate({ kind: "dine_in", tableId: pick.id, guests })}>Start order</button>
          </Modal>
        )}
        {other && (
          <Modal title={other === "takeaway" ? "Takeaway order" : "Phone order"} onClose={() => setOther(null)}>
            <Field label={other === "phone" ? "Customer phone" : "Customer name or phone (optional)"}><input value={contact} onChange={(e) => setContact(e.target.value)} autoFocus /></Field>
            <button className="btn primary lg" disabled={open.isPending} onClick={() => open.mutate({ kind: other, contact: contact || undefined })}>Start order</button>
          </Modal>
        )}
        {manage && <ManageTables areas={areas} tables={tables} onClose={() => setManage(false)} />}
      </main>
    </Shell>
  );
}

function ManageTables({ areas, tables, onClose }: { areas: Area[]; tables: Tbl[]; onClose: () => void }) {
  const [area, setArea] = useState(areas[0]?.id ?? "");
  const [name, setName] = useState("");
  const [seats, setSeats] = useState(4);
  const [newArea, setNewArea] = useState("");
  const addT = useAct(() => post("/floor/tables", { areaId: area, name, seats }), { ok: "Table added", onDone: () => setName("") });
  const addA = useAct(() => post("/floor/areas", { name: newArea }), { ok: "Area added", onDone: () => setNewArea("") });
  const paint = useAct((v: { id: string; color: string | null }) => post(`/floor/areas/${v.id}`, { color: v.color }, "PUT"));
  const del = useAct((id: string) => post(`/floor/tables/${id}`, {}, "DELETE"), { ok: "Table removed" });
  return (
    <Modal title="Edit tables" onClose={onClose} wide>
      <h3 style={{ fontSize: 15 }}>Area colours</h3>
      {areas.map((a) => (
        <div key={a.id} className="row sp">
          <b>{a.name}</b>
          <div className="swatches" role="group" aria-label={`Colour for ${a.name}`}>
            <button className={`sw auto ${!a.color ? "on" : ""}`} aria-pressed={!a.color} onClick={() => paint.mutate({ id: a.id, color: null })}>None</button>
            {ACCENTS.map((c) => <button key={c.value} className={`sw ${a.color === c.value ? "on" : ""}`} style={{ background: c.value }} aria-label={c.name} aria-pressed={a.color === c.value} onClick={() => paint.mutate({ id: a.id, color: c.value })} />)}
          </div>
        </div>
      ))}
      <h3 style={{ fontSize: 15 }}>Add</h3>
      <div className="fgrid">
        <Field label="Area"><select value={area} onChange={(e) => setArea(e.target.value)}>{areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <Field label="Table name"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. T11" /></Field>
        <Field label="Seats"><input type="number" min={1} value={seats} onChange={(e) => setSeats(+e.target.value)} /></Field>
      </div>
      <button className="btn primary" disabled={!name || !area} onClick={() => addT.mutate(undefined)}>Add table</button>
      <div className="row"><input style={{ maxWidth: 240 }} placeholder="New area, e.g. Garden" value={newArea} onChange={(e) => setNewArea(e.target.value)} /><button className="btn" disabled={!newArea} onClick={() => addA.mutate(undefined)}>Add area</button></div>
      <div className="tablewrap"><table><thead><tr><th>Table</th><th>Area</th><th>Seats</th><th /></tr></thead><tbody>
        {tables.map((t) => <tr key={t.id}><td>{t.name}</td><td>{areas.find((a) => a.id === t.area_id)?.name}</td><td>{t.seats}</td><td className="right"><button className="btn sm danger" disabled={!!t.order_id} onClick={() => del.mutate(t.id)}>Remove</button></td></tr>)}
      </tbody></table></div>
      <p className="hint">Tables that already have bills cannot be removed, to keep the history complete.</p>
    </Modal>
  );
}
