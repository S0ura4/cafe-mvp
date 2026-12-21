import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { guestCategoryOf } from "@app/shared";
import { addDays, adObj, dLong, dShort, nights, parseRs, post, rs, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { Chip, Field, Loading, Modal, useToast } from "../ui";
import { Page } from "../shell";

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS = 10;
const HK: Record<string, string> = { clean: "Clean", dirty: "Dirty", inspected: "Inspected", out_of_order: "Out of order" };
export const COUNTRIES = ["Nepal", "India", "Bangladesh", "Bhutan", "Maldives", "Pakistan", "Sri Lanka", "Afghanistan", "China", "United Kingdom", "United States", "Germany", "France", "Australia", "Japan", "South Korea", "Netherlands", "Israel", "Canada", "Spain", "Italy", "Switzerland", "Russia", "Other"];

type Drag = null | { mode: "book"; room: string; a: number; b: number } | { mode: "extend"; res: any; room: string; b: number };

export default function RoomBoard() {
  const { outlet, can } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const [from, setFrom] = useState(outlet.business_date);
  const board = useGet<any>(`/hotel/board?from=${from}&days=${DAYS}`, { keepPrevious: true });
  const [sel, setSel] = useState<string | null>(null);
  const [booking, setBooking] = useState<null | { roomId?: string; checkIn?: string; checkOut?: string }>(null);
  const [drag, setDrag] = useState<Drag>(null);
  const dragRef = useRef<Drag>(null);
  dragRef.current = drag;
  const ext = useAct((v: { id: string; checkOut: string }) => post(`/reservations/${v.id}/dates`, { checkOut: v.checkOut }, "PUT"), { ok: "Stay updated" });

  // finish a drag when the pointer is released anywhere
  useEffect(() => {
    const up = () => {
      const d = dragRef.current;
      if (!d || !board.data) return setDrag(null);
      setDrag(null);
      if (d.mode === "book") {
        const lo = Math.min(d.a, d.b), hi = Math.max(d.a, d.b);
        const room = board.data.rooms.find((r: any) => r.id === d.room);
        const clash = room.stays.some((s: any) => s.check_in < addDays(from, hi + 1) && s.check_out > addDays(from, lo));
        if (clash) return toast("Those dates overlap another booking", "err");
        setBooking({ roomId: d.room, checkIn: addDays(from, lo), checkOut: addDays(from, hi + 1) });
      } else {
        const co = addDays(from, d.b + 1);
        if (co !== d.res.check_out && co > d.res.check_in) ext.mutate({ id: d.res.id, checkOut: co });
      }
    };
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, [board.data, from]);

  const move = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const el = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest("[data-cell]") as HTMLElement | null;
    if (!el) return;
    const day = Number(el.dataset.day);
    setDrag((d) => (d && el.dataset.room === d.room ? { ...d, b: day } : d));
  };

  if (!board.data) return <Loading />;
  const b = board.data;
  const days = Array.from({ length: DAYS }, (_, i) => addDays(from, i));
  const sc = (s: any) => ({ start: Math.max(0, nights(from, s.check_in)), end: Math.min(DAYS, nights(from, s.check_out)) });
  const selStay = sel ? b.rooms.flatMap((r: any) => r.stays.map((s: any) => ({ ...s, room: r }))).find((s: any) => s.id === sel) : null;
  const inRange = (room: string, i: number) => drag && drag.room === room && (drag.mode === "book" ? i >= Math.min(drag.a, drag.b) && i <= Math.max(drag.a, drag.b) : i > nights(from, drag.res.check_out) - 1 && i <= drag.b);

  return (
    <Page>
      <div className="split">
        <section className="card main col">
          <div className="row">
            <h1 style={{ fontSize: 24 }}>Room board</h1>
            <span className="muted small">{dShort(days[0]!)} to {dLong(days[DAYS - 1]!)} · {b.today.occupied} of {b.today.total} rooms occupied tonight</span>
            <button className="btn primary" style={{ marginLeft: "auto" }} onClick={() => setBooking({})}>New booking</button>
          </div>
          <div className="row noprint">
            <button className="btn sm" onClick={() => setFrom(addDays(from, -7))} aria-label="Previous week">← Week</button>
            <button className="btn sm" onClick={() => setFrom(outlet.business_date)}>Today</button>
            <button className="btn sm" onClick={() => setFrom(addDays(from, 7))} aria-label="Next week">Week →</button>
            <input type="date" style={{ width: 160, height: 36 }} value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="Start date" />
            <span className="muted tiny">Drag across empty days to book. Drag the right edge of a stay to extend it.</span>
          </div>
          <div className="legend"><span><i style={{ background: "var(--teal)" }} />In house</span><span><i style={{ background: "var(--teal-m)", border: "1px solid var(--teal)" }} />Confirmed</span><span><i style={{ background: "var(--amber-bg)", border: "1px dashed var(--amber)" }} />Unpaid deposit</span></div>
          <div style={{ overflowX: "auto" }}>
            <div className="board" style={{ ["--days" as any]: DAYS, touchAction: "pan-y" }} onPointerMove={move}>
              <div className="hd"><span>Room</span>{days.map((d, i) => <span key={d} className={d === b.businessDate ? "today" : ""}>{WD[adObj(d).getDay()]} {adObj(d).getDate()}</span>)}</div>
              {b.rooms.map((r: any) => (
                <div key={r.id} className="rw">
                  <div className="rm"><span style={{ fontWeight: 700, fontSize: 14 }}>{r.number} <span style={{ fontWeight: 400, color: "var(--muted)" }}>{r.type_code}</span></span><span className={`hk ${r.hk_status}`}>{HK[r.hk_status]}</span></div>
                  {days.map((d, i) => (
                    <div key={d} data-cell data-room={r.id} data-day={i} className={`cell ${inRange(r.id, i) ? "sel" : ""}`} style={{ gridColumn: i + 2, gridRow: 1 }}
                      onPointerDown={(e) => { if (r.hk_status === "out_of_order") return toast(`Room ${r.number} is out of order`, "err"); (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); setDrag({ mode: "book", room: r.id, a: i, b: i }); }} />
                  ))}
                  {r.stays.map((s: any) => {
                    const { start, end } = sc(s);
                    if (end <= start) return null;
                    return (
                      <div key={s.id} className={`stay ${s.due ? "due" : s.status} ${sel === s.id ? "on" : ""}`} style={{ gridColumn: `${start + 2} / span ${end - start}`, position: "relative" }}
                        onClick={() => setSel(s.id)} title={`${s.guest_name} · ${s.code} · ${dShort(s.check_in)} to ${dShort(s.check_out)}`}>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{s.status === "confirmed" && s.check_in === b.businessDate ? "Arrival: " : ""}{s.guest_name}</span>
                        {end === nights(from, s.check_out) && (
                          <span aria-label="Drag to extend" title="Drag to extend" style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 12, cursor: "ew-resize", background: "rgba(0,0,0,.18)", borderRadius: "0 8px 8px 0", touchAction: "none" }}
                            onPointerDown={(e) => { e.stopPropagation(); (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); setDrag({ mode: "extend", res: s, room: r.id, b: end - 1 }); }} />
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </section>

        <aside className="side">
          <div className="card col"><h2 style={{ fontSize: 15 }}>Today</h2>
            <div className="mini"><div><b>{b.today.arrivals}</b><span className="tiny muted">Arrivals</span></div><div><b>{b.today.departures}</b><span className="tiny muted">Departures</span></div><div><b>{b.today.dirty}</b><span className="tiny muted">Rooms dirty</span></div></div>
          </div>
          {selStay ? <StayPanel id={selStay.id} businessDate={b.businessDate} onOpen={() => nav(`/folio/${selStay.id}`)} can={can} /> : <div className="card"><p className="hint">Click a booking on the board to see its folio, check in or check out.</p></div>}
        </aside>
      </div>
      {booking && <BookingModal init={booking} rooms={b.rooms} onClose={() => setBooking(null)} onDone={(id) => { setBooking(null); setSel(id); }} />}
    </Page>
  );
}

function StayPanel({ id, businessDate, onOpen, can }: { id: string; businessDate: string; onOpen: () => void; can: (p: any) => boolean }) {
  const nav = useNavigate();
  const r = useGet<any>(`/reservations/${id}`);
  const [checkin, setCheckin] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [dep, setDep] = useState(false);
  if (!r.data) return <div className="card"><Loading /></div>;
  const v = r.data;
  const folio = v.folios.find((f: any) => f.label === "guest") ?? v.folios[0];
  const live = folio.lines.filter((l: any) => !l.reversed && !l.reverses_id && l.kind !== "deposit");
  const roomNights = live.filter((l: any) => l.kind === "room");
  const total = nights(v.check_in, v.check_out);
  const withTax = new Map<string, number>((folio.calc?.lines ?? []).map((l: any) => [l.id, l.total]));
  const sum = (kind: string) => live.filter((l: any) => l.kind === kind).reduce((a: number, l: any) => a + (withTax.get(l.id) ?? l.qty * l.unit_price), 0);
  const usd = v.currency === "USD";
  const roomAmt = roomNights.reduce((a: number, l: any) => a + l.unit_price, 0);
  const meal: Record<string, string> = { room_only: "Room only", bed_breakfast: "B&B", half_board: "Half board" };
  return (
    <div className="card col">
      <h2 style={{ fontSize: 15 }}>Room {v.room_number} · {v.guest_name}</h2>
      <span className="small muted">{v.id_type ?? "ID pending"}{v.visa_no ? " · visa no. on file" : ""} · {dShort(v.check_in)} to {dShort(v.check_out)} · {meal[v.meal]}, {v.guest_category} rate</span>
      <div className="row"><Chip kind={v.status === "in_house" ? "" : v.status === "confirmed" ? "gray" : "gray"}>{v.status.replace("_", " ")}</Chip><Chip kind="gray">{v.code}</Chip>{v.status === "confirmed" && v.deposit_paid < v.deposit_required && <Chip kind="amber">Deposit due {rs(v.deposit_required - v.deposit_paid)}</Chip>}</div>
      <div className="row sp small" style={{ borderTop: "1px solid var(--line2)", paddingTop: 8 }}><span>Room nights ({roomNights.length} of {total})</span><span>{usd ? `USD ${(roomAmt / v.exchange_rate / 100).toFixed(2)}` : rs(roomAmt)}</span></div>
      {sum("restaurant") > 0 && <div className="row sp small" style={{ flexWrap: "nowrap" }}><span>Restaurant · room service</span><span>{rs(sum("restaurant"))}</span></div>}
      {sum("laundry") > 0 && <div className="row sp small" style={{ flexWrap: "nowrap" }}><span>Laundry</span><span>{rs(sum("laundry"))}</span></div>}
      {sum("extra") > 0 && <div className="row sp small" style={{ flexWrap: "nowrap" }}><span>Extras</span><span>{rs(sum("extra"))}</span></div>}
      {folio.deposits > 0 && <div className="row sp small"><span>Deposit paid</span><span>−{rs(folio.deposits)}</span></div>}
      <div className="row" style={{ marginTop: 6 }}>
        <button className="btn" style={{ flex: 1 }} onClick={onOpen}>Open folio</button>
        {v.status === "in_house" && <button className="btn primary" style={{ flex: 1 }} onClick={() => nav(`/folio/${v.id}?checkout=1`)}>Check out</button>}
        {v.status === "confirmed" && <button className="btn primary" style={{ flex: 1 }} disabled={v.check_in > businessDate} onClick={() => setCheckin(true)}>Check in</button>}
      </div>
      {v.status === "confirmed" && <div className="row"><button className="btn sm" onClick={() => setDep(true)}>Take deposit</button><button className="btn sm danger" onClick={() => setCancel(true)}>Cancel / no-show</button></div>}
      {v.status === "confirmed" && v.hk_status !== "clean" && v.hk_status !== "inspected" && <div className="note warn"><strong>Room {v.room_number} is {v.hk_status === "dirty" ? "not cleaned yet" : "out of order"}.</strong> Check-in opens once housekeeping marks it clean.</div>}
      {checkin && <CheckInModal v={v} onClose={() => setCheckin(false)} />}
      {cancel && <CancelModal v={v} onClose={() => setCancel(false)} />}
      {dep && <DepositModal v={v} onClose={() => setDep(false)} />}
    </div>
  );
}

export function CheckInModal({ v, onClose }: { v: any; onClose: () => void }) {
  const [f, setF] = useState({ nationality: v.nationality ?? "Nepal", idType: v.id_type ?? "Citizenship", idNumber: v.id_number ?? "", visaNo: v.visa_no ?? "", visaExpiry: v.visa_expiry ?? "", phone: v.guest_phone ?? "", address: v.guest_address ?? "" });
  const foreign = guestCategoryOf(f.nationality) === "foreign";
  const act = useAct(() => post(`/reservations/${v.id}/check-in`, { guest: { ...f, visaNo: f.visaNo || undefined, visaExpiry: f.visaExpiry || undefined } }), { ok: `${v.guest_name} checked in to room ${v.room_number}`, onDone: onClose });
  return (
    <Modal title={`Check in ${v.guest_name} · room ${v.room_number}`} onClose={onClose}>
      <div className="fgrid">
        <Field label="Nationality"><select value={f.nationality} onChange={(e) => setF({ ...f, nationality: e.target.value })}>{COUNTRIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="ID type"><select value={f.idType} onChange={(e) => setF({ ...f, idType: e.target.value })}>{(foreign ? ["Passport"] : ["Citizenship", "Passport", "Driving licence", "Voter ID", "National ID"]).map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="ID / passport number"><input value={f.idNumber} onChange={(e) => setF({ ...f, idNumber: e.target.value })} autoFocus /></Field>
        <Field label="Phone"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      </div>
      {foreign && <div className="fgrid"><Field label="Visa number (required)"><input value={f.visaNo} onChange={(e) => setF({ ...f, visaNo: e.target.value })} /></Field><Field label="Visa expiry"><input type="date" value={f.visaExpiry} onChange={(e) => setF({ ...f, visaExpiry: e.target.value })} /></Field></div>}
      <Field label="Address"><input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      <p className="hint">These details go into the daily guest register for police and immigration reporting.</p>
      <button className="btn primary lg" disabled={!f.idNumber.trim() || (foreign && !f.visaNo.trim()) || act.isPending} onClick={() => act.mutate(undefined)}>Check in</button>
    </Modal>
  );
}

function CancelModal({ v, onClose }: { v: any; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [noShow, setNoShow] = useState(false);
  const [refund, setRefund] = useState(false);
  const act = useAct(() => post(`/reservations/${v.id}/cancel`, { reason, noShow, refundDeposit: refund }), { ok: noShow ? "Marked as no-show" : "Booking cancelled", onDone: onClose });
  return (
    <Modal title={`Cancel ${v.code}`} onClose={onClose}>
      <div className="tabs"><button className={`tab ${!noShow ? "on" : ""}`} onClick={() => setNoShow(false)}>Cancellation</button><button className={`tab ${noShow ? "on" : ""}`} onClick={() => setNoShow(true)}>No-show</button></div>
      <Field label="Reason (required)"><input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      {v.deposit_paid > 0 && <label className="check"><input type="checkbox" checked={refund} onChange={(e) => setRefund(e.target.checked)} />Refund the deposit of {rs(v.deposit_paid)} (otherwise it is kept)</label>}
      <button className="btn danger lg" disabled={reason.trim().length < 3 || act.isPending} onClick={() => act.mutate(undefined)}>Confirm</button>
    </Modal>
  );
}

export function DepositModal({ v, onClose }: { v: any; onClose: () => void }) {
  const [amount, setAmount] = useState(String(Math.max(0, v.deposit_required - v.deposit_paid) / 100 || ""));
  const [method, setMethod] = useState("fonepay");
  const act = useAct(() => post(`/reservations/${v.id}/deposit`, { amount: parseRs(amount), method }), { ok: "Deposit recorded", onDone: onClose });
  return (
    <Modal title="Take advance deposit" onClose={onClose}>
      <div className="fgrid"><Field label="Amount (Rs.)"><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
        <Field label="Paid by"><select value={method} onChange={(e) => setMethod(e.target.value)}><option value="fonepay">Fonepay QR</option><option value="cash">Cash</option><option value="card">Card</option><option value="esewa_khalti">eSewa / Khalti</option></select></Field></div>
      <p className="hint">The deposit is taken off the final bill at check-out.</p>
      <button className="btn primary lg" disabled={!amount || act.isPending} onClick={() => act.mutate(undefined)}>Record deposit</button>
    </Modal>
  );
}

function BookingModal({ init, rooms, onClose, onDone }: { init: { roomId?: string; checkIn?: string; checkOut?: string }; rooms: any[]; onClose: () => void; onDone: (id: string) => void }) {
  const { outlet } = useSession();
  const setup = useGet<any>("/hotel/setup");
  const [q, setQ] = useState("");
  const guests = useGet<any[]>(`/guests?q=${encodeURIComponent(q)}`, { enabled: q.length > 1 });
  const [g, setG] = useState<any>({ name: "", phone: "", nationality: "Nepal" });
  const [f, setF] = useState({ roomId: init.roomId ?? rooms[0]?.id, ratePlanId: "", checkIn: init.checkIn ?? outlet.business_date, checkOut: init.checkOut ?? addDays(init.checkIn ?? outlet.business_date, 1), adults: 1, source: "walk_in", agent: "", company: "", companyPan: "", deposit: "", notes: "" });
  const plan = f.ratePlanId || setup.data?.plans[0]?.id || "";
  const valid = f.checkOut > f.checkIn && !!f.roomId && !!plan;
  const quote = useGet<any>(valid ? `/hotel/quote?roomId=${f.roomId}&ratePlanId=${plan}&checkIn=${f.checkIn}&checkOut=${f.checkOut}&nationality=${encodeURIComponent(g.nationality)}` : null);
  const create = useAct(() => post<{ id: string; code: string }>("/reservations", { guest: { id: g.id, name: g.name, phone: g.phone || undefined, nationality: g.nationality }, roomId: f.roomId, ratePlanId: plan, checkIn: f.checkIn, checkOut: f.checkOut, adults: f.adults, source: f.source,
    agentName: f.agent || undefined, companyName: f.company || undefined, companyPan: f.companyPan || undefined, depositRequired: parseRs(f.deposit || "0"), notes: f.notes || undefined }), { ok: "Booking created", onDone: (r) => { onDone(r.id); } });
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const fmt = (cur: string, n: number) => (cur === "USD" ? `USD ${(n / 100).toFixed(2)}` : rs(n));
  return (
    <Modal title="New booking" onClose={onClose} wide>
      <h3 style={{ fontSize: 15 }}>Guest</h3>
      {!g.id && <Field label="Find a returning guest"><input placeholder="Search by name, phone or ID" value={q} onChange={(e) => setQ(e.target.value)} /></Field>}
      {!g.id && (guests.data ?? []).slice(0, 4).map((x) => <button key={x.id} className="obtn" onClick={() => { setG(x); setQ(""); }}><b>{x.name}</b><span className="small muted">{x.nationality} · {x.phone} · {x.stays} stays</span></button>)}
      <div className="fgrid">
        <Field label="Full name"><input value={g.name} disabled={!!g.id} onChange={(e) => setG({ ...g, name: e.target.value })} autoFocus /></Field>
        <Field label="Phone"><input value={g.phone ?? ""} disabled={!!g.id} onChange={(e) => setG({ ...g, phone: e.target.value })} /></Field>
        <Field label="Nationality (decides the rate)"><select value={g.nationality} disabled={!!g.id} onChange={(e) => setG({ ...g, nationality: e.target.value })}>{COUNTRIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
      </div>
      {g.id && <button className="btn sm" onClick={() => setG({ name: "", phone: "", nationality: "Nepal" })}>Use a different guest</button>}
      <h3 style={{ fontSize: 15 }}>Stay</h3>
      <div className="fgrid">
        <Field label="Room"><select value={f.roomId} onChange={(e) => set("roomId", e.target.value)}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.number} · {r.type_name}{r.hk_status === "out_of_order" ? " (out of order)" : ""}</option>)}</select></Field>
        <Field label="Rate plan"><select value={plan} onChange={(e) => set("ratePlanId", e.target.value)}>{(setup.data?.plans ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Check-in"><input type="date" value={f.checkIn} min={outlet.business_date} onChange={(e) => set("checkIn", e.target.value)} /></Field>
        <Field label="Check-out"><input type="date" value={f.checkOut} min={addDays(f.checkIn, 1)} onChange={(e) => set("checkOut", e.target.value)} /></Field>
        <Field label="Adults"><input type="number" min={1} value={f.adults} onChange={(e) => set("adults", +e.target.value)} /></Field>
        <Field label="Booked by"><select value={f.source} onChange={(e) => set("source", e.target.value)}><option value="walk_in">Walk-in</option><option value="phone">Phone</option><option value="agent">Travel agent</option><option value="online">Online</option></select></Field>
      </div>
      {f.source === "agent" && <Field label="Agent name"><input value={f.agent} onChange={(e) => set("agent", e.target.value)} /></Field>}
      <div className="fgrid"><Field label="Company (for a company folio, optional)"><input value={f.company} onChange={(e) => set("company", e.target.value)} /></Field><Field label="Company PAN"><input inputMode="numeric" maxLength={9} value={f.companyPan} onChange={(e) => set("companyPan", e.target.value.replace(/\D/g, ""))} /></Field><Field label="Deposit required (Rs.)"><input inputMode="decimal" value={f.deposit} onChange={(e) => set("deposit", e.target.value)} /></Field></div>
      <Field label="Notes"><input value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      {quote.data && (
        <div className="note good"><strong>{quote.data.nights.length} night{quote.data.nights.length > 1 ? "s" : ""} · {fmt(quote.data.currency, quote.data.total)}</strong>
          {quote.data.currency === "USD" && <span> ≈ {rs(quote.data.totalNpr)} at Rs. {quote.data.exchange}/USD</span>} · {quote.data.category} rate<div className="tiny muted">{quote.data.nights.map((n: any) => `${dShort(n.date)} ${fmt(n.currency, n.amount)}`).join(" · ")} (before service charge and VAT)</div></div>
      )}
      {quote.error && <div className="note warn"><strong>{(quote.error as Error).message}</strong></div>}
      <button className="btn primary lg" disabled={!g.name.trim() || !valid || create.isPending || !!quote.error} onClick={() => create.mutate(undefined)}>Create booking</button>
    </Modal>
  );
}
