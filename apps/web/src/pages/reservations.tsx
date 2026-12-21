import { useState } from "react";
import { Link } from "react-router-dom";
import { dShort, nights, rs, useGet } from "../lib";
import { Chip, Loading, Modal } from "../ui";
import { Page } from "../shell";
import { CheckInModal } from "./roomboard";

const TABS = [["", "All"], ["in_house", "In house"], ["confirmed", "Upcoming"], ["checked_out", "Checked out"], ["cancelled", "Cancelled"], ["no_show", "No-shows"]];
const STATUS: Record<string, [string, "" | "green" | "amber" | "red" | "gray"]> = { in_house: ["In house", ""], confirmed: ["Confirmed", "green"], checked_out: ["Checked out", "gray"], cancelled: ["Cancelled", "red"], no_show: ["No-show", "red"] };

export default function Reservations() {
  const [tab, setTab] = useState("");
  const [q, setQ] = useState("");
  const list = useGet<any[]>(`/reservations?status=${tab}&q=${encodeURIComponent(q)}`, { keepPrevious: true });
  const [ci, setCi] = useState<string | null>(null);
  return (
    <Page>
      <div className="row sp"><h1 style={{ fontSize: 24 }}>Reservations</h1><input style={{ maxWidth: 300 }} placeholder="Search guest, code or room" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search reservations" /></div>
      <div className="tabs">{TABS.map(([k, l]) => <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k!)}>{l}</button>)}</div>
      <div className="card">
        {!list.data ? <Loading /> : (
          <div className="tablewrap"><table>
            <thead><tr><th>Booking</th><th>Guest</th><th>Room</th><th>Stay</th><th>Plan</th><th>Deposit</th><th>Status</th><th /></tr></thead>
            <tbody>{list.data.map((r) => (
              <tr key={r.id}><td><b>{r.code}</b><div className="tiny muted">{r.source.replace("_", "-")}{r.agent_name ? ` · ${r.agent_name}` : ""}</div></td>
                <td>{r.guest}<div className="tiny muted">{r.nationality}</div></td><td>{r.room}</td>
                <td className="nowrap">{dShort(r.check_in)} → {dShort(r.check_out)}<div className="tiny muted">{nights(r.check_in, r.check_out)} night{nights(r.check_in, r.check_out) > 1 ? "s" : ""}</div></td>
                <td>{r.plan}</td>
                <td>{r.deposit_required > 0 ? (r.deposit_paid >= r.deposit_required ? <Chip kind="green">Paid {rs(r.deposit_paid)}</Chip> : <Chip kind="amber">Due {rs(r.deposit_required - r.deposit_paid)}</Chip>) : r.deposit_paid > 0 ? rs(r.deposit_paid) : "—"}</td>
                <td><Chip kind={STATUS[r.status]![1]}>{STATUS[r.status]![0]}</Chip></td>
                <td className="right nowrap"><Link className="btn sm" style={{ textDecoration: "none", color: "var(--ink)", display: "inline-grid", placeItems: "center" }} to={`/folio/${r.id}`}>Open</Link>{r.status === "confirmed" && <> <button className="btn sm primary" onClick={() => setCi(r.id)}>Check in</button></>}</td></tr>))}</tbody>
          </table>{!list.data.length && <div className="empty">No reservations match.</div>}</div>
        )}
      </div>
      {ci && <CheckInLoader id={ci} onClose={() => setCi(null)} />}
    </Page>
  );
}

function CheckInLoader({ id, onClose }: { id: string; onClose: () => void }) {
  const r = useGet<any>(`/reservations/${id}`);
  if (!r.data) return <Modal title="Check in" onClose={onClose}><Loading /></Modal>;
  return <CheckInModal v={r.data} onClose={onClose} />;
}
