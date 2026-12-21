import { useState } from "react";
import { bs, dLong, download, useGet } from "../lib";
import { useSession } from "../session";
import { Loading, Table } from "../ui";
import { Page } from "../shell";

export default function GuestRegister() {
  const { outlet } = useSession();
  const [date, setDate] = useState(outlet.business_date);
  const g = useGet<any>(`/hotel/guest-register?date=${date}`);
  return (
    <Page>
      <div className="row sp"><h1 style={{ fontSize: 24 }}>Guest register</h1>
        <div className="row noprint"><input type="date" style={{ width: 170 }} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Date" />
          <button className="btn" onClick={() => download(`/hotel/guest-register?date=${date}&format=csv`, `guest-register-${date}.csv`).catch(() => {})}>Export to Excel (CSV)</button><button className="btn" onClick={() => window.print()}>Print</button></div></div>
      <div className="card">
        <h2>{outlet.name} · {dLong(date)} · {bs(date)} BS</h2>
        {!g.data ? <Loading /> : <Table rows={g.data.rows} empty="No guests in the house on this date" cols={g.data.cols.map((c: any) => ({ key: c.key, label: c.label }))} />}
      </div>
      <p className="hint">Foreign guests are listed first. The exact format police and immigration require is still to be confirmed, so this lists every detail they usually ask for.</p>
    </Page>
  );
}
