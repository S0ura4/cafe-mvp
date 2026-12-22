import { useState } from "react";
import { post, rs, useAct, useGet } from "./lib";
import { Empty, Field, Modal } from "./ui";

/** Move some (or some of the quantity) of an order onto its own bill, here or at a free table. */
export function SplitModal({ o, onClose, onDone }: { o: any; onClose: () => void; onDone: (newId: string) => void }) {
  const floor = useGet<{ tables: any[] }>("/floor");
  const [pick, setPick] = useState<Record<string, number>>({});
  const [tableId, setTableId] = useState("");
  const total = o.lines.reduce((s: number, l: any) => s + l.qty, 0);
  const items = o.lines.map((l: any) => ({ lineId: l.id, qty: Math.min(pick[l.id] ?? 0, l.qty) })).filter((i: any) => i.qty > 0);
  const n = items.reduce((s: number, i: any) => s + i.qty, 0);
  const amount = o.lines.reduce((s: number, l: any) => s + Math.min(pick[l.id] ?? 0, l.qty) * l.unit_price, 0);
  const act = useAct(() => post<{ id: string }>(`/orders/${o.id}/split`, { items, tableId: tableId || undefined }), { ok: "Split onto a new bill", onDone: (r) => { onClose(); onDone(r.id); } });
  return (
    <Modal title="Split order" onClose={onClose}>
      <p className="hint">Choose how many of each item go on the new bill.</p>
      {o.lines.map((l: any) => {
        const v = Math.min(pick[l.id] ?? 0, l.qty);
        return (
          <div key={l.id} className="row sp splitline">
            <div className="grow"><b>{l.name}</b><div className="muted small">{l.qty} ordered · {rs(l.unit_price)} each</div></div>
            <div className="qty"><button aria-label={`Keep one more ${l.name}`} disabled={!v} onClick={() => setPick({ ...pick, [l.id]: v - 1 })}>−</button><b>{v}</b><button aria-label={`Move one more ${l.name}`} disabled={v >= l.qty} onClick={() => setPick({ ...pick, [l.id]: v + 1 })}>+</button></div>
          </div>
        );
      })}
      <Field label="New bill goes to"><select value={tableId} onChange={(e) => setTableId(e.target.value)}>
        <option value="">Same table, separate bill</option>
        {(floor.data?.tables ?? []).filter((t) => t.status === "free").map((t) => <option key={t.id} value={t.id}>Table {t.name}</option>)}
      </select></Field>
      {n >= total && n > 0 && <p className="hint">Leave at least one item on this bill. To move everything, use “Move or merge”.</p>}
      <button className="btn primary lg" disabled={!n || n >= total || act.isPending} onClick={() => act.mutate(undefined)}>{n ? `Move ${n} item${n > 1 ? "s" : ""} · ${rs(amount)}` : "Pick items to move"}</button>
    </Modal>
  );
}

/** Move to a free table, or pull any number of other open bills into this one. */
export function MoveMergeModal({ o, onClose, onDone }: { o: any; onClose: () => void; onDone: () => void }) {
  const floor = useGet<{ tables: any[] }>("/floor");
  const open = useGet<any[]>("/orders/open");
  const [sel, setSel] = useState<string[]>([]);
  const others = (open.data ?? []).filter((b) => b.id !== o.id);
  const picked = sel.filter((id) => others.some((b) => b.id === id));
  const move = useAct((tableId: string) => post(`/orders/${o.id}/move`, { tableId }), { ok: "Order moved", onDone: () => { onClose(); onDone(); } });
  const merge = useAct(() => post(`/orders/${o.id}/absorb`, { orderIds: picked }), { ok: "Merged into one bill", onDone: () => { onClose(); onDone(); } });
  const free = (floor.data?.tables ?? []).filter((t) => t.status === "free");
  return (
    <Modal title="Move or merge" onClose={onClose}>
      <h3 style={{ fontSize: 15 }}>Bring other bills into {o.table_name ? `table ${o.table_name}` : "this one"}</h3>
      {!others.length && <Empty>No other open bills.</Empty>}
      {others.map((b) => <label key={b.id} className="check pickrow"><input type="checkbox" checked={sel.includes(b.id)} onChange={(e) => setSel(e.target.checked ? [...sel, b.id] : sel.filter((x) => x !== b.id))} /><span className="grow"><b>{b.label}</b>{b.area ? <span className="muted small"> · {b.area}</span> : null}</span><span>{rs(b.total)}</span></label>)}
      {others.length > 0 && <button className="btn primary" disabled={!picked.length || merge.isPending} onClick={() => merge.mutate(undefined)}>Merge {picked.length || ""} into this bill</button>}
      <p className="hint">The other tables become free. Food already being made stays on its ticket.</p>
      <h3 style={{ fontSize: 15 }}>Or move this order to a free table</h3>
      <div className="row">{free.map((t) => <button key={t.id} className="btn" onClick={() => move.mutate(t.id)}>{t.name}</button>)}{!free.length && <span className="muted small">No free tables.</span>}</div>
    </Modal>
  );
}
