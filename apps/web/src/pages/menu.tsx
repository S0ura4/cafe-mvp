import { useState } from "react";
import { Link } from "react-router-dom";
import { parseRs, post, rs, useAct, useGet } from "../lib";
import { Chip, Empty, Field, Loading, Modal, useToast, photoUrl } from "../ui";
import { Page } from "../shell";

interface Opt { kind: "variant" | "addon"; name: string; price_delta: number }
interface Item { id: string; category_id: string; name: string; note: string | null; price: number; price_includes_tax: boolean; station: string; available: boolean; vatable: boolean; service_chargeable: boolean; stock_item_id: string | null; photo: string | null; options: Opt[] }

export default function Menu() {
  const m = useGet<{ categories: { id: string; name: string }[]; items: Item[] }>("/menu");
  const [cat, setCat] = useState<string | null>(null);
  const [edit, setEdit] = useState<Partial<Item> | null>(null);
  const [imp, setImp] = useState(false);
  const [newCat, setNewCat] = useState("");
  const toggle = useAct((v: { id: string; available: boolean }) => post(`/menu/items/${v.id}/availability`, { available: v.available }));
  const addCat = useAct(() => post("/menu/categories", { name: newCat }), { ok: "Category added", onDone: () => setNewCat("") });
  const delCat = useAct((id: string) => post(`/menu/categories/${id}`, {}, "DELETE"), { ok: "Category removed" });
  const move = useAct((v: { id: string; station: string }) => post(`/menu/items/${v.id}/station`, { station: v.station }), { ok: "Saved" });
  const photo = useAct(async (b: { id: string; file: File | null }) => post(`/menu/items/${b.id}/photo`, { image: b.file ? await squareJpeg(b.file) : null }, "PUT"), { ok: "Photo updated" });
  const delItem = useAct((id: string) => post(`/menu/items/${id}`, {}, "DELETE"), { ok: "Item removed from the menu" });
  if (!m.data) return <Loading />;
  const cur = cat ?? m.data.categories[0]?.id;
  const items = m.data.items.filter((i) => i.category_id === cur);
  return (
    <Page>
      <div className="row sp"><h1 style={{ fontSize: 24 }}>Menu</h1><div className="row"><Link className="btn linkish" to="/qr-menu">Guest QR codes</Link><button className="btn" onClick={() => setImp(true)}>Import from Excel / CSV</button><button className="btn primary" onClick={() => setEdit({ category_id: cur, station: "kitchen", vatable: true, service_chargeable: true, options: [] })}>+ Add item</button></div></div>
      <div className="row"><div className="tabs">{m.data.categories.map((c) => <button key={c.id} className={`tab ${c.id === cur ? "on" : ""}`} onClick={() => setCat(c.id)}>{c.name} ({m.data!.items.filter((i) => i.category_id === c.id).length})</button>)}</div>
        <input style={{ maxWidth: 180 }} placeholder="New category" value={newCat} onChange={(e) => setNewCat(e.target.value)} aria-label="New category" /><button className="btn sm" disabled={!newCat} onClick={() => addCat.mutate(undefined)}>Add</button>
        {cur && !items.length && <button className="btn sm danger" onClick={() => delCat.mutate(cur)}>Remove empty category</button>}
      </div>
      <div className="card">
        {!items.length ? <Empty>No items in this category.</Empty> : (
          <div className="tablewrap"><table className="stack">
            <thead><tr><th>Item</th><th>Goes to</th><th className="num">Price</th><th>Options</th><th>Available</th><th /></tr></thead>
            <tbody>{items.map((i) => (
              <tr key={i.id}>
                <td><div className="dish">
                  <label className="thumb add" aria-label={`${i.photo ? "Change" : "Add"} photo of ${i.name}`}>
                    {i.photo ? <img src={photoUrl(i.photo)} alt="" loading="lazy" /> : <span>+ Photo</span>}
                    <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) photo.mutate({ id: i.id, file: f }); }} />
                  </label>
                  <div><b>{i.name}</b><div className="muted small">{i.note}</div>{i.photo && <button className="linkbtn" onClick={() => photo.mutate({ id: i.id, file: null })}>Remove photo</button>}</div>
                </div></td>
                <td data-label="Goes to"><select className="goesto" aria-label={`${i.name} goes to`} value={i.station} onChange={(e) => move.mutate({ id: i.id, station: e.target.value })}><option value="kitchen">Kitchen</option><option value="bar">Bar</option><option value="direct">No prep</option></select></td>
                <td className="num" data-label="Price">{rs(i.price)}{i.price_includes_tax && <div className="tiny muted">tax incl.</div>}</td>
                <td className="small" data-label="Options">{i.options.length ? i.options.map((o) => o.name).join(", ") : "—"}</td>
                <td><label className="check"><input type="checkbox" aria-label={`${i.name} available`} checked={i.available} onChange={(e) => toggle.mutate({ id: i.id, available: e.target.checked })} />{i.available ? "On sale" : <Chip kind="gray">Unavailable</Chip>}</label></td>
                <td className="right nowrap"><button className="btn sm" onClick={() => setEdit(i)}>Edit</button> <button className="btn sm danger" onClick={() => delItem.mutate(i.id)}>Remove</button></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
      {edit && <ItemModal item={edit} cats={m.data.categories} onClose={() => setEdit(null)} />}
      {imp && <ImportModal onClose={() => setImp(false)} />}
    </Page>
  );
}

function ItemModal({ item, cats, onClose }: { item: Partial<Item>; cats: { id: string; name: string }[]; onClose: () => void }) {
  const stock = useGet<any[]>("/stock");
  const [f, setF] = useState({ categoryId: item.category_id ?? cats[0]?.id ?? "", name: item.name ?? "", note: item.note ?? "", price: item.price !== undefined ? String(item.price / 100) : "", incl: !!item.price_includes_tax,
    station: item.station ?? "kitchen", vatable: item.vatable !== false, sc: item.service_chargeable !== false, stockItemId: item.stock_item_id ?? "" });
  const [opts, setOpts] = useState<Opt[]>(item.options ?? []);
  const save = useAct(() => {
    const body = { categoryId: f.categoryId, name: f.name, note: f.note || null, price: parseRs(f.price), priceIncludesTax: f.incl, station: f.station, vatable: f.vatable, serviceChargeable: f.sc, stockItemId: f.stockItemId || null,
      options: opts.filter((o) => o.name.trim()).map((o) => ({ kind: o.kind, name: o.name, priceDelta: o.price_delta })) };
    return item.id ? post(`/menu/items/${item.id}`, body, "PUT") : post("/menu/items", body);
  }, { ok: "Saved", onDone: onClose });
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Modal title={item.id ? `Edit ${item.name}` : "Add menu item"} onClose={onClose} wide>
      <div className="fgrid">
        <Field label="Name"><input value={f.name} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
        <Field label="Category"><select value={f.categoryId} onChange={(e) => set("categoryId", e.target.value)}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Price (Rs.)"><input inputMode="decimal" value={f.price} onChange={(e) => set("price", e.target.value)} /></Field>
        <Field label="Goes to"><select value={f.station} onChange={(e) => set("station", e.target.value)}><option value="kitchen">Kitchen</option><option value="bar">Bar</option><option value="direct">No prep (straight to bill)</option></select></Field>
      </div>
      <Field label="Description (shown to the waiter)"><input value={f.note} onChange={(e) => set("note", e.target.value)} /></Field>
      <div className="row"><label className="check"><input type="checkbox" checked={f.incl} onChange={(e) => set("incl", e.target.checked)} />Price already includes tax (MRP items)</label>
        <label className="check"><input type="checkbox" checked={f.vatable} onChange={(e) => set("vatable", e.target.checked)} />VAT applies</label>
        <label className="check"><input type="checkbox" checked={f.sc} onChange={(e) => set("sc", e.target.checked)} />Service charge applies</label></div>
      <Field label="Track stock (for items sold as-is, like drinks)"><select value={f.stockItemId} onChange={(e) => set("stockItemId", e.target.value)}><option value="">Not tracked</option>{(stock.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.qty} in stock)</option>)}</select></Field>
      <h3 style={{ fontSize: 15 }}>Sizes and add-ons</h3>
      {opts.map((o, i) => (
        <div key={i} className="row" style={{ flexWrap: "nowrap" }}>
          <select style={{ flex: 1 }} value={o.kind} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, kind: e.target.value as Opt["kind"] } : x)))}><option value="variant">Size</option><option value="addon">Add-on</option></select>
          <input style={{ flex: 2 }} placeholder="Name, e.g. Half (5 pcs)" value={o.name} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <input style={{ flex: 1 }} inputMode="decimal" aria-label="Price change in rupees" placeholder="± Rs." defaultValue={o.price_delta / 100} onBlur={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, price_delta: parseRs(e.target.value || "0") } : x)))} />
          <button className="btn sm" aria-label="Remove option" onClick={() => setOpts(opts.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <button className="btn sm" onClick={() => setOpts([...opts, { kind: "variant", name: "", price_delta: 0 }])}>+ Add size or add-on</button>
      <button className="btn primary lg" disabled={!f.name || !f.price || save.isPending} onClick={() => save.mutate(undefined)}>Save item</button>
    </Modal>
  );
}

const TEMPLATE = "category,name,price,station,note\nMomo,Buff steam momo,220,kitchen,10 pcs\nDrinks,Milk tea,60,bar,Glass\n";
function ImportModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [csv, setCsv] = useState("");
  const [res, setRes] = useState<{ imported: number; errors: string[] } | null>(null);
  const act = useAct(() => post<{ imported: number; errors: string[] }>("/menu/import", { csv }), { onDone: (r) => { setRes(r); toast(`${r.imported} items imported`, "ok"); } });
  const file = async (f?: File) => { if (f) setCsv(await f.text()); };
  return (
    <Modal title="Import menu" onClose={onClose} wide>
      <p className="hint">Save your Excel sheet as CSV with columns: <b>category, name, price (rupees), station (kitchen, bar or direct), note</b>. Categories are created if missing.</p>
      <div className="row"><input type="file" accept=".csv,text/csv" onChange={(e) => file(e.target.files?.[0])} aria-label="CSV file" />
        <a className="btn sm" style={{ textDecoration: "none", display: "inline-grid", placeItems: "center" }} download="menu-template.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}>Download template</a></div>
      <Field label="Or paste rows here"><textarea value={csv} onChange={(e) => setCsv(e.target.value)} style={{ minHeight: 140, fontFamily: "monospace" }} /></Field>
      {res && <div className={`note ${res.errors.length ? "warn" : "good"}`}><strong>{res.imported} imported.</strong>{res.errors.map((e) => <div key={e} className="small">{e}</div>)}</div>}
      <button className="btn primary" disabled={!csv.trim() || act.isPending} onClick={() => act.mutate(undefined)}>Import</button>
    </Modal>
  );
}

/** A phone photo is several megabytes: keep the middle square at 640 px, which is plenty for a menu. */
async function squareJpeg(file: File) {
  const img = await createImageBitmap(file).catch(() => { throw new Error("Could not open that picture. Try a JPG or PNG."); });
  const side = Math.min(img.width, img.height), size = Math.min(640, side);
  const c = document.createElement("canvas");
  c.width = c.height = size;
  c.getContext("2d")!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
  const out = c.toDataURL("image/jpeg", 0.82);
  return out.length < 260_000 ? out : c.toDataURL("image/jpeg", 0.6);
}
