import { useState } from "react";
import { addDays, parseRs, post, rs, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { Chip, Field, Loading, Modal } from "../ui";
import { Page } from "../shell";

const MEAL: Record<string, string> = { room_only: "Room only", bed_breakfast: "Bed & breakfast", half_board: "Half board" };
const CAT: Record<string, string> = { nepali: "Nepali", saarc: "SAARC", foreign: "Foreign" };

export default function HotelSetup() {
  const s = useGet<any>("/hotel/setup");
  const [tab, setTab] = useState<"rooms" | "types" | "rates">("rooms");
  if (!s.data) return <Loading />;
  return (
    <Page>
      <h1 style={{ fontSize: 24 }}>Rooms &amp; rates</h1>
      <div className="tabs"><button className={`tab ${tab === "rooms" ? "on" : ""}`} onClick={() => setTab("rooms")}>Rooms</button><button className={`tab ${tab === "types" ? "on" : ""}`} onClick={() => setTab("types")}>Room types</button><button className={`tab ${tab === "rates" ? "on" : ""}`} onClick={() => setTab("rates")}>Rate plans</button></div>
      {tab === "rooms" && <Rooms s={s.data} />}{tab === "types" && <Types s={s.data} />}{tab === "rates" && <Rates s={s.data} />}
    </Page>
  );
}

function Rooms({ s }: { s: any }) {
  const [f, setF] = useState({ number: "", typeId: s.types[0]?.id ?? "", floor: "1" });
  const add = useAct(() => post("/hotel/rooms", { number: f.number, typeId: f.typeId, floor: parseInt(f.floor, 10) || 1 }), { ok: "Room added", onDone: () => setF({ ...f, number: "" }) });
  const del = useAct((id: string) => post(`/hotel/rooms/${id}`, {}, "DELETE"), { ok: "Room removed" });
  return (
    <section className="card col">
      <div className="row" style={{ alignItems: "flex-end" }}>
        <Field label="Room number"><input value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} style={{ width: 120 }} /></Field>
        <Field label="Type"><select value={f.typeId} onChange={(e) => setF({ ...f, typeId: e.target.value })}>{s.types.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field label="Floor"><input value={f.floor} onChange={(e) => setF({ ...f, floor: e.target.value })} style={{ width: 80 }} /></Field>
        <button className="btn primary" disabled={!f.number || add.isPending} onClick={() => add.mutate(undefined)}>Add room</button>
      </div>
      <div className="tablewrap"><table><thead><tr><th>Room</th><th>Type</th><th>Floor</th><th>Status</th><th /></tr></thead>
        <tbody>{s.rooms.map((r: any) => <tr key={r.id}><td><b>{r.number}</b></td><td>{r.type_name}</td><td>{r.floor}</td><td><Chip kind={r.hk_status === "out_of_order" ? "red" : r.hk_status === "dirty" ? "amber" : "green"}>{r.hk_status.replace(/_/g, " ")}</Chip></td><td className="right"><button className="btn sm danger" onClick={() => del.mutate(r.id)}>Remove</button></td></tr>)}</tbody></table></div>
      <p className="hint">Rooms that have bookings cannot be removed. Take them out of order in Housekeeping instead.</p>
    </section>
  );
}

function Types({ s }: { s: any }) {
  const [edit, setEdit] = useState<any>(null);
  return (
    <section className="card col">
      <div><button className="btn primary" onClick={() => setEdit({})}>+ Add room type</button></div>
      <div className="tablewrap"><table><thead><tr><th>Type</th><th>Code</th><th>Sleeps</th><th>Amenities</th><th className="num">Base rate</th><th /></tr></thead>
        <tbody>{s.types.map((t: any) => <tr key={t.id}><td><b>{t.name}</b></td><td>{t.code}</td><td>{t.capacity}</td><td className="small">{t.amenities.join(", ")}</td><td className="num">{rs(t.base_rate)}</td><td className="right"><button className="btn sm" onClick={() => setEdit(t)}>Edit</button></td></tr>)}</tbody></table></div>
      <p className="hint">Base rate is the room-only price for a Nepali guest. It is used when a rate plan has no price for that room type.</p>
      {edit && <TypeModal t={edit} onClose={() => setEdit(null)} />}
    </section>
  );
}
function TypeModal({ t, onClose }: { t: any; onClose: () => void }) {
  const [f, setF] = useState({ name: t.name ?? "", code: t.code ?? "", capacity: String(t.capacity ?? 2), amenities: (t.amenities ?? []).join(", "), base: t.base_rate ? String(t.base_rate / 100) : "" });
  const body = () => ({ name: f.name, code: f.code, capacity: parseInt(f.capacity, 10) || 1, amenities: f.amenities.split(",").map((x: string) => x.trim()).filter(Boolean), baseRate: parseRs(f.base || "0") });
  const act = useAct(() => (t.id ? post(`/hotel/room-types/${t.id}`, body(), "PUT") : post("/hotel/room-types", body())), { ok: "Saved", onDone: onClose });
  return (
    <Modal title={t.id ? `Edit ${t.name}` : "Add room type"} onClose={onClose}>
      <div className="fgrid"><Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field><Field label="Short code"><input maxLength={6} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label="Sleeps"><input inputMode="numeric" value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field><Field label="Base rate (Rs.)"><input inputMode="decimal" value={f.base} onChange={(e) => setF({ ...f, base: e.target.value })} /></Field></div>
      <Field label="Amenities (comma separated)"><input value={f.amenities} onChange={(e) => setF({ ...f, amenities: e.target.value })} /></Field>
      <button className="btn primary lg" disabled={!f.name || !f.code || !f.base || act.isPending} onClick={() => act.mutate(undefined)}>Save</button>
    </Modal>
  );
}

interface RateRow { roomTypeId: string; guestCategory: string; currency: string; amount: string; weekend: string; seasonStart: string; seasonEnd: string }
function Rates({ s }: { s: any }) {
  const { outlet } = useSession();
  const [planId, setPlanId] = useState(s.plans[0]?.id ?? "");
  const plan = s.plans.find((p: any) => p.id === planId);
  const toRows = (p: any): RateRow[] => (p?.rates ?? []).map((r: any) => ({ roomTypeId: r.room_type_id, guestCategory: r.guest_category, currency: r.currency, amount: String(r.amount / 100), weekend: r.weekend_amount ? String(r.weekend_amount / 100) : "", seasonStart: r.season_start ?? "", seasonEnd: r.season_end ?? "" }));
  const [rows, setRows] = useState<RateRow[]>(() => toRows(plan));
  const [loaded, setLoaded] = useState(planId);
  if (loaded !== planId) { setLoaded(planId); setRows(toRows(plan)); }
  const [newPlan, setNewPlan] = useState({ name: "", meal: "room_only" });
  const save = useAct(() => post(`/hotel/rate-plans/${planId}/rates`, { rates: rows.filter((r) => r.amount !== "").map((r) => ({ roomTypeId: r.roomTypeId, guestCategory: r.guestCategory, currency: r.currency, amount: parseRs(r.amount), weekendAmount: r.weekend ? parseRs(r.weekend) : null, seasonStart: r.seasonStart || null, seasonEnd: r.seasonEnd || null })) }, "PUT"), { ok: "Rates saved" });
  const addPlan = useAct(() => post("/hotel/rate-plans", newPlan), { ok: "Rate plan added", onDone: () => setNewPlan({ name: "", meal: "room_only" }) });
  const up = (i: number, k: keyof RateRow, v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  if (!plan) return <section className="card col"><p>No rate plans yet.</p><div className="row"><input placeholder="Plan name" value={newPlan.name} onChange={(e) => setNewPlan({ ...newPlan, name: e.target.value })} /><button className="btn primary" onClick={() => addPlan.mutate(undefined)}>Add plan</button></div></section>;
  return (
    <section className="card col">
      <div className="row"><div className="tabs">{s.plans.map((p: any) => <button key={p.id} className={`tab ${p.id === planId ? "on" : ""}`} onClick={() => setPlanId(p.id)}>{p.name}</button>)}</div><Chip kind="gray">{MEAL[plan.meal]}</Chip></div>
      <div className="tablewrap"><table>
        <thead><tr><th>Room type</th><th>Guest</th><th>Currency</th><th className="num">Weekday rate</th><th className="num">Fri/Sat rate</th><th>Season from</th><th>Season to</th><th /></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={i}>
            <td><select value={r.roomTypeId} onChange={(e) => up(i, "roomTypeId", e.target.value)}>{s.types.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></td>
            <td><select value={r.guestCategory} onChange={(e) => up(i, "guestCategory", e.target.value)}>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
            <td><select value={r.currency} onChange={(e) => up(i, "currency", e.target.value)}><option>NPR</option><option>USD</option></select></td>
            <td><input style={{ width: 100 }} inputMode="decimal" aria-label="Weekday rate" value={r.amount} onChange={(e) => up(i, "amount", e.target.value)} /></td>
            <td><input style={{ width: 100 }} inputMode="decimal" aria-label="Weekend rate" value={r.weekend} onChange={(e) => up(i, "weekend", e.target.value)} /></td>
            <td><input type="date" value={r.seasonStart} onChange={(e) => up(i, "seasonStart", e.target.value)} /></td><td><input type="date" value={r.seasonEnd} onChange={(e) => up(i, "seasonEnd", e.target.value)} /></td>
            <td><button className="btn sm" aria-label="Remove row" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button></td></tr>))}</tbody>
      </table></div>
      <div className="row"><button className="btn sm" onClick={() => setRows([...rows, { roomTypeId: s.types[0]?.id, guestCategory: "nepali", currency: "NPR", amount: "", weekend: "", seasonStart: "", seasonEnd: "" }])}>+ Add rate</button>
        <button className="btn sm" onClick={() => setRows([...rows, { roomTypeId: s.types[0]?.id, guestCategory: "nepali", currency: "NPR", amount: "", weekend: "", seasonStart: outlet.business_date, seasonEnd: addDays(outlet.business_date, 14) }])}>+ Add seasonal rate</button>
        <button className="btn primary" style={{ marginLeft: "auto" }} disabled={save.isPending} onClick={() => save.mutate(undefined)}>Save rates</button></div>
      <p className="hint">Leave season dates empty for an all-year rate. A seasonal rate wins over the all-year rate on its dates. USD prices are converted to NPR at the exchange rate set in Settings, and the rate is fixed on each booking. Prices are before service charge and VAT.</p>
      <div className="row" style={{ borderTop: "1px solid var(--line2)", paddingTop: 12 }}><input style={{ maxWidth: 220 }} placeholder="New plan name" value={newPlan.name} onChange={(e) => setNewPlan({ ...newPlan, name: e.target.value })} aria-label="New plan name" /><select style={{ maxWidth: 200 }} value={newPlan.meal} onChange={(e) => setNewPlan({ ...newPlan, meal: e.target.value })}>{Object.entries(MEAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select><button className="btn" disabled={newPlan.name.length < 2} onClick={() => addPlan.mutate(undefined)}>Add rate plan</button></div>
    </section>
  );
}
