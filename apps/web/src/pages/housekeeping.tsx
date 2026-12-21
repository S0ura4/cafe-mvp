import { useState } from "react";
import { post, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { Chip, Loading } from "../ui";
import { Shell } from "../shell";

const LABEL: Record<string, string> = { dirty: "Dirty", clean: "Clean", inspected: "Inspected", out_of_order: "Out of order" };
const KIND: Record<string, "amber" | "green" | "" | "red"> = { dirty: "amber", clean: "green", inspected: "", out_of_order: "red" };

export default function Housekeeping() {
  const { me, can, logout, outlet } = useSession();
  const list = useGet<any[]>("/housekeeping", { refetch: 30_000 });
  const [filter, setFilter] = useState<"todo" | "all">("todo");
  const set = useAct((v: { id: string; status: string }) => post(`/rooms/${v.id}/hk`, { status: v.status }), { ok: "Room updated" });
  const hkOnly = me.user.role === "housekeeping";
  if (!list.data) return <Loading />;
  const rooms = filter === "todo" ? list.data.filter((r) => r.hk_status === "dirty" || (!hkOnly && r.hk_status === "clean")) : list.data;
  const dirty = list.data.filter((r) => r.hk_status === "dirty").length;
  const body = (
    <div className={hkOnly ? "phone" : "page"} style={hkOnly ? undefined : { maxWidth: 560 }}>
      {hkOnly ? <header><div className="grow"><div style={{ fontFamily: "var(--head)", fontWeight: 700, fontSize: 20 }}>Housekeeping</div><div className="muted small">{me.user.name} · {outlet.name}</div></div><button className="btn sm" onClick={logout}>Log out</button></header> : <h1 style={{ fontSize: 24 }}>Housekeeping</h1>}
      <div className="row" style={{ padding: hkOnly ? "12px 16px 0" : 0 }}><div className="tabs"><button className={`tab ${filter === "todo" ? "on" : ""}`} onClick={() => setFilter("todo")}>{hkOnly ? `To clean (${dirty})` : "Needs attention"}</button><button className={`tab ${filter === "all" ? "on" : ""}`} onClick={() => setFilter("all")}>All rooms</button></div></div>
      <div className="col" style={{ padding: hkOnly ? 16 : 0 }}>
        {rooms.map((r) => (
          <div key={r.id} className="card tight row sp" style={{ flexWrap: "nowrap" }}>
            <div className="grow"><div style={{ fontFamily: "var(--head)", fontWeight: 700, fontSize: 20 }}>Room {r.number}</div><div className="muted small">{r.type_name} · floor {r.floor}</div>
              <div className="row" style={{ marginTop: 4 }}><Chip kind={KIND[r.hk_status]}>{LABEL[r.hk_status]}</Chip>{r.occupied && <Chip kind="gray">Guest in room</Chip>}{r.arrival_today && <Chip kind="amber">Arrival today</Chip>}</div></div>
            <div className="col" style={{ minWidth: 140 }}>
              {r.hk_status === "dirty" && <button className="btn primary" disabled={set.isPending} onClick={() => set.mutate({ id: r.id, status: "clean" })}>Mark clean</button>}
              {r.hk_status === "clean" && !hkOnly && <button className="btn outline" onClick={() => set.mutate({ id: r.id, status: "inspected" })}>Inspected</button>}
              {r.hk_status === "clean" && <button className="btn sm" onClick={() => set.mutate({ id: r.id, status: "dirty" })}>Needs cleaning</button>}
              {r.hk_status === "inspected" && <button className="btn sm" onClick={() => set.mutate({ id: r.id, status: "dirty" })}>Mark dirty</button>}
              {(me.user.role === "owner" || me.user.role === "manager") && r.hk_status !== "out_of_order" && !r.occupied && <button className="btn sm danger" onClick={() => set.mutate({ id: r.id, status: "out_of_order" })}>Out of order</button>}
              {r.hk_status === "out_of_order" && can("hotel.manage") && <button className="btn sm" onClick={() => set.mutate({ id: r.id, status: "dirty" })}>Back in service</button>}
            </div>
          </div>
        ))}
        {!rooms.length && <div className="empty">{filter === "todo" ? "All rooms are clean. Nice work!" : "No rooms."}</div>}
      </div>
    </div>
  );
  return hkOnly ? body : <Shell>{body}</Shell>;
}
