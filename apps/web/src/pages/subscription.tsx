import { useState } from "react";
import { dual, post, rs, useAct, useGet } from "../lib";
import { Chip, Field, Loading } from "../ui";
import { Page } from "../shell";

export default function Subscription() {
  const s = useGet<any>("/subscription");
  const [plan, setPlan] = useState("");
  const [months, setMonths] = useState<1 | 12>(12);
  const [ref, setRef] = useState("");
  const renew = useAct(() => post("/subscription/renew", { plan: plan || s.data.plan, months, reference: ref || undefined }), { ok: "Subscription renewed. Thank you!", onDone: () => setTimeout(() => location.reload(), 600) });
  if (!s.data) return <Loading />;
  const x = s.data;
  const sel = x.plans.find((p: any) => p.id === (plan || x.plan));
  const price = sel.monthly * (months === 12 ? 10 : 1);
  return (
    <Page>
      <h1 style={{ fontSize: 24 }}>Subscription</h1>
      <div className="kpis">
        <div className="kpi"><div className="l">Current plan</div><div className="v" style={{ fontSize: 22 }}>{x.plans.find((p: any) => p.id === x.plan)?.name}</div></div>
        <div className="kpi"><div className="l">{x.inTrial ? "Trial ends" : "Paid until"}</div><div className="v" style={{ fontSize: 20 }}>{x.until ? dual(x.until) : "—"}</div><div className={`d ${x.daysLeft !== null && x.daysLeft < 8 ? "down" : ""}`}>{x.daysLeft === null ? "" : x.locked ? `expired ${-x.daysLeft} days ago` : `${x.daysLeft} days left`}</div></div>
        <div className="kpi"><div className="l">Status</div><div style={{ marginTop: 10 }}>{x.locked ? <Chip kind="red">Read-only: renew to continue</Chip> : x.daysLeft !== null && x.daysLeft < 8 ? <Chip kind="amber">Renew soon</Chip> : <Chip kind="green">Active</Chip>}</div></div>
      </div>
      {x.locked && <div className="note warn"><strong>Your subscription has expired.</strong> Bills, menus and reports can still be read, but nothing can be changed until you renew.</div>}
      <section className="card col"><h2>Choose a plan</h2>
        <div className="fgrid">{x.plans.map((p: any) => (
          <button key={p.id} className="obtn" style={{ padding: 16, borderWidth: (plan || x.plan) === p.id ? 2 : 1, borderColor: (plan || x.plan) === p.id ? "var(--teal)" : undefined, background: (plan || x.plan) === p.id ? "var(--teal-l)" : "var(--card)" }} onClick={() => setPlan(p.id)}>
            <b style={{ fontSize: 17 }}>{p.name}</b><span className="muted small">{p.blurb}</span><span style={{ fontFamily: "var(--head)", fontWeight: 700, fontSize: 20, marginTop: 6 }}>{rs(p.monthly)} / month</span></button>))}</div>
        <div className="tabs"><button className={`tab ${months === 1 ? "on" : ""}`} onClick={() => setMonths(1)}>Monthly</button><button className={`tab ${months === 12 ? "on" : ""}`} onClick={() => setMonths(12)}>Yearly · 2 months free</button></div>
        <Field label="Payment reference (Fonepay / bank transfer ID)"><input value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        <div className="row sp"><span>Total to pay: <b>{rs(price)}</b> <span className="muted small">(prices are placeholders until confirmed)</span></span><button className="btn primary lg" disabled={renew.isPending} onClick={() => renew.mutate(undefined)}>Renew now</button></div>
        <p className="hint">Payment is confirmed by hand for now. Online payment will be added later.</p>
      </section>
    </Page>
  );
}
