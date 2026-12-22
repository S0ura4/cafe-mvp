import { useState } from "react";
import { METHOD, dShort, parseRs, post, rs, useAct, useGet } from "../lib";
import { Field, Loading, Modal, Table } from "../ui";
import { Page } from "../shell";
import { Link } from "react-router-dom";

export default function Customers() {
  const [q, setQ] = useState("");
  const list = useGet<any[]>(`/customers?q=${encodeURIComponent(q)}`);
  const [add, setAdd] = useState(false);
  const [view, setView] = useState<string | null>(null);
  return (
    <Page>
      <div className="row sp"><h1 style={{ fontSize: 24 }}>Customers</h1><div className="row"><input style={{ maxWidth: 280 }} placeholder="Search name, phone or PAN" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" /><button className="btn primary" onClick={() => setAdd(true)}>+ New customer</button></div></div>
      <div className="card">
        <Table rows={list.data ?? []} empty={list.isLoading ? "Loading…" : "No customers yet"} cols={[
          { key: "name", label: "Name", render: (r) => <button className="btn sm" style={{ border: 0, background: "none", color: "var(--teal-ink)", fontWeight: 700, padding: 0 }} onClick={() => setView(r.id)}>{r.name}</button> },
          { key: "phone", label: "Phone" }, { key: "pan", label: "PAN" },
          { key: "credit_balance", label: "Owes us", num: true, render: (r) => (r.credit_balance > 0 ? <b style={{ color: "var(--amber-ink)" }}>{rs(r.credit_balance)}</b> : "—") }]} />
      </div>
      {add && <AddCustomer onClose={() => setAdd(false)} />}
      {view && <Detail id={view} onClose={() => setView(null)} />}
    </Page>
  );
}

function AddCustomer({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ name: "", phone: "", pan: "" });
  const act = useAct(() => post("/customers", f), { ok: "Customer added", onDone: onClose });
  return (
    <Modal title="New customer" onClose={onClose}>
      <Field label="Name or company"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
      <div className="fgrid"><Field label="Phone"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field><Field label="PAN (business buyers)"><input inputMode="numeric" maxLength={9} value={f.pan} onChange={(e) => setF({ ...f, pan: e.target.value.replace(/\D/g, "") })} /></Field></div>
      <button className="btn primary lg" disabled={f.name.length < 2 || (!!f.pan && f.pan.length !== 9) || act.isPending} onClick={() => act.mutate(undefined)}>Save</button>
    </Modal>
  );
}

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const c = useGet<any>(`/customers/${id}`);
  const [amt, setAmt] = useState("");
  const [method, setMethod] = useState("cash");
  const settle = useAct(() => post(`/customers/${id}/settle`, { amount: parseRs(amt), method }), { ok: "Payment recorded", onDone: () => setAmt("") });
  if (!c.data) return <Modal title="Customer" onClose={onClose}><Loading /></Modal>;
  const x = c.data;
  return (
    <Modal title={x.name} onClose={onClose} wide>
      <div className="row"><span className="muted">{x.phone ?? "no phone"}</span>{x.pan && <span className="chip gray">PAN {x.pan}</span>}<span className="chip amber">Owes {rs(x.credit_balance)}</span></div>
      {x.credit_balance > 0 && (
        <div className="row" style={{ alignItems: "flex-end" }}>
          <Field label="Payment received (Rs.)"><input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} /></Field>
          <Field label="Paid by"><select value={method} onChange={(e) => setMethod(e.target.value)}>{["cash", "card", "fonepay", "esewa_khalti"].map((m) => <option key={m} value={m}>{METHOD[m]}</option>)}</select></Field>
          <button className="btn primary" disabled={!amt || settle.isPending} onClick={() => settle.mutate(undefined)}>Record payment</button>
        </div>
      )}
      <h3 style={{ fontSize: 15 }}>Recent visits</h3>
      <Table rows={x.visits} empty="No bills yet" cols={[{ key: "bill_number", label: "Bill", render: (r: any) => <Link to={`/receipt/${r.id}`}>{r.bill_number}</Link> }, { key: "ad_date", label: "Date", render: (r: any) => dShort(String(r.ad_date).slice(0, 10)) }, { key: "grand_total", label: "Total", num: true, render: (r: any) => rs(r.grand_total) }]} />
      <h3 style={{ fontSize: 15 }}>Credit ledger</h3>
      <Table rows={x.ledger} empty="No credit movements" cols={[{ key: "created_at", label: "When", render: (r: any) => dShort(String(r.created_at).slice(0, 10)) }, { key: "reason", label: "Reason" }, { key: "delta", label: "Amount", num: true, render: (r: any) => (r.delta > 0 ? "+" : "−") + rs(Math.abs(r.delta)) }]} />
    </Modal>
  );
}
