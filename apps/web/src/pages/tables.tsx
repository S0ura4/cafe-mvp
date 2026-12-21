import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { post, rs, useAct, useGet } from "../lib";
import { Shell } from "../shell";
import { useSession } from "../session";
import { Chip, Field, Loading, Modal } from "../ui";

interface Tbl { id: string; name: string; seats: number; area_id: string; status: "free" | "occupied" | "bill_printed"; order_id: string | null; total: number; waiter_name: string | null; guests: number | null; minutes: number | null }

export default function Tables() {
  const { me, outlet, can, logout } = useSession();
  const nav = useNavigate();
  const floor = useGet<{ areas: { id: string; name: string }[]; tables: Tbl[] }>("/floor");
  const [area, setArea] = useState<string | null>(null);
  const [pick, setPick] = useState<Tbl | null>(null);
  const [guests, setGuests] = useState(2);
  const [other, setOther] = useState<null | "takeaway" | "phone">(null);
  const [contact, setContact] = useState("");
  const [manage, setManage] = useState(false);
  const isWaiter = me.user.role === "waiter";

  const open = useAct((b: { kind: string; tableId?: string; guests?: number; contact?: string }) => post<{ id: string }>("/orders", b), { onDone: (r) => nav(`/order/${r.id}`) });

  if (!floor.data) return <Loading />;
  const areas = floor.data.areas;
  const cur = area ?? areas[0]?.id;
  const tables = floor.data.tables.filter((t) => t.area_id === cur);

  const body = (
    <div className={isWaiter ? "phone" : "page"} style={isWaiter ? undefined : { maxWidth: 560 }}>
      {isWaiter ? (
        <header>
          <div className="grow"><div style={{ fontFamily: "var(--head)", fontWeight: 700, fontSize: 20 }}>Tables</div><div className="muted small">{me.user.name} · {outlet.name}</div></div>
          <button className="btn sm" onClick={logout}>Log out</button>
        </header>
      ) : <h1 style={{ fontSize: 24 }}>Tables</h1>}
      <nav className="cats" aria-label="Areas">
        {areas.map((a) => <button key={a.id} className={`cat ${a.id === cur ? "on" : ""}`} onClick={() => setArea(a.id)}>{a.name}</button>)}
      </nav>
      <div className="tgrid">
        {tables.map((t) => (
          <button key={t.id} className={`tcard ${t.status}`} onClick={() => (t.order_id ? nav(`/order/${t.order_id}`) : (setGuests(2), setPick(t)))}>
            <b>{t.name}</b>
            <span className="small">{t.status === "free" ? `Free · ${t.seats} seats` : t.status === "bill_printed" ? "Bill requested" : `Occupied · ${t.minutes ?? 0} min`}</span>
            {t.order_id && <span className="small bold">{rs(t.total)}</span>}
            {t.waiter_name && <span className="tiny muted">{t.waiter_name}</span>}
          </button>
        ))}
        {!tables.length && <div className="empty" style={{ gridColumn: "1/-1" }}>No tables in this area yet.</div>}
      </div>
      <div className="row" style={{ padding: "12px 16px" }}>
        <button className="btn grow" onClick={() => { setContact(""); setOther("takeaway"); }}>Takeaway</button>
        <button className="btn grow" onClick={() => { setContact(""); setOther("phone"); }}>Phone order</button>
        {can("tables.manage") && <button className="btn grow" onClick={() => setManage(true)}>Edit tables</button>}
      </div>
      <div className="row" style={{ padding: "0 16px 16px" }}><Chip kind="">Free</Chip><Chip kind="green">Occupied</Chip><Chip kind="amber">Bill requested</Chip></div>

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
      {manage && <ManageTables areas={areas} tables={floor.data.tables} onClose={() => setManage(false)} />}
    </div>
  );
  return isWaiter ? body : <Shell>{body}</Shell>;
}

function ManageTables({ areas, tables, onClose }: { areas: { id: string; name: string }[]; tables: Tbl[]; onClose: () => void }) {
  const [area, setArea] = useState(areas[0]?.id ?? "");
  const [name, setName] = useState("");
  const [seats, setSeats] = useState(4);
  const [newArea, setNewArea] = useState("");
  const addT = useAct(() => post("/floor/tables", { areaId: area, name, seats }), { ok: "Table added", onDone: () => setName("") });
  const addA = useAct(() => post("/floor/areas", { name: newArea }), { ok: "Area added", onDone: () => setNewArea("") });
  const del = useAct((id: string) => post(`/floor/tables/${id}`, {}, "DELETE"), { ok: "Table removed" });
  return (
    <Modal title="Edit tables" onClose={onClose} wide>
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
