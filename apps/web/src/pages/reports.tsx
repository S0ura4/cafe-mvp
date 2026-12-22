import { useState } from "react";
import { addDays, bs, dLong, download, METHOD, num, useGet } from "../lib";
import { useSession } from "../session";
import { Chip, Empty, Field, Loading } from "../ui";
import { Page } from "../shell";

const TABS = [
  { id: "daily", label: "Daily sales" }, { id: "items", label: "Sales by item" }, { id: "staff", label: "Sales by staff" }, { id: "payments", label: "Payments" },
  { id: "sales-register", label: "Sales register (IRD)" }, { id: "vat-summary", label: "VAT summary" }, { id: "cancelled", label: "Cancelled bills" },
];

export default function Reports() {
  const { me, outlet } = useSession();
  const [tab, setTab] = useState("daily");
  const [to, setTo] = useState(outlet.business_date);
  const [from, setFrom] = useState(addDays(outlet.business_date, -6));
  const [scope, setScope] = useState(outlet.id);
  const r = useGet<any>(`/reports/${tab}?from=${from}&to=${to}`, { outlet: scope, keepPrevious: true });
  const name = TABS.find((t) => t.id === tab)!.label;
  return (
    <Page>
      <h1 style={{ fontSize: 24 }}>Reports</h1>
      <div className="tabs noprint">{TABS.map((t) => <button key={t.id} className={`tab ${t.id === tab ? "on" : ""}`} onClick={() => setTab(t.id)}>{t.label}</button>)}</div>
      <div className="card row noprint" style={{ alignItems: "flex-end" }}>
        <Field label="From"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        {me.outlets.length > 1 && <Field label="Outlet"><select value={scope} onChange={(e) => setScope(e.target.value)}><option value="all">All outlets</option>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>}
        <div className="row" style={{ marginLeft: "auto" }}>
          <button className="btn" onClick={() => download(`/reports/${tab}?from=${from}&to=${to}&format=csv`, `${tab}-${from}-to-${to}.csv`).catch(() => {})}>Export to Excel (CSV)</button>
          <button className="btn" onClick={() => window.print()}>Print / save as PDF</button>
        </div>
      </div>
      <div className="card">
        <h2>{name}</h2>
        <p className="hint">{dLong(from)} to {dLong(to)} · {bs(from)} to {bs(to)} BS · {scope === "all" ? "all outlets" : me.outlets.find((o) => o.id === scope)?.name}</p>
        {!r.data ? <Loading /> : !r.data.rows.length ? <Empty>No data for these dates.</Empty> : (
          <div className="tablewrap"><table className="stack">
            <thead><tr>{r.data.cols.map((c: any) => <th key={c.key} className={c.money || ["bills", "sold"].includes(c.key) ? "num" : ""}>{c.label}</th>)}</tr></thead>
            <tbody>{r.data.rows.map((row: any, i: number) => (
              <tr key={i}>{r.data.cols.map((c: any) => {
                const v = row[c.key];
                const isNum = c.money || ["bills", "sold"].includes(c.key);
                return <td key={c.key} data-label={c.label} className={isNum ? "num" : ""} style={c.money && v < 0 ? { color: "var(--red)" } : undefined}>{c.money ? num(v ?? 0) : c.key === "method" ? METHOD[v] ?? v : c.key === "status" && /^Credit/.test(v) ? <Chip kind="red">{v}</Chip> : String(v ?? "").slice(0, c.key.includes("date") ? 10 : 200)}</td>;
              })}</tr>))}</tbody>
          </table></div>
        )}
      </div>
    </Page>
  );
}
