import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { post, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { Loading } from "../ui";

interface Ticket { id: string; status: "new" | "cooking" | "ready"; table: string; meta: string; age_min: number; late: boolean; lines: string[]; note: string | null }

export default function Kitchen() {
  const { outlet, me, logout } = useSession();
  const [station, setStation] = useState<"kitchen" | "bar">("kitchen");
  const k = useGet<{ tickets: Ticket[]; open: number }>(`/kitchen?station=${station}`, { refetch: 20_000 });
  const adv = useAct((id: string) => post(`/kitchen/tickets/${id}/advance`));
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  if (!k.data) return <Loading />;
  const cols: { key: Ticket["status"]; name: string; action: string }[] = [
    { key: "new", name: "New", action: "Start cooking" }, { key: "cooking", name: "Cooking", action: "Mark ready" }, { key: "ready", name: "Ready", action: "Served" },
  ];
  return (
    <div className="kds">
      <header className="row" style={{ gap: 16 }}>
        <h1>{station === "kitchen" ? "Kitchen · Main station" : "Bar station"}</h1>
        <div className="tabs" role="tablist"><button className={`tab ${station === "kitchen" ? "on" : ""}`} onClick={() => setStation("kitchen")}>Kitchen</button><button className={`tab ${station === "bar" ? "on" : ""}`} onClick={() => setStation("bar")}>Bar</button></div>
        <span className="m">{station === "kitchen" ? "Bar tickets go to the bar screen" : "Kitchen tickets go to the kitchen screen"}</span>
        <span className="m" style={{ marginLeft: "auto" }}>{now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} · {k.data.open} open ticket{k.data.open === 1 ? "" : "s"}</span>
        {me.user.role === "kitchen" ? <button className="btn sm" onClick={logout}>Log out</button> : <Link to="/">← Back</Link>}
      </header>
      <div className="m" style={{ marginTop: -8 }}>{outlet.name}</div>
      <div className="cols">
        {cols.map((c) => {
          const list = k.data!.tickets.filter((t) => t.status === c.key);
          return (
            <section key={c.key} className="col2" aria-label={c.name}>
              <h2>{c.name} · {list.length}</h2>
              {list.map((t) => (
                <article key={t.id} className={`ticket ${t.late ? "late" : ""}`}>
                  <div className="row sp" style={{ alignItems: "baseline" }}><span className="t">{t.table}</span><span className="age">{t.age_min} min</span></div>
                  <div className="m">{t.meta}</div>
                  {t.lines.map((l, i) => <div key={i} className="ln">{l}</div>)}
                  {t.note && <div className="nt">Note: {t.note}</div>}
                  <button className={c.key === "ready" ? "ready" : ""} disabled={adv.isPending} onClick={() => adv.mutate(t.id)}>{c.action}</button>
                </article>
              ))}
              {!list.length && <div className="m" style={{ padding: 8 }}>No tickets</div>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
