import { groupLines } from "@app/shared";
import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { dual, METHOD, num, parseRs, post, rs, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { Chip, Field, Loading, Modal } from "../ui";
import { Logo, Page } from "../shell";

export default function Receipt() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const { can, me } = useSession();
  const inv = useGet<any>(`/invoices/${id}`);
  const [text, setText] = useState<string | null>(null);
  const [showText, setShowText] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [shownCount, setShownCount] = useState<number | null>(null);
  const auto = useRef(false);

  const print = useAct(() => post<{ isCopy: boolean; printCount: number; text: string }>(`/invoices/${id}/print`), {
    onDone: (r) => { setText(r.text); setShownCount(r.printCount); setTimeout(() => window.print(), 250); },
  });
  // After "Confirm and print", the original prints right away.
  useEffect(() => { if (sp.get("auto") && inv.data && !auto.current && inv.data.printCount === 0) { auto.current = true; print.mutate(undefined); } }, [inv.data]);

  const i = inv.data;
  if (!i) return <Loading />;
  const count = shownCount ?? i.printCount;
  const copy = count > 1;   // print #1 is the original; every later print is a copy
  return (
    <Page>
      <div className="row noprint">
        <Link to="/bills" className="btn sm" style={{ textDecoration: "none", color: "var(--ink)" }}>← Bills</Link>
        <button className="btn primary" disabled={print.isPending} onClick={() => print.mutate(undefined)}>{i.printCount > 0 ? `Reprint (marked “Copy of Original” #${i.printCount + 1})` : "Print original"}</button>
        <button className="btn" onClick={() => setShowText(!showText)}>{showText ? "Show invoice" : "80 mm receipt text"}</button>
        {can("bill.void") && i.status !== "cancelled" && <button className="btn danger" onClick={() => setVoiding(true)}>Cancel bill (credit note)</button>}
        <span style={{ marginLeft: "auto" }}>{i.status === "cancelled" ? <Chip kind="red">Cancelled</Chip> : i.status === "part_credited" ? <Chip kind="amber">Partly credited</Chip> : <Chip kind="green">Active</Chip>}{" "}<Chip kind="gray">Printed {i.printCount}×</Chip></span>
      </div>
      {showText ? <pre className="receipt" aria-label="80 mm receipt">{text ?? "Press print once to generate the receipt text."}</pre> : (
        <article className="card" style={{ maxWidth: 820, margin: "0 auto", width: "100%" }} aria-label="Tax invoice">
          <div className="row sp" style={{ alignItems: "flex-start" }}>
            <div><Logo src={me.outlets.find((x) => x.name === i.outlet_name)?.logo} size={56} /><h1 style={{ fontSize: 26 }}>{i.tenant.name}</h1><div className="muted">{i.outlet_name}{i.outlet_address ? ` · ${i.outlet_address}` : ""}</div>{i.tenant.pan && <div className="muted">{i.tenant.vat_registered ? "VAT" : "PAN"} No: {i.tenant.pan}</div>}</div>
            <div className="right"><h2 style={{ fontSize: 20 }}>{i.vat_registered ? "TAX INVOICE" : "INVOICE"}</h2>{copy && <div style={{ color: "var(--red)", fontWeight: 700 }}>COPY OF ORIGINAL (print #{count})</div>}</div>
          </div>
          <div className="fgrid mt" style={{ fontSize: 14 }}>
            <div><div className="muted small">Bill no.</div><b>{i.bill_number}</b></div>
            <div><div className="muted small">Date</div><b>{dual(String(i.ad_date).slice(0, 10))}</b></div>
            <div><div className="muted small">Fiscal year</div><b>{i.fiscal_year}</b></div>
            {i.table_label && <div><div className="muted small">Table / room</div><b>{i.table_label}</b></div>}
            <div><div className="muted small">Buyer</div><b>{i.buyer_name ?? "Walk-in"}</b>{i.buyer_pan && <div className="small">PAN {i.buyer_pan}</div>}</div>
            <div><div className="muted small">Cashier</div><b>{i.cashier}</b></div>
          </div>
          <div className="tablewrap mt"><table>
            <thead><tr><th>Description</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
            <tbody>{groupLines<any>(i.lines, (l) => `${l.description}|${l.unit_price}`).map((l) => <tr key={l.id}><td>{l.description}</td><td className="num">{l.qty}</td><td className="num">{num(l.unit_price)}</td><td className="num">{num(l.unit_price * l.qty)}</td></tr>)}</tbody>
          </table></div>
          <dl className="totals" style={{ marginTop: 12 }}>
            <dt>Subtotal</dt><dd>{num(i.gross_total)}</dd>
            {i.discount_total > 0 && <><dt>Discount</dt><dd>−{num(i.discount_total)}</dd></>}
            {i.service_charge > 0 && <><dt>Service charge {i.service_charge_bp / 100}%</dt><dd>{num(i.service_charge)}</dd></>}
            {i.vat_registered && <><dt>VAT {i.vat_bp / 100}%</dt><dd>{num(i.vat)}</dd></>}
            {i.rounding_adjustment !== 0 && <><dt>Rounding</dt><dd>{num(i.rounding_adjustment)}</dd></>}
            <dt className="big">Total (Rs.)</dt><dd className="bigv">{num(i.grand_total)}</dd>
          </dl>
          {i.usd_total && <p className="hint">Guest charged in USD {i.usd_total.toFixed(2)} at Rs. {i.exchange_rate} per USD. The tax invoice is in NPR.</p>}
          <h2 style={{ fontSize: 15, marginTop: 12 }}>Paid by</h2>
          <div className="col" style={{ gap: 4 }}>{i.payments.map((p: any, k: number) => <div key={k} className="row sp"><span>{METHOD[p.method] ?? p.method}{p.reference ? ` · ${p.reference}` : ""}</span><span>{rs(p.amount)}</span></div>)}</div>
          {i.creditNotes.length > 0 && <div className="note warn mt"><strong>Credit notes</strong>{i.creditNotes.map((c: any) => <div key={c.id} className="small">{c.credit_note_number} · {rs(c.amount)} · “{c.reason}” · {c.by_name}</div>)}</div>}
        </article>
      )}
      {voiding && <VoidBill inv={i} onClose={() => setVoiding(false)} />}
    </Page>
  );
}

function VoidBill({ inv, onClose }: { inv: any; onClose: () => void }) {
  const remaining = inv.grand_total - inv.credited;
  const [reason, setReason] = useState("");
  const [partial, setPartial] = useState("");
  const act = useAct(() => post(`/invoices/${inv.id}/void`, { reason, amount: partial ? parseRs(partial) : undefined }), { ok: "Credit note issued", onDone: onClose });
  return (
    <Modal title={`Cancel bill ${inv.bill_number}`} onClose={onClose}>
      <p className="hint">The bill is never deleted. A numbered credit note is issued with your reason, and both appear in the cancelled-bills report.</p>
      <Field label="Reason (required)"><textarea value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      <Field label={`Amount to credit (leave empty for the full ${rs(remaining)})`}><input inputMode="decimal" value={partial} onChange={(e) => setPartial(e.target.value)} /></Field>
      <button className="btn danger lg" disabled={reason.trim().length < 3 || act.isPending} onClick={() => act.mutate(undefined)}>Issue credit note</button>
    </Modal>
  );
}
