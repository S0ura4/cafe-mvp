import { useState } from "react";
import { Link } from "react-router-dom";
import { dShort, useGet } from "../lib";
import { Loading, Modal, Table } from "../ui";
import { Page } from "../shell";

export default function Guests() {
  const [q, setQ] = useState("");
  const list = useGet<any[]>(`/guests?q=${encodeURIComponent(q)}`);
  const [view, setView] = useState<string | null>(null);
  return (
    <Page>
      <div className="row sp"><h1 style={{ fontSize: 24 }}>Guests</h1><input style={{ maxWidth: 300 }} placeholder="Search name, phone or ID number" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search guests" /></div>
      <div className="card"><Table rows={list.data ?? []} empty={list.isLoading ? "Loading…" : "No guests found"} cols={[
        { key: "name", label: "Name", render: (r) => <button className="btn sm" style={{ border: 0, background: "none", color: "var(--teal-ink)", fontWeight: 700, padding: 0 }} onClick={() => setView(r.id)}>{r.name}</button> },
        { key: "nationality", label: "Nationality" }, { key: "phone", label: "Phone" }, { key: "id", label: "ID", render: (r) => (r.id_number ? `${r.id_type} · ${r.id_number}` : "—") }, { key: "stays", label: "Stays", num: true }]} /></div>
      {view && <Detail id={view} onClose={() => setView(null)} />}
    </Page>
  );
}

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const g = useGet<any>(`/guests/${id}`);
  if (!g.data) return <Modal title="Guest" onClose={onClose}><Loading /></Modal>;
  const x = g.data;
  return (
    <Modal title={x.name} onClose={onClose}>
      <div className="col small"><span>{x.nationality}{x.phone ? ` · ${x.phone}` : ""}{x.email ? ` · ${x.email}` : ""}</span><span>{x.id_type ? `${x.id_type}: ${x.id_number}` : "No ID on file yet"}{x.visa_no ? ` · visa ${x.visa_no}${x.visa_expiry ? ` (until ${x.visa_expiry})` : ""}` : ""}</span>{x.address && <span>{x.address}</span>}</div>
      <h3 style={{ fontSize: 15 }}>Stays</h3>
      <Table rows={x.stays} empty="No stays yet" cols={[{ key: "code", label: "Booking", render: (r: any) => <Link to={`/folio/${r.id}`}>{r.code}</Link> }, { key: "room", label: "Room" }, { key: "check_in", label: "Dates", render: (r: any) => `${dShort(r.check_in)} → ${dShort(r.check_out)}` }, { key: "status", label: "Status", render: (r: any) => r.status.replace("_", " ") }]} />
    </Modal>
  );
}
