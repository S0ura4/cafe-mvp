import { useEffect, useState } from "react";
import { toCanvas, toDataURL } from "qrcode";
import { post, useAct, useGet } from "../lib";
import { Page } from "../shell";
import { useSession } from "../session";
import { useToast } from "../ui";

/** A table's code, in the outlet's colour with its logo in the middle. High error correction keeps it readable under the logo. */
async function qrOf(link: string, color: string, logo: string | null) {
  const c = document.createElement("canvas");
  await toCanvas(c, link, { width: 640, margin: 2, errorCorrectionLevel: "H", color: { dark: color, light: "#ffffff" } });
  if (logo) {
    const img = new Image();
    img.src = logo;
    await img.decode();
    const box = c.width * 0.22, k = Math.min(box / img.width, box / img.height), g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect((c.width - box) / 2 - 8, (c.height - box) / 2 - 8, box + 16, box + 16);
    g.drawImage(img, (c.width - img.width * k) / 2, (c.height - img.height * k) / 2, img.width * k, img.height * k);
  }
  return c.toDataURL("image/png");
}

/** One card per table, to print, cut and stand on the table. */
function TableCodes() {
  const { outlet, can } = useSession();
  const tables = useGet<{ id: string; name: string; qr_slug: string; area: string }[]>("/floor/qr");
  const reset = useAct((id: string) => post(`/floor/tables/${id}/qr-reset`), { ok: "New code made. Print that card again." });
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [branded, setBranded] = useState(localStorage.getItem("qr-plain") !== "1");
  const color = branded ? outlet.accent ?? "#0B6E69" : "#000000";
  const logo = branded ? outlet.logo ?? null : null;
  useEffect(() => {
    void Promise.all((tables.data ?? []).map(async (t) => [t.qr_slug, await qrOf(`${location.origin}/t/${t.qr_slug}`, color, logo)] as const)).then((all) => setCodes(Object.fromEntries(all)));
  }, [tables.data, color, logo]);
  return (
    <>
      <p className="hint noprint">Each card belongs to one table. A guest scans it to see the menu, ask to order, check the bill and ring for staff. An order reaches the kitchen only after your staff accept it. The table’s waiter and the owner are told at once; if nobody answers in 2 minutes, everyone on the floor is.</p>
      <div className="row noprint"><button className="btn primary" onClick={() => window.print()}>Print all cards</button><label className="check"><input type="checkbox" checked={branded} onChange={(e) => { setBranded(e.target.checked); localStorage.setItem("qr-plain", e.target.checked ? "" : "1"); }} />Use my colour and logo</label></div>
      <div className="qrgrid">
        {(tables.data ?? []).map((t) => (
          <section key={t.id} className="qrcard" style={branded ? { border: `6px solid ${color}` } : undefined}>
            {outlet.logo && <img className="outlet-logo" src={outlet.logo} alt="" />}
            <h2>Table {t.name}</h2>
            {codes[t.qr_slug] && <img className="qr" src={codes[t.qr_slug]} alt={`QR code for table ${t.name}`} />}
            <b>Scan for menu, order, bill and bell</b>
            <span className="small">{outlet.name}</span>
            {can(["tables.manage", "settings.manage"]) && <button className="btn sm noprint" onClick={() => confirm(`Replace the code for table ${t.name}? The printed card stops working.`) && reset.mutate(t.id)}>New code</button>}
          </section>
        ))}
      </div>
    </>
  );
}

export default function QrMenu() {
  const [tab, setTab] = useState<"menu" | "tables">("menu");
  const { outlet, can } = useSession();
  const toast = useToast();
  const link = `${location.origin}/m/${outlet.menu_slug}`;
  const [qr, setQr] = useState("");
  const menu = useGet<{ categories: { id: string; name: string; guest_visible: boolean }[] }>("/menu");
  const show = useAct((v: { id: string; visible: boolean }) => post(`/menu/categories/${v.id}/guest`, { visible: v.visible }), { ok: "Saved" });
  // black on white at print resolution: coloured or small codes scan badly on cheap phones
  useEffect(() => { void toDataURL(link, { width: 1024, margin: 2, errorCorrectionLevel: "M" }).then(setQr); }, [link]);

  return (
    <Page>
      <h1 className="noprint" style={{ fontSize: 24 }}>Guest QR codes</h1>
      <div className="tabs noprint">{(["menu", "tables"] as const).map((k) => <button key={k} className={`tab ${tab === k ? "on" : ""}`} aria-pressed={tab === k} onClick={() => setTab(k)}>{k === "menu" ? "Menu only" : "Table cards"}</button>)}</div>
      {tab === "tables" ? <TableCodes /> : <>
      <p className="hint noprint">Guests scan this to read the menu. They need no login and cannot change anything. Each outlet has its own code.</p>
      <section className="qrcard">
        {outlet.logo && <img className="outlet-logo" src={outlet.logo} alt="" />}
        <h2>{outlet.name}</h2>
        {qr && <img className="qr" src={qr} alt="QR code that opens the guest menu" />}
        <b>Scan to see our menu</b>
      </section>
      <div className="row noprint" style={{ justifyContent: "center" }}>
        <button className="btn primary" onClick={() => window.print()}>Print</button>
        <a className="btn linkish" href={qr} download={`menu-qr-${outlet.code}.png`}>Download PNG</a>
        <button className="btn" onClick={() => navigator.clipboard.writeText(link).then(() => toast("Link copied", "ok"), () => toast("Copy the link from the box below", "err"))}>Copy link</button>
        <a className="btn linkish" href={link} target="_blank" rel="noreferrer">Open menu</a>
      </div>
      <input className="noprint" readOnly aria-label="Menu link" value={link} onFocus={(e) => e.target.select()} style={{ maxWidth: 480, margin: "0 auto" }} />
      {can("menu.edit") && (
        <section className="card col noprint">
          <h2>What guests can see</h2>
          <p className="hint">Untick a category to leave it off the guest menu, for example cigarettes (advertising tobacco is restricted).</p>
          {(menu.data?.categories ?? []).map((c) => <label key={c.id} className="check"><input type="checkbox" checked={c.guest_visible} onChange={(e) => show.mutate({ id: c.id, visible: e.target.checked })} />{c.name}</label>)}
        </section>
      )}
      </>}
    </Page>
  );
}
