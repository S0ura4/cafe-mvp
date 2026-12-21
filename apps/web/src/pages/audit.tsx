import { useState } from "react";
import { dShort, timeOf, useGet } from "../lib";
import { Loading } from "../ui";
import { Page } from "../shell";

const FILTERS = [["", "Everything"], ["invoice", "Bills"], ["order", "Orders"], ["menu", "Menu"], ["staff", "Staff"], ["reservation", "Reservations"], ["folio", "Folios"], ["login", "Logins"], ["night_audit", "Night audit"], ["day", "Day close"]];
const brief = (v: any) => (v ? Object.entries(v).filter(([, x]) => x !== null && x !== undefined && typeof x !== "object").map(([k, x]) => `${k}: ${x}`).join(" · ") : "");

export default function Audit() {
  const [f, setF] = useState("");
  const log = useGet<any[]>(`/audit?limit=200&action=${f}`, { keepPrevious: true });
  if (!log.data) return <Loading />;
  return (
    <Page>
      <h1 style={{ fontSize: 24 }}>Audit log</h1>
      <div className="tabs">{FILTERS.map(([k, l]) => <button key={k} className={`tab ${f === k ? "on" : ""}`} onClick={() => setF(k!)}>{l}</button>)}</div>
      <div className="card"><div className="tablewrap"><table>
        <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
        <tbody>{log.data.map((a) => (
          <tr key={a.id}><td className="nowrap">{dShort(String(a.at).slice(0, 10))} {timeOf(a.at)}</td><td>{a.user_name ?? "System"}</td><td><b>{a.action}</b></td>
            <td className="small">{a.before && <span className="muted">before: {brief(a.before)} </span>}{a.after && <span>{a.before ? "→ " : ""}{brief(a.after)}</span>}</td></tr>))}</tbody>
      </table></div></div>
      <p className="hint">Every change, void, discount and login is recorded with who did it and when. Nobody can edit or delete this log.</p>
    </Page>
  );
}
