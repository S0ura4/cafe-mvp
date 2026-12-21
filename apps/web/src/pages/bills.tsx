import { useState } from "react";
import { Link } from "react-router-dom";
import { bs, dShort, rs, useGet } from "../lib";
import { Chip, Table } from "../ui";
import { Page } from "../shell";

export default function Bills() {
  const [q, setQ] = useState("");
  const list = useGet<any[]>(`/invoices?q=${encodeURIComponent(q)}`);
  return (
    <Page>
      <div className="row sp"><h1 style={{ fontSize: 24 }}>Bills &amp; reprints</h1><input style={{ maxWidth: 320 }} placeholder="Search bill no., buyer name or PAN" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search bills" /></div>
      <div className="card">
        <Table rows={list.data ?? []} empty={list.isLoading ? "Loading…" : "No bills found"} cols={[
          { key: "bill_number", label: "Bill no.", render: (r) => <Link to={`/receipt/${r.id}`}>{r.bill_number}</Link> },
          { key: "date", label: "Date", render: (r) => `${bs(String(r.ad_date).slice(0, 10))} BS · ${dShort(String(r.ad_date).slice(0, 10))}` },
          { key: "table_label", label: "Table / room", render: (r) => r.table_label ?? "" },
          { key: "buyer_name", label: "Buyer", render: (r) => r.buyer_name ?? "" },
          { key: "grand_total", label: "Total", num: true, render: (r) => rs(r.grand_total) },
          { key: "status", label: "Status", render: (r) => (r.credited >= r.grand_total ? <Chip kind="red">Cancelled</Chip> : r.credited > 0 ? <Chip kind="amber">Part credited</Chip> : <Chip kind="green">Active</Chip>) },
        ]} />
      </div>
      <p className="hint">Bills can never be edited or deleted. To correct one, cancel it with a reason (credit note) and issue a new bill.</p>
    </Page>
  );
}
