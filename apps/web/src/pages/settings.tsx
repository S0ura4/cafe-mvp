import { useState } from "react";
import { parseRs, post, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { Field } from "../ui";
import { ACCENTS } from "../theme";
import { Logo, Page } from "../shell";


// Shrinks a chosen photo to at most 640px so it stays small, and keeps it sharp enough to scan.
function toDataUrl(file: File, max = 640): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/png"));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file is not a readable image")); };
    img.src = url;
  });
}

function QrUpload({ method, label, image }: { method: string; label: string; image?: string }) {
  const save = useAct((f: File) => toDataUrl(f).then((d) => post(`/settings/qr/${method}`, { image: d }, "PUT")), { ok: `${label} QR saved` });
  const del = useAct(() => post(`/settings/qr/${method}`, {}, "DELETE"), { ok: `${label} QR removed` });
  return (
    <div className="col" style={{ alignItems: "flex-start" }}>
      <strong>{label}</strong>
      {image ? <img src={image} alt={`${label} QR`} style={{ width: 160, height: 160, objectFit: "contain", border: "1px solid var(--line, #ddd)", borderRadius: 8, background: "#fff" }} /> : <p className="hint">No QR photo yet.</p>}
      <div className="row">
        <label className="btn sm" style={{ cursor: "pointer" }}>{image ? "Replace photo" : "Upload photo"}
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) save.mutate(f); }} />
        </label>
        {image && <button className="btn sm" disabled={del.isPending} onClick={() => del.mutate(undefined)}>Remove</button>}
      </div>
    </div>
  );
}

function LogoUpload() {
  const { outlet } = useSession();
  const reload = () => location.reload();
  const save = useAct((f: File) => toDataUrl(f, 320).then((d) => post("/settings/logo", { image: d }, "PUT")), { ok: "Logo saved", onDone: reload });
  const del = useAct(() => post("/settings/logo", { image: null }, "PUT"), { ok: "Logo removed", onDone: reload });
  return (
    <section className="card col"><h2>Logo of {outlet.name}</h2>
      <p className="hint">Shown in the header, on the login page and on printed A4 invoices. Each outlet has its own.</p>
      <div className="row">
        <Logo src={outlet.logo} size={64} />
        <label className="btn" style={{ cursor: "pointer", display: "inline-grid", placeItems: "center" }}>{outlet.logo ? "Replace logo" : "Upload logo"}
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) save.mutate(f); }} />
        </label>
        {outlet.logo && <button className="btn" disabled={del.isPending} onClick={() => del.mutate(undefined)}>Remove</button>}
      </div>
    </section>
  );
}

function RootPin() {
  const [pin, setPin] = useState("");
  const save = useAct(() => post("/root/pin", { pin }, "PUT"), { ok: "Root PIN changed", onDone: () => setPin("") });
  return (
    <section className="card col"><h2>Root PIN</h2>
      <p className="hint">The platform login "root" works in every business. The starting PIN is public in the setup notes, so change it.</p>
      <div className="fgrid"><Field label="New root PIN (4 to 8 digits)"><input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} autoComplete="new-password" /></Field></div>
      <div><button className="btn primary" disabled={pin.length < 4 || save.isPending} onClick={() => save.mutate(undefined)}>Change root PIN</button></div>
    </section>
  );
}

export default function Settings() {
  const qrs = useGet<Record<string, string>>("/settings/qr").data ?? {};
  const { me, outlet } = useSession();
  const [t, setT] = useState({ name: me.tenant.name, pan: me.tenant.pan ?? "", vat: me.tenant.vat_registered, address: "" });
  const [o, setO] = useState({ name: outlet.name, address: outlet.address ?? "", sc: String(outlet.service_charge_bp / 100), vat: String(outlet.vat_bp / 100), cafe: outlet.cafe_enabled, hotel: outlet.hotel_enabled, limit: String(outlet.void_limit / 100), fx: String(outlet.exchange_rate), accent: outlet.accent ?? null as string | null, late: String(outlet.late_after_min), phone: outlet.guest_phone ?? "", review: outlet.review_url ?? "" });
  const [n, setN] = useState({ name: "", code: "", cafe: true, hotel: false });
  const saveT = useAct(() => post("/settings/tenant", { name: t.name, pan: t.pan || "", vatRegistered: t.vat, address: t.address || null }, "PUT"), { ok: "Business details saved" });
  const saveO = useAct(() => post("/settings/outlet", { name: o.name, address: o.address || null, serviceChargeBp: Math.round(Number(o.sc) * 100), vatBp: Math.round(Number(o.vat) * 100), cafe: o.cafe, hotel: o.hotel, voidLimit: parseRs(o.limit || "0"), exchangeRate: Number(o.fx), accent: o.accent, lateAfterMin: Number(o.late), guestPhone: o.phone.trim(), reviewUrl: o.review.trim() }, "PUT"), { ok: "Outlet settings saved", onDone: () => setTimeout(() => location.reload(), 500) });
  const addO = useAct(() => post("/settings/outlets", n), { ok: "Outlet added. Switch to it from the top bar.", onDone: () => setTimeout(() => location.reload(), 800) });
  return (
    <Page>
      <h1 style={{ fontSize: 24 }}>Settings</h1>
      <section className="card col"><h2>Business</h2>
        <div className="fgrid"><Field label="Business name"><input value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></Field><Field label="PAN / VAT number"><input inputMode="numeric" maxLength={9} value={t.pan} onChange={(e) => setT({ ...t, pan: e.target.value.replace(/\D/g, "") })} /></Field>
          <Field label="Tax status"><select value={String(t.vat)} onChange={(e) => setT({ ...t, vat: e.target.value === "true" })}><option value="true">VAT registered</option><option value="false">Not VAT registered (PAN-only bills)</option></select></Field></div>
        <p className="hint">Business code for staff login: <b>{me.tenant.code}</b></p>
        <div><button className="btn primary" disabled={saveT.isPending || t.name.length < 2} onClick={() => saveT.mutate(undefined)}>Save business details</button></div>
      </section>
      <section className="card col"><h2>This outlet: {outlet.name}</h2>
        <div className="fgrid"><Field label="Outlet name"><input value={o.name} onChange={(e) => setO({ ...o, name: e.target.value })} /></Field><Field label="Address"><input value={o.address} onChange={(e) => setO({ ...o, address: e.target.value })} /></Field></div>
        <div className="fgrid">
          <Field label="Service charge (%)"><input inputMode="decimal" value={o.sc} onChange={(e) => setO({ ...o, sc: e.target.value })} /></Field>
          <Field label="VAT (%)"><input inputMode="decimal" value={o.vat} onChange={(e) => setO({ ...o, vat: e.target.value })} /></Field>
          <Field label="Manager PIN needed to cancel items above (Rs.)"><input inputMode="decimal" value={o.limit} onChange={(e) => setO({ ...o, limit: e.target.value })} /></Field>
          <Field label="Exchange rate (NPR per USD)"><input inputMode="decimal" value={o.fx} onChange={(e) => setO({ ...o, fx: e.target.value })} /></Field>
        </div>
        <div className="fgrid"><Field label="Google review link (guests see it after asking for the bill)"><input type="url" placeholder="https://g.page/r/…/review" value={o.review} onChange={(e) => setO({ ...o, review: e.target.value })} /></Field></div>
        <div className="fgrid"><Field label="Phone guests can ring from the table QR (optional, shown publicly)"><input inputMode="tel" value={o.phone} onChange={(e) => setO({ ...o, phone: e.target.value })} /></Field><Field label="Tell staff an order is delayed after (minutes)"><input inputMode="numeric" value={o.late} onChange={(e) => setO({ ...o, late: e.target.value.replace(/\D/g, "") })} /></Field></div>
        <div className="row"><span className="small muted">Outlet colour</span><div className="swatches" role="group" aria-label="Outlet colour"><button className={`sw auto ${!o.accent ? "on" : ""}`} aria-pressed={!o.accent} onClick={() => setO({ ...o, accent: null })}>Default</button>{ACCENTS.map((c) => <button key={c.value} className={`sw ${o.accent === c.value ? "on" : ""}`} style={{ background: c.value }} aria-label={c.name} aria-pressed={o.accent === c.value} onClick={() => setO({ ...o, accent: c.value })} />)}</div></div>
        <div className="row"><label className="check"><input type="checkbox" checked={o.cafe} onChange={(e) => setO({ ...o, cafe: e.target.checked })} />Cafe / Restaurant module</label><label className="check"><input type="checkbox" checked={o.hotel} onChange={(e) => setO({ ...o, hotel: e.target.checked })} />Hotel module</label></div>
        <p className="hint">Service charge is calculated before VAT, and VAT applies on top of it. Changes apply to new bills only; old bills never change.</p>
        <div><button className="btn primary" disabled={saveO.isPending || (!o.cafe && !o.hotel)} onClick={() => saveO.mutate(undefined)}>Save outlet settings</button></div>
      </section>
      <LogoUpload />
      {me.user.role === "root" && <RootPin />}
      <section className="card col"><h2>Payment QR codes</h2>
        <p className="hint">Upload a photo or screenshot of your shop QR. Cashiers see it when a customer pays by QR, so they can show it on screen.</p>
        <div className="fgrid"><QrUpload method="fonepay" label="Fonepay" image={qrs.fonepay} /><QrUpload method="esewa_khalti" label="eSewa / Khalti" image={qrs.esewa_khalti} /></div>
      </section>
      <section className="card col"><h2>Add another outlet</h2>
        <div className="fgrid"><Field label="Name"><input value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} /></Field><Field label="Short code for bill numbers (2 to 6 letters)"><input value={n.code} maxLength={6} onChange={(e) => setN({ ...n, code: e.target.value.toUpperCase() })} /></Field></div>
        <div className="row"><label className="check"><input type="checkbox" checked={n.cafe} onChange={(e) => setN({ ...n, cafe: e.target.checked })} />Cafe</label><label className="check"><input type="checkbox" checked={n.hotel} onChange={(e) => setN({ ...n, hotel: e.target.checked })} />Hotel</label></div>
        <div><button className="btn" disabled={n.name.length < 2 || n.code.length < 2 || addO.isPending} onClick={() => addO.mutate(undefined)}>Add outlet</button></div>
      </section>
    </Page>
  );
}
