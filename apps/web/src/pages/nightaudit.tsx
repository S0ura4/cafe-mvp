import { useState } from "react";
import { dual, num, parseRs, post, rs, useAct, useGet } from "../lib";
import { Chip, Confirm, Field, Loading } from "../ui";
import { Page } from "../shell";

export default function NightAudit() {
  const a = useGet<any>("/night-audit");
  const [opening, setOpening] = useState("0");
  const [counted, setCounted] = useState("");
  const [ask, setAsk] = useState(false);
  const [done, setDone] = useState<any>(null);
  const run = useAct(() => post("/night-audit", { countedCash: parseRs(counted || "0"), openingCash: parseRs(opening || "0") }), { onDone: (r) => { setDone(r); setAsk(false); setCounted(""); } });
  if (!a.data) return <Loading />;
  const x = a.data;
  const blocked = x.dueOut.length > 0 || x.openOrders > 0;
  const expected = parseRs(opening || "0") + x.cashSales - x.cashExpenses;
  return (
    <Page>
      <h1 style={{ fontSize: 24 }}>Night audit</h1>
      <p className="hint" style={{ marginTop: -8 }}>Posts tonight's room charges, marks no-shows, counts the cash, locks {dual(x.businessDate)} and starts the next business day.</p>
      {done && <div className="note good"><strong>Night audit complete.</strong> {done.posted} room night{done.posted === 1 ? "" : "s"} posted ({rs(done.amount)}), {done.noShows} no-show{done.noShows === 1 ? "" : "s"}. New business date: {dual(done.nextDate)}. Cash difference: {rs(done.difference)}.</div>}
      <div className="kpis">
        <div className="kpi"><div className="l">Business day</div><div className="v" style={{ fontSize: 20 }}>{dual(x.businessDate)}</div></div>
        <div className="kpi"><div className="l">Room nights to post</div><div className="v">{x.roomsToPost}</div></div>
        <div className="kpi"><div className="l">Arrivals who never came</div><div className="v">{x.noShows.length}</div><div className="d">become no-shows</div></div>
        <div className="kpi"><div className="l">Cash sales today</div><div className="v">{rs(x.cashSales)}</div></div>
      </div>
      {x.dueOut.length > 0 && <div className="note warn"><strong>Guests due to leave have not checked out:</strong> {x.dueOut.map((g: any) => `Room ${g.room} (${g.guest})`).join(", ")}. Check them out or extend their stay first.</div>}
      {x.openOrders > 0 && <div className="note warn"><strong>{x.openOrders} restaurant order{x.openOrders > 1 ? "s are" : " is"} still open.</strong> Bill them, charge them to a room or cancel them.</div>}
      <div className="row" style={{ alignItems: "flex-start", gap: 20 }}>
        <section className="card" style={{ flex: "1 1 340px" }}><h2>Rooms that will be charged tonight</h2>
          {x.toPost.length ? <div className="tablewrap"><table><thead><tr><th>Room</th><th>Guest</th><th>Leaving</th></tr></thead><tbody>{x.toPost.map((g: any) => <tr key={g.id}><td>{g.room}</td><td>{g.guest}</td><td>{g.check_out}</td></tr>)}</tbody></table></div> : <div className="empty">No in-house guests.</div>}
          {x.noShows.length > 0 && <><h2 style={{ marginTop: 12 }}>Will be marked no-show</h2>{x.noShows.map((g: any) => <div key={g.id} className="row sp small"><span>{g.code} · {g.guest} · room {g.room}</span>{g.deposit_paid > 0 && <Chip kind="amber">Deposit {rs(g.deposit_paid)} kept</Chip>}</div>)}</>}
        </section>
        <section className="card col" style={{ flex: "1 1 340px" }}><h2>Count the cash and close</h2>
          <Field label="Opening cash in drawer (Rs.)"><input inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} /></Field>
          {x.cashExpenses > 0 && <div className="row sp"><span className="muted">Cash expenses taken off</span><b>− {rs(x.cashExpenses)}</b></div>}
          <div className="row sp"><span className="muted">Expected cash</span><b>{rs(expected)}</b></div>
          <Field label="Cash counted (Rs.)"><input inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} placeholder="0.00" /></Field>
          {counted !== "" && <div className={`note ${parseRs(counted) === expected ? "good" : "warn"}`}><strong>{parseRs(counted) === expected ? "Cash matches" : `Difference ${num(parseRs(counted) - expected)}`}</strong></div>}
          <button className="btn primary lg" disabled={blocked || counted === "" || run.isPending} onClick={() => setAsk(true)}>Run night audit</button>
          <p className="hint">This cannot be undone. Bills for the day are locked.</p>
        </section>
      </div>
      {x.last && <p className="hint">Last audit: {dual(String(x.last.business_date).slice(0, 10))} · {x.last.rooms_posted} rooms posted.</p>}
      {ask && <Confirm title="Run the night audit?" text={`This posts ${x.roomsToPost} room night${x.roomsToPost === 1 ? "" : "s"}, marks ${x.noShows.length} no-show${x.noShows.length === 1 ? "" : "s"}, and closes ${dual(x.businessDate)}.`} yes="Run night audit" onYes={() => run.mutate(undefined)} onNo={() => setAsk(false)} />}
    </Page>
  );
}
