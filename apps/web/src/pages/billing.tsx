import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError, METHOD, num, parseRs, post, rs, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { Chip, Empty, Field, Loading, Modal } from "../ui";
import { Page } from "../shell";

interface OpenBill { id: string; label: string; kind: string; state: string; total: number; minutes: number }
type Pay = { method: string; amount: number };
const QR = ["fonepay", "esewa_khalti"];
const REASONS = ["Wrong item entered", "Guest changed mind", "Served wrong dish", "Kitchen ran out", "Long wait"];

export default function Billing() {
  const { id } = useParams();
  const nav = useNavigate();
  const { outlet, can } = useSession();
  const open = useGet<OpenBill[]>("/orders/open");
  const cur = id ?? open.data?.[0]?.id;
  const order = useGet<any>(cur ? `/orders/${cur}` : null);
  const next = useGet<{ number: string }>("/billing/next-number");

  useEffect(() => { if (!id && open.data?.[0]) nav(`/billing/${open.data[0].id}`, { replace: true }); }, [id, open.data]);
  if (!open.data) return <Loading />;

  return (
    <Page>
      <div className="bill-layout">
        <aside className="openbills" aria-label="Open bills">
          <h2 style={{ fontSize: 14, color: "var(--muted)", fontWeight: 600, margin: "0 0 4px" }}>Open bills ({open.data.length})</h2>
          {open.data.map((o) => (
            <button key={o.id} className={`obtn ${o.id === cur ? "on" : ""}`} onClick={() => nav(`/billing/${o.id}`)}>
              <span style={{ fontWeight: 700 }}>{o.label}</span>
              <span className="small muted">{o.total ? rs(o.total) : "No items yet"} · {o.state}{o.minutes ? ` · ${o.minutes} min` : ""}</span>
            </button>
          ))}
          {!open.data.length && <Empty>No open bills. New orders from the tables appear here.</Empty>}
          <Link className="btn" to="/tables" style={{ display: "grid", placeItems: "center", textDecoration: "none", color: "var(--ink)" }}>+ New order</Link>
        </aside>
        {order.data && order.data.status === "open"
          ? <BillView key={order.data.id} o={order.data} next={next.data?.number} hotel={outlet.hotel_enabled} can={can} onPaid={(invId) => nav(`/receipt/${invId}?auto=1`)} onGone={() => nav("/billing")} />
          : <div className="billmain card"><Empty>{cur ? "This order is closed." : "Pick an open bill on the left."}</Empty></div>}
      </div>
    </Page>
  );
}

function BillView({ o, next, hotel, can, onPaid, onGone }: { o: any; next?: string; hotel: boolean; can: (p: any) => boolean; onPaid: (invoiceId: string) => void; onGone: () => void }) {
  const { outlet } = useSession();
  const calc = o.calc;
  const [modal, setModal] = useState<null | "split" | "discount" | "void" | "move">(null);
  const qrs = useGet<Record<string, string>>("/settings/qr").data ?? {};
  const [mode, setMode] = useState("fonepay");
  const [splitPay, setSplitPay] = useState(false);
  const [rows, setRows] = useState<Pay[]>([]);
  const [pan, setPan] = useState("");
  const [buyer, setBuyer] = useState("");
  const [customer, setCustomer] = useState<any>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [ref, setRef] = useState("");
  const [received, setReceived] = useState("");
  const [room, setRoom] = useState<{ reservationId: string; folio: string }>({ reservationId: "", folio: "guest" });
  const total = calc?.grandTotal ?? 0;

  const payments: Pay[] = splitPay ? rows : [{ method: mode, amount: total }];
  const paid = payments.reduce((a, p) => a + p.amount, 0);
  const needsQr = payments.some((p) => QR.includes(p.method));
  const needsCustomer = payments.some((p) => p.method === "credit");
  const toRoom = mode === "room" && !splitPay;
  const ready = calc && (toRoom ? !!room.reservationId : paid === total && (!needsQr || confirmed) && (!needsCustomer || customer));

  const pay = useAct(() => post<{ invoiceId: string }>(`/orders/${o.id}/pay`, { payments: payments.map((p) => ({ ...p, reference: QR.includes(p.method) ? ref || undefined : undefined })), buyerPan: pan || undefined, buyerName: buyer || undefined, customerId: customer?.id }), { onDone: (r) => onPaid(r.invoiceId) });
  const toR = useAct(() => post(`/orders/${o.id}/to-room`, room), { ok: "Charged to the room's folio. The tax invoice prints at check-out.", onDone: onGone });
  const change = mode === "cash" && received ? parseRs(received) - total : null;

  return (
    <>
      <section className="billmain card col" style={{ gap: 12 }}>
        <div className="row" style={{ alignItems: "baseline", gap: 12 }}>
          <h1 style={{ fontSize: 26 }}>{o.table_name ? `Table ${o.table_name}${o.area_name ? ` · ${o.area_name}` : ""}` : o.label}</h1>
          <span className="muted small">Order #{o.order_no} · {o.guests} guest{o.guests > 1 ? "s" : ""} · {o.waiter_name}</span>
          <span className="muted small" style={{ marginLeft: "auto" }}>Bill no. on payment: <strong style={{ color: "var(--ink)" }}>{next ?? "…"}</strong></span>
        </div>
        {calc ? (
          <div className="tablewrap"><table>
            <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
            <tbody>{o.lines.map((l: any) => <tr key={l.id}><td>{l.name}{l.price_includes_tax && <span className="tiny muted"> (tax incl.)</span>}</td><td className="num">{l.qty}</td><td className="num">{num(l.unit_price)}</td><td className="num">{num(l.unit_price * l.qty)}</td></tr>)}</tbody>
          </table></div>
        ) : <Empty>No items on this order yet. <Link to={`/order/${o.id}`}>Add items</Link></Empty>}
        <div className="row">
          <Link className="btn sm" to={`/order/${o.id}`} style={{ display: "inline-grid", placeItems: "center", textDecoration: "none", color: "var(--ink)" }}>Add items</Link>
          <button className="btn sm" disabled={!calc || o.lines.length < 2} onClick={() => setModal("split")}>Split bill</button>
          {can("bill.discount") && <button className="btn sm" disabled={!calc} onClick={() => setModal("discount")}>Discount{o.discount_kind ? " (applied)" : ""}</button>}
          <button className="btn sm" disabled={!calc} onClick={() => setModal("void")}>Void item (needs reason)</button>
          <button className="btn sm" onClick={() => setModal("move")}>Move / merge table</button>
        </div>
        {calc && (
          <dl className="totals" style={{ margin: "8px 0 0 auto" }}>
            <dt>Subtotal{calc.discountTotal > 0 ? " (after discount)" : ""}</dt><dd>{num(calc.netTotal)}</dd>
            {calc.discountTotal > 0 && <><dt>Discount given</dt><dd>−{num(calc.discountTotal)}</dd></>}
            {calc.serviceCharge > 0 && <><dt>Service charge {outlet.service_charge_bp / 100}%</dt><dd>{num(calc.serviceCharge)}</dd></>}
            <dt>Taxable amount</dt><dd>{num(calc.netTotal + calc.serviceCharge)}</dd>
            {outlet.vat_bp > 0 && <><dt>VAT {outlet.vat_bp / 100}%</dt><dd>{num(calc.vat)}</dd></>}
            <dt className="big">Total (Rs.)</dt><dd className="bigv">{num(total)}</dd>
          </dl>
        )}
      </section>

      <section className="billside">
        <div className="card col"><h2 style={{ fontSize: 15 }}>Buyer (optional)</h2>
          <Field label="Buyer PAN, for a business bill"><input inputMode="numeric" maxLength={9} placeholder="9 digits" value={pan} onChange={(e) => setPan(e.target.value.replace(/\D/g, ""))} /></Field>
          <Field label="Buyer name"><input placeholder="Name or company" value={buyer} onChange={(e) => setBuyer(e.target.value)} /></Field>
          {pan && pan.length !== 9 && <span className="tiny" style={{ color: "var(--red)" }}>PAN must be 9 digits</span>}
        </div>
        <div className="card col"><h2 style={{ fontSize: 15 }}>Payment</h2>
          <div className="paygrid">
            {["fonepay", "cash", "card", "esewa_khalti", "credit"].map((m) => <button key={m} className={`paybtn ${mode === m && !splitPay ? "on" : ""}`} onClick={() => { setSplitPay(false); setMode(m); setConfirmed(false); }}>{METHOD[m].replace("Customer credit", "Customer credit")}</button>)}
            {hotel && <button className={`paybtn room ${mode === "room" && !splitPay ? "on" : ""}`} onClick={() => { setSplitPay(false); setMode("room"); }}>Charge to room</button>}
          </div>
          {!hotel && <p className="hint">Charge to room appears only at hotels with the restaurant module.</p>}
          {!toRoom && <button className="btn sm" onClick={() => { setSplitPay(!splitPay); setRows(splitPay ? [] : [{ method: "cash", amount: Math.floor(total / 2) }, { method: "fonepay", amount: total - Math.floor(total / 2) }]); }}>{splitPay ? "Use a single payment" : "Mixed payment"}</button>}
          {splitPay && <SplitRows rows={rows} setRows={setRows} total={total} />}
          {mode === "cash" && !splitPay && <Field label="Cash received (optional, to show change)"><input inputMode="decimal" value={received} onChange={(e) => setReceived(e.target.value)} placeholder={num(total)} /></Field>}
          {change !== null && change >= 0 && <div className="note good"><strong>Change to return: {rs(change)}</strong></div>}
          {needsQr && <>
            {qrs[mode] && <img src={qrs[mode]} alt="Shop payment QR" style={{ width: 220, maxWidth: "100%", background: "#fff", border: "1px solid #ddd", borderRadius: 8, alignSelf: "center" }} />}
            <div className="note warn"><strong>Show your shop QR.</strong> Check the payment arrived in your {mode === "esewa_khalti" ? "eSewa / Khalti" : "Fonepay"} app before you confirm.</div>
            <Field label="Transaction reference (optional)"><input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
            <label className="check"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I have confirmed the payment arrived</label>
          </>}
          {(needsCustomer) && <CustomerPick value={customer} onPick={setCustomer} />}
          {toRoom && <RoomPick value={room} onChange={setRoom} />}
          {toRoom ? (
            <button className="btn lg" style={{ background: "var(--amber)", color: "#fff", borderColor: "var(--amber)" }} disabled={!ready || toR.isPending || !calc} onClick={() => toR.mutate(undefined)}>Charge {rs(total)} to room</button>
          ) : (
            <button className="btn primary lg" disabled={!ready || pay.isPending || (!!pan && pan.length !== 9)} onClick={() => pay.mutate(undefined)}>{pay.isPending ? "Working…" : `Confirm ${rs(total)} and print`}</button>
          )}
          {toRoom && <p className="hint">The bill moves to the guest's folio. The tax invoice prints at check-out.</p>}
          <p className="hint" style={{ fontSize: 12 }}>Reprints are marked "Copy of Original" with the print count, as the IRD requires.</p>
        </div>
      </section>

      {modal === "split" && <SplitModal o={o} onClose={() => setModal(null)} />}
      {modal === "discount" && <DiscountModal o={o} onClose={() => setModal(null)} />}
      {modal === "void" && <VoidModal o={o} onClose={() => setModal(null)} />}
      {modal === "move" && <MoveModal o={o} onClose={() => setModal(null)} />}
    </>
  );
}

export function SplitRows({ rows, setRows, total }: { rows: Pay[]; setRows: (r: Pay[]) => void; total: number }) {
  const left = total - rows.reduce((a, r) => a + r.amount, 0);
  return (
    <div className="col">
      {rows.map((r, i) => (
        <div key={i} className="row" style={{ flexWrap: "nowrap" }}>
          <select value={r.method} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, method: e.target.value } : x)))} style={{ flex: 1.2 }}>{["cash", "card", "fonepay", "esewa_khalti", "credit"].map((m) => <option key={m} value={m}>{METHOD[m]}</option>)}</select>
          <input style={{ flex: 1 }} inputMode="decimal" aria-label="Amount" defaultValue={(r.amount / 100).toFixed(2)} key={r.amount} onBlur={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: Math.max(0, parseRs(e.target.value) || 0) } : x)))} />
          <button className="btn sm" aria-label="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <div className="row sp small"><button className="btn sm" onClick={() => setRows([...rows, { method: "cash", amount: Math.max(0, left) }])}>+ Add payment</button><span style={{ color: left === 0 ? "var(--green)" : "var(--red)", fontWeight: 600 }}>{left === 0 ? "Matches the total" : left > 0 ? `Rs. ${num(left)} still to pay` : `Rs. ${num(-left)} too much`}</span></div>
    </div>
  );
}

export function CustomerPick({ value, onPick }: { value: any; onPick: (c: any) => void }) {
  const [q, setQ] = useState("");
  const list = useGet<any[]>(`/customers?q=${encodeURIComponent(q)}`);
  const [adding, setAdding] = useState(false);
  const [nc, setNc] = useState({ name: "", phone: "", pan: "" });
  const create = useAct(() => post<{ id: string }>("/customers", nc), { ok: "Customer added", onDone: (r) => { onPick({ id: r.id, ...nc, credit_balance: 0 }); setAdding(false); } });
  if (value) return <div className="note good row sp"><span><strong>{value.name}</strong> · owes {rs(value.credit_balance)}</span><button className="btn sm" onClick={() => onPick(null)}>Change</button></div>;
  return (
    <div className="col">
      <Field label="Customer for credit"><input placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
      {(list.data ?? []).slice(0, 4).map((c) => <button key={c.id} className="obtn" onClick={() => onPick(c)}><b>{c.name}</b><span className="small muted">{c.phone ?? ""} · owes {rs(c.credit_balance)}</span></button>)}
      {adding ? (
        <div className="col"><input placeholder="Name" value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} /><input placeholder="Phone" value={nc.phone} onChange={(e) => setNc({ ...nc, phone: e.target.value })} /><button className="btn primary sm" disabled={nc.name.length < 2} onClick={() => create.mutate(undefined)}>Save customer</button></div>
      ) : <button className="btn sm" onClick={() => setAdding(true)}>+ New customer</button>}
    </div>
  );
}

function RoomPick({ value, onChange }: { value: { reservationId: string; folio: string }; onChange: (v: { reservationId: string; folio: string }) => void }) {
  const g = useGet<any[]>("/hotel/in-house");
  return (
    <div className="col">
      <Field label="Guest's room"><select value={value.reservationId} onChange={(e) => onChange({ ...value, reservationId: e.target.value })}><option value="">Choose a checked-in guest…</option>{(g.data ?? []).map((r) => <option key={r.id} value={r.id}>Room {r.room} · {r.guest}</option>)}</select></Field>
      <Field label="Folio"><select value={value.folio} onChange={(e) => onChange({ ...value, folio: e.target.value })}><option value="guest">Guest folio</option><option value="company">Company folio</option></select></Field>
    </div>
  );
}

function SplitModal({ o, onClose }: { o: any; onClose: () => void }) {
  const nav = useNavigate();
  const [sel, setSel] = useState<string[]>([]);
  const act = useAct(() => post<{ id: string }>(`/orders/${o.id}/split`, { lineIds: sel }), { ok: "Bill split", onDone: (r) => { onClose(); nav(`/billing/${r.id}`); } });
  return (
    <Modal title="Split bill by item" onClose={onClose}>
      <p className="hint">Tick the items that go on a separate bill. Each bill is paid and numbered on its own.</p>
      {o.lines.map((l: any) => <label key={l.id} className="check"><input type="checkbox" checked={sel.includes(l.id)} onChange={(e) => setSel(e.target.checked ? [...sel, l.id] : sel.filter((x) => x !== l.id))} /><span className="grow">{l.qty} × {l.name}</span><span>{rs(l.qty * l.unit_price)}</span></label>)}
      <p className="hint">To split by amount instead, use “Mixed payment” and let each guest pay their part.</p>
      <button className="btn primary" disabled={!sel.length || sel.length >= o.lines.length || act.isPending} onClick={() => act.mutate(undefined)}>Create separate bill</button>
    </Modal>
  );
}

function DiscountModal({ o, onClose }: { o: any; onClose: () => void }) {
  const [kind, setKind] = useState<"percent" | "amount">(o.discount_kind ?? "percent");
  const [val, setVal] = useState(o.discount_kind === "amount" ? String(o.discount_value / 100) : o.discount_kind === "percent" ? String(o.discount_value / 100) : "");
  const act = useAct(() => post(`/orders/${o.id}/discount`, { kind, value: kind === "percent" ? Math.round(Number(val) * 100) : parseRs(val || "0") }), { ok: "Discount saved", onDone: onClose });
  const remove = useAct(() => post(`/orders/${o.id}/discount`, { kind: "amount", value: 0 }), { ok: "Discount removed", onDone: onClose });
  return (
    <Modal title="Discount" onClose={onClose}>
      <div className="tabs"><button className={`tab ${kind === "percent" ? "on" : ""}`} onClick={() => setKind("percent")}>Percent</button><button className={`tab ${kind === "amount" ? "on" : ""}`} onClick={() => setKind("amount")}>Amount (Rs.)</button></div>
      <Field label={kind === "percent" ? "Discount %" : "Discount amount (Rs.)"}><input inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} autoFocus /></Field>
      <p className="hint">Service charge and VAT are worked out after the discount. This is recorded in the audit log.</p>
      <div className="row"><button className="btn primary" disabled={act.isPending} onClick={() => act.mutate(undefined)}>Apply</button>{o.discount_kind && <button className="btn" onClick={() => remove.mutate(undefined)}>Remove discount</button>}</div>
    </Modal>
  );
}

function VoidModal({ o, onClose }: { o: any; onClose: () => void }) {
  const [line, setLine] = useState<any>(null);
  const [reason, setReason] = useState(REASONS[0]!);
  const [pin, setPin] = useState("");
  const [needPin, setNeedPin] = useState(false);
  const act = useAct(() => post(`/orders/${o.id}/lines/${line.id}/cancel`, { reason, managerPin: pin || undefined }), { ok: "Item voided and recorded", onDone: onClose });
  return (
    <Modal title="Void an item" onClose={onClose}>
      <p className="hint">A reason is required. Above {rs(useSession().outlet.void_limit)} a manager must approve.</p>
      {o.lines.map((l: any) => <button key={l.id} className={`obtn ${line?.id === l.id ? "on" : ""}`} onClick={() => setLine(l)}><b>{l.qty} × {l.name}</b><span className="small muted">{rs(l.qty * l.unit_price)}</span></button>)}
      {line && <Field label="Reason"><select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select></Field>}
      {needPin && <Field label="Manager PIN"><input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} autoFocus /></Field>}
      <button className="btn danger" disabled={!line || act.isPending} onClick={() => act.mutate(undefined, { onError: (e) => { if ((e as ApiError).status === 403 && /PIN/.test(e.message)) setNeedPin(true); } })}>Void item</button>
    </Modal>
  );
}

function MoveModal({ o, onClose }: { o: any; onClose: () => void }) {
  const nav = useNavigate();
  const floor = useGet<{ tables: any[] }>("/floor");
  const open = useGet<OpenBill[]>("/orders/open");
  const move = useAct((tableId: string) => post(`/orders/${o.id}/move`, { tableId }), { ok: "Order moved", onDone: onClose });
  const merge = useAct((intoOrderId: string) => post(`/orders/${o.id}/merge`, { intoOrderId }), { ok: "Orders merged", onDone: (_r) => { onClose(); nav("/billing"); } });
  return (
    <Modal title="Move or merge" onClose={onClose}>
      <h3 style={{ fontSize: 15 }}>Move to a free table</h3>
      <div className="row">{(floor.data?.tables ?? []).filter((t) => t.status === "free").map((t) => <button key={t.id} className="btn sm" onClick={() => move.mutate(t.id)}>{t.name}</button>)}</div>
      <h3 style={{ fontSize: 15 }}>Merge into another open bill</h3>
      <div className="col">{(open.data ?? []).filter((b) => b.id !== o.id).map((b) => <button key={b.id} className="obtn" onClick={() => merge.mutate(b.id)}><b>{b.label}</b><span className="small muted">{rs(b.total)}</span></button>)}</div>
      <Chip kind="gray">Items already sent to the kitchen stay with their tickets</Chip>
    </Modal>
  );
}
