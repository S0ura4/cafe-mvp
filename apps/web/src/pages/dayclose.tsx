import { useState } from "react";
import { Link } from "react-router-dom";
import { dual, METHOD, num, parseRs, post, rs, useAct, useGet } from "../lib";
import { Chip, Confirm, Field, Loading, Table } from "../ui";
import { Page } from "../shell";

export default function DayClose() {
  const d = useGet<any>("/day-close");
  const [opening, setOpening] = useState("0");
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [ask, setAsk] = useState(false);
  const close = useAct(() => post("/day-close", { countedCash: parseRs(counted || "0"), openingCash: parseRs(opening || "0"), notes: notes || undefined }), { ok: "Day closed and locked", onDone: () => { setAsk(false); setCounted(""); } });
  if (!d.data) return <Loading />;
  const x = d.data;
  const expected = parseRs(opening || "0") + x.cashSales - x.cashExpenses;
  const diff = counted === "" ? null : parseRs(counted) - expected;
  return (
    <Page>
      <h1 style={{ fontSize: 24 }}>Day close</h1>
      <div className="kpis">
        <div className="kpi"><div className="l">Business day</div><div className="v" style={{ fontSize: 20 }}>{dual(x.businessDate)}</div></div>
        <div className="kpi"><div className="l">Bills today</div><div className="v">{x.bills}</div></div>
        <div className="kpi"><div className="l">Sales today (incl. VAT)</div><div className="v">{rs(x.sales)}</div>{x.credited > 0 && <div className="d">credit notes {rs(x.credited)}</div>}</div>
        <div className="kpi"><div className="l">Cash sales</div><div className="v">{rs(x.cashSales)}</div></div>
        <div className="kpi"><div className="l">Cash expenses</div><div className="v">{rs(x.cashExpenses)}</div><div className="d"><Link to="/expenses">Add or check</Link></div></div>
      </div>
      {x.openOrders > 0 && <div className="note warn"><strong>{x.openOrders} open order{x.openOrders > 1 ? "s" : ""}.</strong> Bill or cancel them before closing the day.</div>}
      <div className="row" style={{ alignItems: "flex-start", gap: 20 }}>
        <section className="card col" style={{ flex: "1 1 360px" }}>
          <h2>Count the cash</h2>
          <Field label="Cash in the drawer at the start of the day (Rs.)"><input inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} /></Field>
          <div className="row sp"><span className="muted">Expected cash (start + cash sales − cash expenses)</span><b>{rs(expected)}</b></div>
          <Field label="Cash counted now (Rs.)"><input inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} placeholder="0.00" /></Field>
          {diff !== null && <div className={`note ${diff === 0 ? "good" : Math.abs(diff) <= 5000 ? "warn" : "warn"}`}><strong>{diff === 0 ? "Cash matches exactly" : diff > 0 ? `Cash is over by ${rs(diff)}` : `Cash is short by ${rs(-diff)}`}</strong></div>}
          <Field label="Notes (optional)"><textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <button className="btn primary lg" disabled={counted === "" || x.openOrders > 0 || close.isPending} onClick={() => setAsk(true)}>Close the day</button>
          <p className="hint">Closing locks today's bills and starts the next business day. This cannot be undone.</p>
        </section>
        <section className="card" style={{ flex: "1 1 320px" }}>
          <h2>Payments today</h2>
          <Table rows={x.byMethod} empty="No payments yet" cols={[{ key: "method", label: "Method", render: (r: any) => METHOD[r.method] ?? r.method }, { key: "n", label: "Payments", num: true }, { key: "amount", label: "Amount", num: true, render: (r: any) => num(r.amount) }]} />
        </section>
      </div>
      <section className="card"><h2>Recent closes</h2>
        <Table rows={x.history} empty="No days closed yet" cols={[
          { key: "business_date", label: "Day", render: (r: any) => dual(r.business_date) }, { key: "sales_total", label: "Sales", num: true, render: (r: any) => rs(r.sales_total) },
          { key: "expected_cash", label: "Expected cash", num: true, render: (r: any) => rs(r.expected_cash) }, { key: "counted_cash", label: "Counted", num: true, render: (r: any) => rs(r.counted_cash) },
          { key: "difference", label: "Difference", num: true, render: (r: any) => (r.difference === 0 ? <Chip kind="green">Matched</Chip> : <Chip kind={Math.abs(r.difference) <= 5000 ? "gray" : "amber"}>{r.difference > 0 ? "+" : ""}{num(r.difference)}</Chip>) },
          { key: "closed_by_name", label: "Closed by" }]} />
      </section>
      {ask && <Confirm title="Close the day?" text={`Closing ${dual(x.businessDate)} with counted cash ${rs(parseRs(counted || "0"))}. Bills for this day will be locked.`} yes="Close the day" onYes={() => close.mutate(undefined)} onNo={() => setAsk(false)} />}
    </Page>
  );
}
