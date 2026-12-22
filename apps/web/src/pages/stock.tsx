import { useState } from "react";
import { post, rs, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { Chip, Field, Loading, Modal } from "../ui";
import { Page } from "../shell";

export default function Stock() {
  const { can } = useSession();
  const s = useGet<any[]>("/stock");
  const [adj, setAdj] = useState<any>(null);
  const [adding, setAdding] = useState(false);
  if (!s.data) return <Loading />;
  const low = s.data.filter((x) => x.low);
  return (
    <Page>
      <div className="row sp"><h1 style={{ fontSize: 24 }}>Stock</h1>{can("stock.edit") && <button className="btn primary" onClick={() => setAdding(true)}>+ Add stock item</button>}</div>
      {low.length > 0 && <div className="note warn"><strong>Low stock:</strong> {low.map((x) => `${x.name} (${x.qty} left)`).join(", ")}</div>}
      <div className="card">
        <div className="tablewrap"><table className="stack">
          <thead><tr><th>Item</th><th className="num">In stock</th><th className="num">Alert at</th><th className="num">Cost each</th><th>Status</th><th /></tr></thead>
          <tbody>{s.data.map((x) => (
            <tr key={x.id}><td><b>{x.name}</b></td><td data-label="In stock" className="num">{x.qty} {x.unit}</td><td data-label="Alert at" className="num">{x.low_threshold}</td><td data-label="Cost each" className="num">{rs(x.cost)}</td>
              <td data-label="Status">{x.qty === 0 ? <Chip kind="red">Out of stock</Chip> : x.low ? <Chip kind="amber">Low</Chip> : <Chip kind="green">OK</Chip>}</td>
              <td className="right">{can("stock.edit") && <button className="btn sm" onClick={() => setAdj(x)}>Adjust</button>}</td></tr>))}</tbody>
        </table></div>
      </div>
      <p className="hint">Stock goes down when an item is sent to the kitchen and comes back if the item is cancelled. Link a menu item to a stock item in Menu → Edit.</p>
      {adj && <Adjust item={adj} onClose={() => setAdj(null)} />}
      {adding && <AddStock onClose={() => setAdding(false)} />}
    </Page>
  );
}

function Adjust({ item, onClose }: { item: any; onClose: () => void }) {
  const [qty, setQty] = useState("");
  const [sign, setSign] = useState<1 | -1>(1);
  const [reason, setReason] = useState("purchase");
  const act = useAct(() => post(`/stock/${item.id}/adjust`, { delta: sign * Math.abs(parseInt(qty || "0", 10)), reason }), { ok: "Stock updated", onDone: onClose });
  return (
    <Modal title={`Adjust ${item.name}`} onClose={onClose}>
      <p className="hint">Now {item.qty} {item.unit} in stock.</p>
      <div className="tabs"><button className={`tab ${sign === 1 ? "on" : ""}`} onClick={() => { setSign(1); setReason("purchase"); }}>Add</button><button className={`tab ${sign === -1 ? "on" : ""}`} onClick={() => { setSign(-1); setReason("wastage"); }}>Remove</button></div>
      <Field label="Quantity"><input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))} autoFocus /></Field>
      <Field label="Reason"><select value={reason} onChange={(e) => setReason(e.target.value)}>{["purchase", "return", "wastage", "count correction"].map((r) => <option key={r}>{r}</option>)}</select></Field>
      <button className="btn primary lg" disabled={!qty || qty === "0" || act.isPending} onClick={() => act.mutate(undefined)}>Save</button>
    </Modal>
  );
}

function AddStock({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ name: "", qty: "0", low: "10" });
  const act = useAct(() => post("/stock", { name: f.name, qty: parseInt(f.qty || "0", 10), lowThreshold: parseInt(f.low || "0", 10) }), { ok: "Stock item added", onDone: onClose });
  return (
    <Modal title="Add stock item" onClose={onClose}>
      <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
      <div className="fgrid"><Field label="Opening quantity"><input inputMode="numeric" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field><Field label="Alert when at or below"><input inputMode="numeric" value={f.low} onChange={(e) => setF({ ...f, low: e.target.value })} /></Field></div>
      <button className="btn primary lg" disabled={!f.name || act.isPending} onClick={() => act.mutate(undefined)}>Add</button>
    </Modal>
  );
}
