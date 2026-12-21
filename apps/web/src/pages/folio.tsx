import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams, Link } from "react-router-dom";
import { addDays, dLong, dShort, METHOD, nights, num, parseRs, post, rs, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { Chip, Empty, Field, Loading, Modal } from "../ui";
import { Page } from "../shell";
import { CustomerPick, SplitRows } from "./billing";
import { CheckInModal, DepositModal } from "./roomboard";

const KIND: Record<string, string> = { room: "Room", restaurant: "Restaurant", laundry: "Laundry", extra: "Extra", deposit: "Deposit" };
type Pay = { method: string; amount: number };

export default function Folio() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const { can } = useSession();
  const r = useGet<any>(`/reservations/${id}`);
  const [label, setLabel] = useState<"guest" | "company">("guest");
  const [modal, setModal] = useState<null | "charge" | "extend" | "checkin" | "deposit">(null);
  const [reverse, setReverse] = useState<any>(null);
  const checkoutRef = useRef<HTMLElement>(null);
  useEffect(() => { if (sp.get("checkout") && r.data) checkoutRef.current?.scrollIntoView({ behavior: "smooth" }); }, [r.data]);
  const move = useAct((v: { id: string; to: string }) => post(`/folios/lines/${v.id}/move`, { to: v.to }), { ok: "Charge moved" });
  if (!r.data) return <Loading />;
  const v = r.data;
  const folio = v.folios.find((f: any) => f.label === label) ?? v.folios[0];
  const hasCompany = v.folios.some((f: any) => f.label === "company");
  const open = folio.status === "open" && v.status === "in_house";
  const usd = v.currency === "USD";
  const N = nights(v.check_in, v.check_out);
  return (
    <Page>
      <div className="row"><Link to="/rooms" className="btn sm" style={{ textDecoration: "none", color: "var(--ink)" }}>← Room board</Link>
        <h1 style={{ fontSize: 24 }}>Folio · Room {v.room_number} · {v.guest_name}</h1><Chip kind={v.status === "in_house" ? "" : "gray"}>{v.status.replace("_", " ")}</Chip><Chip kind="gray">{v.code}</Chip></div>
      <div className="card"><div className="fgrid" style={{ fontSize: 14 }}>
        <div><div className="muted small">Stay</div><b>{dLong(v.check_in)} → {dLong(v.check_out)}</b><div className="small muted">{N} night{N > 1 ? "s" : ""} · {v.adults} adult{v.adults > 1 ? "s" : ""}</div></div>
        <div><div className="muted small">Rate</div><b>{v.plan_name}</b><div className="small muted">{v.guest_category} rate{usd ? ` · USD at Rs. ${v.exchange_rate}` : ""}</div></div>
        <div><div className="muted small">Guest</div><b>{v.nationality}</b><div className="small muted">{v.id_type ? `${v.id_type} ${v.id_number}` : "ID not recorded yet"}{v.visa_no ? ` · visa ${v.visa_no}` : ""}</div></div>
        <div><div className="muted small">Booked by</div><b>{v.source.replace("_", "-")}{v.agent_name ? ` · ${v.agent_name}` : ""}</b>{v.company_name && <div className="small muted">{v.company_name}</div>}</div>
      </div>
        <div className="row mt">
          {v.status === "confirmed" && <button className="btn primary" onClick={() => setModal("checkin")}>Check in</button>}
          {["confirmed", "in_house"].includes(v.status) && <button className="btn" onClick={() => setModal("extend")}>Extend / shorten stay</button>}
          {["confirmed", "in_house"].includes(v.status) && <button className="btn" onClick={() => setModal("deposit")}>Take deposit</button>}
        </div>
      </div>

      <div className="tabs"><button className={`tab ${label === "guest" ? "on" : ""}`} onClick={() => setLabel("guest")}>Guest folio</button>
        {hasCompany && <button className={`tab ${label === "company" ? "on" : ""}`} onClick={() => setLabel("company")}>Company folio ({v.company_name})</button>}</div>

      <section className="card col">
        <div className="row sp"><h2>{label === "guest" ? "Guest" : "Company"} folio {folio.status === "settled" && <Chip kind="green">Settled</Chip>}</h2>
          {open && <button className="btn sm" onClick={() => setModal("charge")}>+ Add charge</button>}</div>
        {!folio.lines.length ? <Empty>Nothing charged yet. Room nights are added at the night audit.</Empty> : (
          <div className="tablewrap"><table>
            <thead><tr><th>Date</th><th>Type</th><th>Description</th><th className="num">Amount</th><th /></tr></thead>
            <tbody>{folio.lines.map((l: any) => {
              const dead = l.reversed || l.reverses_id;
              const amt = l.qty * l.unit_price - l.discount;
              return (
                <tr key={l.id} style={dead ? { opacity: 0.5, textDecoration: l.reversed ? "line-through" : undefined } : undefined}>
                  <td className="nowrap">{dShort(String(l.business_date).slice(0, 10))}</td><td><Chip kind={l.kind === "deposit" ? "green" : "gray"}>{KIND[l.kind]}</Chip></td><td>{l.description}{l.note && <div className="tiny muted">{l.note}</div>}</td>
                  <td className="num">{l.kind === "deposit" ? `−${num(Math.abs(amt))}` : num(l.reverses_id ? -amt : amt)}</td>
                  <td className="right nowrap">{open && !dead && l.kind !== "deposit" && (can("hotel.manage") || !["room", "restaurant"].includes(l.kind)) && <>
                    <button className="btn sm" onClick={() => setReverse(l)}>Reverse</button>{hasCompany && <> <button className="btn sm" onClick={() => move.mutate({ id: l.id, to: label === "guest" ? "company" : "guest" })}>→ {label === "guest" ? "Company" : "Guest"}</button></>}</>}</td>
                </tr>);
            })}</tbody>
          </table></div>
        )}
        {folio.calc && (
          <dl className="totals" style={{ marginLeft: "auto" }}>
            <dt>Charges before tax</dt><dd>{num(folio.calc.netTotal)}</dd>
            {folio.calc.serviceCharge > 0 && <><dt>Service charge</dt><dd>{num(folio.calc.serviceCharge)}</dd></>}
            <dt>VAT</dt><dd>{num(folio.calc.vat)}</dd>
            <dt style={{ fontWeight: 600, color: "var(--ink)" }}>Total</dt><dd style={{ fontWeight: 600 }}>{num(folio.total)}</dd>
            {folio.deposits > 0 && <><dt>Deposit paid</dt><dd>−{num(folio.deposits)}</dd></>}
            <dt className="big">Balance due (Rs.)</dt><dd className="bigv">{num(folio.due)}</dd>
          </dl>
        )}
        {usd && folio.total > 0 && <p className="hint">≈ USD {(folio.total / v.exchange_rate / 100).toFixed(2)} at Rs. {v.exchange_rate} per USD. The tax invoice is issued in NPR.</p>}
      </section>

      {open && folio.calc && <section ref={checkoutRef} className="card"><CheckOut v={v} folio={folio} onDone={(invId) => nav(`/receipt/${invId}?auto=1`)} /></section>}
      {folio.status === "settled" && folio.invoice_id && <div className="note good"><strong>Settled.</strong> <Link to={`/receipt/${folio.invoice_id}`}>View the tax invoice</Link></div>}

      {modal === "charge" && <ChargeModal folioId={folio.id} onClose={() => setModal(null)} />}
      {modal === "extend" && <ExtendModal v={v} onClose={() => setModal(null)} />}
      {modal === "checkin" && <CheckInModal v={v} onClose={() => setModal(null)} />}
      {modal === "deposit" && <DepositModal v={v} onClose={() => setModal(null)} />}
      {reverse && <ReverseModal line={reverse} onClose={() => setReverse(null)} />}
    </Page>
  );
}

function CheckOut({ v, folio, onDone }: { v: any; folio: any; onDone: (invoiceId: string) => void }) {
  const due = folio.due;
  const [mode, setMode] = useState("cash");
  const [split, setSplit] = useState(false);
  const [rows, setRows] = useState<Pay[]>([]);
  const [customer, setCustomer] = useState<any>(null);
  const [pan, setPan] = useState(folio.label === "company" ? v.company_pan ?? "" : "");
  const [buyer, setBuyer] = useState(folio.label === "company" ? v.company_name ?? "" : "");
  const [confirmed, setConfirmed] = useState(false);
  const payments: Pay[] = due === 0 ? [] : split ? rows : [{ method: mode, amount: due }];
  const paid = payments.reduce((a, p) => a + p.amount, 0);
  const needsCustomer = payments.some((p) => p.method === "credit");
  const needsQr = payments.some((p) => ["fonepay", "esewa_khalti"].includes(p.method));
  const ok = paid === due && (!needsCustomer || customer) && (!needsQr || confirmed);
  const act = useAct(() => post<{ invoiceId: string }>(`/reservations/${v.id}/check-out`, { folio: folio.label, payments, buyerName: buyer || undefined, buyerPan: pan || undefined, customerId: customer?.id }), { ok: "Checked out", onDone: (r) => onDone(r.invoiceId) });
  const pending = v.folios.filter((f: any) => f.status === "open" && f.id !== folio.id && f.total > 0).length;
  return (
    <div className="col">
      <h2>Check out and issue the tax invoice</h2>
      <p className="hint">One tax invoice is issued for this folio. Restaurant bills charged to the room appear on it as lines, so VAT is never counted twice.</p>
      {pending > 0 && <div className="note warn"><strong>The {folio.label === "guest" ? "company" : "guest"} folio still has charges.</strong> Settle it as well to finish the stay.</div>}
      <div className="fgrid"><Field label="Buyer name"><input value={buyer} onChange={(e) => setBuyer(e.target.value)} placeholder={v.guest_name} /></Field><Field label="Buyer PAN (for a company bill)"><input inputMode="numeric" maxLength={9} value={pan} onChange={(e) => setPan(e.target.value.replace(/\D/g, ""))} /></Field></div>
      {due > 0 ? <>
        <div className="paygrid" style={{ maxWidth: 520 }}>{["cash", "card", "fonepay", "esewa_khalti", "credit"].map((m) => <button key={m} className={`paybtn ${mode === m && !split ? "on" : ""}`} onClick={() => { setSplit(false); setMode(m); }}>{METHOD[m]}</button>)}</div>
        <div><button className="btn sm" onClick={() => { setSplit(!split); setRows(split ? [] : [{ method: "cash", amount: Math.floor(due / 2) }, { method: "card", amount: due - Math.floor(due / 2) }]); }}>{split ? "Use a single payment" : "Mixed payment"}</button></div>
        {split && <SplitRows rows={rows} setRows={setRows} total={due} />}
        {needsQr && <label className="check"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I have confirmed the payment arrived in the app</label>}
        {needsCustomer && <CustomerPick value={customer} onPick={setCustomer} />}
      </> : <div className="note good"><strong>The deposit covers the whole bill.</strong> Nothing more to collect.</div>}
      <button className="btn primary lg" disabled={!ok || act.isPending || (!!pan && pan.length !== 9)} onClick={() => act.mutate(undefined)}>{act.isPending ? "Working…" : `Check out · collect ${rs(due)} and print`}</button>
    </div>
  );
}

function ChargeModal({ folioId, onClose }: { folioId: string; onClose: () => void }) {
  const [f, setF] = useState({ kind: "laundry", description: "", qty: "1", price: "", vat: false, sc: false });
  const act = useAct(() => post(`/folios/${folioId}/lines`, { kind: f.kind, description: f.description, qty: parseInt(f.qty || "1", 10), unitPrice: parseRs(f.price), vatable: f.vat, serviceChargeable: f.sc }), { ok: "Charge added", onDone: onClose });
  return (
    <Modal title="Add a charge to the folio" onClose={onClose}>
      <div className="tabs"><button className={`tab ${f.kind === "laundry" ? "on" : ""}`} onClick={() => setF({ ...f, kind: "laundry" })}>Laundry</button><button className={`tab ${f.kind === "extra" ? "on" : ""}`} onClick={() => setF({ ...f, kind: "extra" })}>Other extra</button></div>
      <Field label="Description"><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder={f.kind === "laundry" ? "Laundry · 6 items" : "e.g. Airport pickup"} autoFocus /></Field>
      <div className="fgrid"><Field label="Quantity"><input inputMode="numeric" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field><Field label="Price each (Rs.)"><input inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field></div>
      <div className="row"><label className="check"><input type="checkbox" checked={f.vat} onChange={(e) => setF({ ...f, vat: e.target.checked })} />VAT applies</label><label className="check"><input type="checkbox" checked={f.sc} onChange={(e) => setF({ ...f, sc: e.target.checked })} />Service charge applies</label></div>
      <button className="btn primary lg" disabled={f.description.trim().length < 2 || !f.price || act.isPending} onClick={() => act.mutate(undefined)}>Add charge</button>
    </Modal>
  );
}

function ReverseModal({ line, onClose }: { line: any; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const act = useAct(() => post(`/folios/lines/${line.id}/reverse`, { reason }), { ok: "Charge reversed", onDone: onClose });
  return (
    <Modal title="Reverse a charge" onClose={onClose}>
      <p className="hint">“{line.description}” stays visible on the folio, struck through, with a matching reversal and your reason. Room and restaurant charges need a manager.</p>
      <Field label="Reason (required)"><input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      <button className="btn danger lg" disabled={reason.trim().length < 3 || act.isPending} onClick={() => act.mutate(undefined)}>Reverse</button>
    </Modal>
  );
}

function ExtendModal({ v, onClose }: { v: any; onClose: () => void }) {
  const [co, setCo] = useState(v.check_out);
  const act = useAct(() => post(`/reservations/${v.id}/dates`, { checkOut: co, ...(v.status === "confirmed" ? { checkIn: v.check_in } : {}) }, "PUT"), { ok: "Stay updated", onDone: onClose });
  return (
    <Modal title="Extend or shorten the stay" onClose={onClose}>
      <p className="hint">Room {v.room_number} · now {dShort(v.check_in)} → {dShort(v.check_out)}. The room must be free on the new dates.</p>
      <Field label="New check-out date"><input type="date" value={co} min={addDays(v.check_in, 1)} onChange={(e) => setCo(e.target.value)} /></Field>
      <button className="btn primary lg" disabled={co === v.check_out || act.isPending} onClick={() => act.mutate(undefined)}>Save</button>
    </Modal>
  );
}
