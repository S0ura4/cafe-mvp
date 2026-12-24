import { useState } from "react";
import { dLong, dual, num, parseRs, post, rs, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { Chip, Confirm, Field, Loading, Table } from "../ui";
import { Page } from "../shell";

const CATEGORIES = ["Vegetables & grocery", "Milk & bakery", "Drinks & supplies", "Gas & fuel", "Staff wage", "Rent", "Electricity & water", "Repairs", "Other"];

export default function Expenses() {
  const { me } = useSession();
  const [day, setDay] = useState(""); // empty = the open business day
  const d = useGet<any>(day ? `/expenses?date=${day}` : "/expenses", { keepPrevious: true });
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState(CATEGORIES[0]!);
  const [note, setNote] = useState("");
  const [paidFrom, setPaidFrom] = useState("cash");
  const [gone, setGone] = useState<any>(null);
  const add = useAct(() => post("/expenses", { amount: parseRs(amount), category, note: note || undefined, paidFrom, date: day || undefined }), { ok: "Expense saved", onDone: () => { setAmount(""); setNote(""); } });
  const remove = useAct((id: string) => post(`/expenses/${id}/void`), { ok: "Expense removed", onDone: () => setGone(null) });
  if (!d.data) return <Loading />;
  const x = d.data;
  const past = x.date !== x.today;
  const picked = x.days.find((r: any) => r.date === x.date) ?? { sales: 0, expenses: x.rows.reduce((a: number, r: any) => a + (r.voided ? 0 : r.amount), 0) };
  const left = picked.sales - picked.expenses;
  const boss = ["owner", "manager", "root"].includes(me.user.role);
  return (
    <Page>
      <div className="row sp">
        <h1 style={{ fontSize: 24 }}>Expenses</h1>
        <input type="date" aria-label="Day" value={x.date} max={x.today} style={{ width: "auto" }}
          onChange={(e) => { const v = e.target.value === x.today ? "" : e.target.value; setDay(v); if (v) setPaidFrom("other"); }} />
      </div>
      <div className="kpis">
        <div className="kpi"><div className="l">{past ? dLong(x.date) : "Today"}: sales</div><div className="v">{rs(picked.sales)}</div></div>
        <div className="kpi"><div className="l">Expenses</div><div className="v">{rs(picked.expenses)}</div></div>
        <div className="kpi"><div className="l">Sales minus expenses</div><div className="v">{rs(left)}</div></div>
      </div>
      <div className="row" style={{ alignItems: "flex-start", gap: 20 }}>
        <form className="card col" style={{ flex: "1 1 300px" }} onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}>
          <h2>Add an expense</h2>
          <Field label="Amount (Rs.)"><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" required /></Field>
          <Field label="What for"><select value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Note (optional)"><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>
          <Field label="Paid from">
            <select value={paidFrom} onChange={(e) => setPaidFrom(e.target.value)}>
              <option value="cash" disabled={past}>Cash drawer</option>
              <option value="other">Bank, QR or own pocket</option>
            </select>
          </Field>
          <button className="btn primary lg" disabled={!(parseRs(amount || "0") > 0) || add.isPending}>Save expense</button>
          <p className="hint">{past ? "This day is closed, so only money from outside the drawer can be added." : "Cash drawer expenses are taken off the expected cash at day close."}</p>
        </form>
        <section className="card" style={{ flex: "2 1 420px", minWidth: 0 }}>
          <h2>{dual(x.date)}</h2>
          <Table rows={x.rows} empty="No expenses entered for this day" cols={[
            { key: "category", label: "What for", render: (r: any) => <>{r.category}{r.note && <div className="muted small">{r.note}</div>}</> },
            { key: "paid_from", label: "From", render: (r: any) => (r.paid_from === "cash" ? "Drawer" : "Other") },
            { key: "by", label: "By" },
            { key: "amount", label: "Amount", num: true, render: (r: any) => (r.voided ? <s className="muted">{num(r.amount)}</s> : num(r.amount)) },
            { key: "act", label: "", render: (r: any) => r.voided ? <Chip kind="gray">Removed</Chip> : (boss || r.created_by === me.user.id) && !(r.paid_from === "cash" && past) ? <button className="btn sm" onClick={() => setGone(r)}>Remove</button> : null },
          ]} />
        </section>
      </div>
      <section className="card"><h2>Day by day (last 30 days)</h2>
        <Table rows={x.days} empty="Nothing yet" cols={[
          { key: "date", label: "Day", render: (r: any) => <button className="btn sm" onClick={() => { setDay(r.date === x.today ? "" : r.date); if (r.date !== x.today) setPaidFrom("other"); window.scrollTo(0, 0); }}>{dLong(r.date)}</button> },
          { key: "sales", label: "Sales", num: true, render: (r: any) => num(r.sales) },
          { key: "expenses", label: "Expenses", num: true, render: (r: any) => num(r.expenses) },
          { key: "left_over", label: "Left", num: true, render: (r: any) => <b>{num(r.left_over)}</b> },
        ]} />
        {x.days.length > 0 && <div className="row sp" style={{ marginTop: 10 }}><span className="muted">30 days together</span>
          <b>{rs(x.days.reduce((a: number, r: any) => a + r.sales, 0))} sales − {rs(x.days.reduce((a: number, r: any) => a + r.expenses, 0))} expenses = {rs(x.days.reduce((a: number, r: any) => a + r.left_over, 0))}</b></div>}
      </section>
      {gone && <Confirm title="Remove this expense?" text={`${gone.category}, ${rs(gone.amount)}. It stays listed as removed and no longer counts.`} yes="Remove" danger onYes={() => remove.mutate(gone.id)} onNo={() => setGone(null)} />}
    </Page>
  );
}
