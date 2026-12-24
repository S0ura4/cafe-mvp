import { useState } from "react";
import { adObj, bs, METHOD, num, rs, rsInt, useGet } from "../lib";
import { useSession } from "../session";
import { Loading } from "../ui";

const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hourLabel = (h: number) => (h === 12 ? "12 PM" : h > 12 ? `${h - 12} PM` : `${h} AM`);
const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null);

export default function Dashboard() {
  const { me, outlet } = useSession();
  const [scope, setScope] = useState<string>(me.outlets.length > 1 ? "all" : outlet.id);
  const d = useGet<any>("/dashboard", { outlet: scope, refetch: 30_000, keepPrevious: true });
  if (!d.data) return <Loading />;
  const x = d.data;
  const dow = WD[adObj(x.date).getDay()];
  const sp = pct(x.kpi.sales, x.kpi.prevSales), bp = x.kpi.bills - x.kpi.prevBills;
  const max = Math.max(...x.hours.map((h: any) => h.total), 1);
  const peak = x.hours.find((h: any) => h.hour === x.peakHour);
  const title = x.dinnerShare >= 0.3 ? `Dinner is the peak: 6 to 9 PM brings ${Math.round(x.dinnerShare * 100)}% of today's sales` : peak ? `Busiest hour so far: ${hourLabel(peak.hour)}` : "No sales yet today";
  const kpis = [
    { l: "Sales today (incl. VAT)", v: rsInt(x.kpi.sales), d: sp === null ? "no comparison yet" : `${sp >= 0 ? "+" : ""}${sp}% vs last ${dow}`, c: sp === null ? "" : sp >= 0 ? "up" : "down" },
    { l: "Expenses today", v: rsInt(x.kpi.expenses), d: "cash and other", c: "" },
    { l: "Sales minus expenses", v: rsInt(x.kpi.leftOver), d: "today", c: x.kpi.leftOver < 0 ? "down" : "up" },
    { l: "Bills issued", v: String(x.kpi.bills), d: `${bp >= 0 ? "+" : ""}${bp} vs last ${dow}`, c: bp >= 0 ? "up" : "down" },
    { l: "Average bill", v: rsInt(x.kpi.avg), d: "per bill", c: "" },
    ...(x.kpi.rooms ? [{ l: "Room occupancy tonight", v: `${Math.round(x.kpi.occupancy * 100)}%`, d: `${x.kpi.occupied} of ${x.kpi.rooms} rooms`, c: "" }] : []),
    { l: "VAT collected (13%)", v: rsInt(x.kpi.vat), d: "for the sales register", c: "" },
  ];
  return (
    <>
      <div className="hdr" style={{ position: "static", minHeight: 52, background: "var(--bg)", color: "var(--ink)", padding: "12px 24px 0" }}>
        <h1 style={{ fontSize: 22 }}>Owner dashboard</h1>
        <label className="sr" htmlFor="scope">Outlet</label>
        <select id="scope" value={scope} onChange={(e) => setScope(e.target.value)} style={{ background: "var(--card)", color: "var(--ink)", borderColor: "var(--line)", height: 40 }}>
          {me.outlets.length > 1 && <option value="all">All outlets ({me.outlets.length})</option>}
          {me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <span className="muted small" style={{ marginLeft: "auto" }}>Today, {bs(x.date)} BS</span>
      </div>
      <main className="page" style={{ paddingTop: 12 }}>
        <div className="kpis">{kpis.map((k) => <div key={k.l} className="kpi"><div className="l">{k.l}</div><div className="v">{k.v}</div><div className={`d ${k.c}`}>{k.d}</div></div>)}</div>

        <div className="row" style={{ alignItems: "stretch", gap: 20, flexWrap: "wrap" }}>
          <section className="card col" style={{ flex: "999 1 520px", minWidth: 0 }}>
            <h2>{title}</h2>
            <div className="bars" role="img" aria-label={peak && peak.total ? `Sales by hour, 8 AM to 9 PM; peak at ${hourLabel(peak.hour)}, ${rsInt(peak.total)}` : "Sales by hour"}>
              {x.hours.map((h: any) => (
                <div key={h.hour} className="b"><span>{(h.total / 100000).toFixed(1)}</span><div className={h.hour >= 18 && h.hour <= 20 ? "peak" : ""} style={{ height: Math.max(2, Math.round((h.total / max) * 180)) }} /></div>
              ))}
            </div>
            <div className="barlabels">{x.hours.map((h: any) => <span key={h.hour}>{hourLabel(h.hour)}</span>)}</div>
            <span className="tiny muted">Sales in thousands of rupees, including VAT.</span>
          </section>
          <section className="card col" style={{ flex: "1 1 320px" }}>
            <h2>Needs your attention</h2>
            {x.attention.length === 0 && <div className="note good"><strong>All clear</strong> · nothing needs attention</div>}
            {x.attention.map((a: any, i: number) => <div key={i} className={`note ${a.tone}`}><strong>{a.title}</strong> {a.text}</div>)}
          </section>
        </div>

        <div className="row" style={{ alignItems: "stretch", gap: 20, flexWrap: "wrap" }}>
          <section className="card" style={{ flex: "1 1 420px", minWidth: 0 }}>
            <h2>Top items today</h2>
            <div className="tablewrap"><table><thead><tr><th>Item</th><th className="num">Sold</th><th className="num">Sales (Rs.)</th></tr></thead>
              <tbody>{x.topItems.map((t: any) => <tr key={t.item}><td>{t.item}</td><td className="num">{t.sold}</td><td className="num">{num(t.total).replace(/\.00$/, "")}</td></tr>)}</tbody></table></div>
          </section>
          <section className="card" style={{ flex: "1 1 420px", minWidth: 0 }}>
            <h2>Payments today</h2>
            <div className="tablewrap"><table><thead><tr><th>Method</th><th className="num">Bills</th><th className="num">Amount (Rs.)</th></tr></thead>
              <tbody>{x.payments.map((p: any) => <tr key={p.method}><td>{METHOD[p.method] ?? p.method}</td><td className="num">{p.bills}</td><td className="num">{num(p.amount).replace(/\.00$/, "")}</td></tr>)}
                {x.roomCharges.bills > 0 && <tr><td>Charged to rooms</td><td className="num">{x.roomCharges.bills}</td><td className="num">{num(x.roomCharges.amount).replace(/\.00$/, "")}</td></tr>}</tbody></table></div>
          </section>
        </div>
        <span className="hint">All figures are live from today's bills. {rs(0).slice(0, 0)}</span>
      </main>
    </>
  );
}
