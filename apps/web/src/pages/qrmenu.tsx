import { useEffect, useState } from "react";
import { toDataURL } from "qrcode";
import { post, useAct, useGet } from "../lib";
import { Page } from "../shell";
import { useSession } from "../session";
import { useToast } from "../ui";

export default function QrMenu() {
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
      <h1 className="noprint" style={{ fontSize: 24 }}>Guest QR menu</h1>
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
    </Page>
  );
}
