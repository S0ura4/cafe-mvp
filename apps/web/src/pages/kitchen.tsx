import { useEffect, useState } from "react";
import { post, useAct, useGet } from "../lib";
import { Shell } from "../shell";
import { useSession } from "../session";
import { Icon, Loading, Modal } from "../ui";

interface Ticket { id: string; status: "new" | "cooking" | "ready"; table: string; meta: string; age_min: number; late: boolean; color: string | null; lines: string[]; note: string | null }
const COLS: { key: Ticket["status"]; name: string; action: string }[] = [
  { key: "new", name: "New", action: "Start cooking" }, { key: "cooking", name: "Cooking", action: "Mark ready" }, { key: "ready", name: "Ready", action: "Served" },
];

export default function Kitchen() {
  const { outlet, live } = useSession();
  const [station, setStation] = useState<"kitchen" | "bar">("kitchen");
  const [tab, setTab] = useState<Ticket["status"]>("new"); // phones show one column at a time
  const k = useGet<{ tickets: Ticket[]; open: number }>(`/kitchen?station=${station}`, { refetch: 10_000, keepPrevious: true });
  const switching = k.isPlaceholderData; // old station's tickets stay visible but dimmed until the new ones arrive
  const [stock, setStock] = useState(false);
  const adv = useAct((id: string) => post(`/kitchen/tickets/${id}/advance`));
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  if (!k.data) return <Shell title="Kitchen"><div className="kds"><Loading /></div></Shell>;
  return (
    <Shell title="Kitchen">
    <div className="kds">
      <header>
        <div className="grow">
          <h1 className="stn">{station === "kitchen" ? "Kitchen" : "Bar"}</h1>
          <div className="m">{live ? "Live" : "Reconnecting…"} · {now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} · {k.data.open} open · {outlet.name}</div>
        </div>
        <button className="btn sm" onClick={() => setStock(true)}>Sold out</button>
        <div className="tabs" role="tablist" aria-label="Station">{(["kitchen", "bar"] as const).map((s) => <button key={s} role="tab" aria-selected={station === s} className={`tab ${station === s ? "on" : ""}`} onClick={() => setStation(s)}>{s === "kitchen" ? "Kitchen" : "Bar"}</button>)}</div>
      </header>
      <div className="coltabs" role="tablist" aria-label="Ticket state">
        {COLS.map((c) => {
          const list = k.data!.tickets.filter((t) => t.status === c.key);
          return <button key={c.key} role="tab" aria-selected={tab === c.key} className={`${tab === c.key ? "on" : ""} ${list.some((t) => t.late) ? "late" : ""}`} onClick={() => setTab(c.key)}>{c.name}<b>{list.length}</b></button>;
        })}
      </div>
      <div className={`cols ${switching ? "switching" : ""}`} aria-busy={switching}>
        {COLS.map((c) => {
          const list = k.data!.tickets.filter((t) => t.status === c.key);
          return (
            <section key={c.key} className={`col2 ${tab === c.key ? "show" : ""}`} aria-label={c.name}>
              <h2>{c.name} · {list.length}</h2>
              {list.map((t) => (
                <article key={t.id} className={`ticket ${t.late ? "late" : ""}`}>
                  {t.color && <div className="areabar" style={{ background: t.color }} />}
                  <div className="row sp" style={{ alignItems: "baseline" }}><span className="t">{t.table}</span><span className="age">{Icon.clock}{t.late ? "Late · " : ""}{t.age_min} min</span></div>
                  <div className="m">{t.meta}</div>
                  {t.lines.map((l, i) => <div key={i} className="ln">{l}</div>)}
                  {t.note && <div className="nt">Note: {t.note}</div>}
                  <button className={c.key === "ready" ? "ready" : ""} disabled={adv.isPending || switching} onClick={() => adv.mutate(t.id)}>{c.action}</button>
                </article>
              ))}
              {!list.length && <div className="m" style={{ padding: 8 }}>No tickets</div>}
            </section>
          );
        })}
      </div>
      {stock && <SoldOut onClose={() => setStock(false)} />}
    </div>
    </Shell>
  );
}

function SoldOut({ onClose }: { onClose: () => void }) {
  const menu = useGet<{ items: { id: string; name: string; available: boolean }[] }>("/menu");
  const [q, setQ] = useState("");
  const set = useAct((i: { id: string; available: boolean }) => post(`/menu/items/${i.id}/availability`, { available: i.available }));
  const items = (menu.data?.items ?? []).filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => Number(a.available) - Number(b.available) || a.name.localeCompare(b.name));
  return (
    <Modal title="Sold out" onClose={onClose}>
      <p className="hint">A sold-out dish cannot be ordered by waiters or guests until you put it back.</p>
      <input type="search" aria-label="Find a dish" placeholder="Find a dish" value={q} onChange={(e) => setQ(e.target.value)} />
      {!menu.data ? <Loading /> : items.map((i) => (
        <div key={i.id} className="row sp soldrow">
          <span className={i.available ? "" : "muted"}>{i.name}</span>
          <button className={`btn sm ${i.available ? "" : "primary"}`} disabled={set.isPending} onClick={() => set.mutate({ id: i.id, available: !i.available })}>{i.available ? "Mark sold out" : "Put back"}</button>
        </div>
      ))}
    </Modal>
  );
}
