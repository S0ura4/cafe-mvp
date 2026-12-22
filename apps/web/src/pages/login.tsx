import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, post, ROLE, store } from "../lib";
import { Field, Icon, useToast } from "../ui";

interface Staff { id: string; name: string; role: string }

export default function Login() {
  const [code, setCode] = useState(store.code);
  const [biz, setBiz] = useState<{ name: string; logo?: string | null; staff: Staff[] } | null>(null);
  const [who, setWho] = useState<Staff | null>(null);
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [root, setRoot] = useState<null | { user: string; pin: string; proof?: string; list?: { code: string; name: string }[] }>(null);
  const toast = useToast();

  const rootLogin = async () => {
    if (!root || busy) return;
    setBusy(true);
    try {
      const r = await post<{ proof: string; businesses: { code: string; name: string }[] }>("/auth/root-login", { username: root.user, pin: root.pin });
      setRoot({ ...root, proof: r.proof, list: r.businesses, pin: "" });
    } catch (e) { toast((e as Error).message, "err"); }
    setBusy(false);
  };
  const rootEnter = async (c: string) => {
    if (!root?.proof || busy) return;
    setBusy(true);
    try {
      const r = await post<{ token: string; code: string }>("/auth/root-enter", { proof: root.proof, code: c });
      store.token = r.token; store.code = r.code; store.outlet = null;
      location.href = "/";
    } catch (e) { toast((e as Error).message, "err"); setBusy(false); }
  };

  const lookup = async (c = code) => {
    setErr("");
    try { setBiz(await api(`/auth/business/${encodeURIComponent(c.trim())}`)); store.code = c.trim().toLowerCase(); }
    catch (e) { setBiz(null); setErr((e as Error).message); }
  };
  useEffect(() => { if (store.token) { location.href = "/"; } else { lookup(store.code); } }, []);

  const submit = async (p: string) => {
    if (!who || busy) return;
    setBusy(true);
    try {
      const r = await post<{ token: string }>("/auth/login", { code: store.code, userId: who.id, pin: p });
      store.token = r.token; store.outlet = null;
      location.href = "/";
    } catch (e) { toast((e as Error).message, "err"); setPin(""); setBusy(false); }
  };
  const press = (d: string) => {
    if (d === "<") return setPin((p) => p.slice(0, -1));
    const n = (pin + d).slice(0, 6);
    setPin(n);
  };

  return (
    <div className="login">
      <div className="box">
        <div className="row">{biz?.logo ? <img className="outlet-logo" src={biz.logo} alt="" style={{ height: 48 }} /> : <div className="logo">{Icon.cup}</div>}<div><h1 style={{ fontSize: 22 }}>{biz?.name ?? "Cafe & Hotel"}</h1><div className="muted small">Staff login</div></div></div>
        {root && (
          <div className="col">
            {!root.list ? (
              <form className="col" onSubmit={(e) => { e.preventDefault(); rootLogin(); }}>
                <h2 style={{ fontSize: 18 }}>Root login</h2>
                <Field label="Username"><input value={root.user} onChange={(e) => setRoot({ ...root, user: e.target.value })} autoCapitalize="none" autoComplete="username" /></Field>
                <Field label="PIN"><input type="password" inputMode="numeric" value={root.pin} onChange={(e) => setRoot({ ...root, pin: e.target.value.replace(/\D/g, "") })} autoComplete="current-password" autoFocus /></Field>
                <button className="btn primary lg" type="submit" disabled={busy || root.pin.length < 4}>Log in</button>
              </form>
            ) : (
              <>
                <div><h2 style={{ fontSize: 18 }}>Choose a business</h2><div className="muted small">Root can enter any business and every outlet.</div></div>
                <div className="staffgrid">{root.list.map((b) => <button key={b.code} className="staffbtn" disabled={busy} onClick={() => rootEnter(b.code)}><b>{b.name}</b><span className="muted small">{b.code}</span></button>)}</div>
              </>
            )}
            <button className="btn sm" onClick={() => setRoot(null)}>Back to staff login</button>
          </div>
        )}
        {!root && !biz && (
          <form onSubmit={(e) => { e.preventDefault(); lookup(); }} className="col">
            <Field label="Business code"><input value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="none" autoFocus /></Field>
            {err && <div className="note warn"><strong>{err}</strong></div>}
            <button className="btn primary lg" type="submit">Continue</button>
            <p className="hint">New here? <Link to="/signup">Set up your business</Link> · <button type="button" className="linkbtn" style={{ color: "var(--teal-ink)", padding: "12px 4px" }} onClick={() => setRoot({ user: "root", pin: "" })}>Root login</button></p>
          </form>
        )}
        {!root && biz && !who && (
          <>
            <div><h2 style={{ fontSize: 18 }}>{biz.name}</h2><div className="muted small">Who is working?</div></div>
            <div className="staffgrid">{biz.staff.map((s) => <button key={s.id} className="staffbtn" onClick={() => { setWho(s); setPin(""); }}><b>{s.name}</b><span className="muted small">{ROLE[s.role]}</span></button>)}</div>
            <button className="btn sm" onClick={() => setBiz(null)}>Change business</button>
            {store.code === "himal" && <p className="hint">Demo PINs: owner 1111 · manager 2222 · cashier 3333 · waiter 4444 · kitchen 5555 · receptionist 6666 · housekeeping 7777</p>}
          </>
        )}
        {!root && biz && who && (
          <>
            <div className="row sp"><div><h2 style={{ fontSize: 18 }}>{who.name}</h2><div className="muted small">Enter your PIN</div></div><button className="btn sm" onClick={() => setWho(null)}>Back</button></div>
            <div className="dots" aria-label={`${pin.length} digits entered`}>{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} className={i < pin.length ? "on" : ""} style={{ display: i >= 4 && i >= pin.length ? "none" : "block" }} />)}</div>
            <div className="pad">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", "<", "0", "OK"].map((d) => (
                <button key={d} aria-label={d === "<" ? "Delete" : d === "OK" ? "Log in" : d} onClick={() => (d === "OK" ? submit(pin) : press(d))} style={d === "OK" ? { background: "var(--teal)", color: "#fff", borderColor: "var(--teal)", fontSize: 16 } : {}}>{d === "<" ? "⌫" : d}</button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function Signup() {
  const nav = useNavigate();
  const toast = useToast();
  const [f, setF] = useState({ businessName: "", pan: "", vatRegistered: true, outletName: "", cafe: true, hotel: false, ownerName: "", pin: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await post<{ token: string; code: string }>("/auth/signup", { ...f, outletName: f.outletName || f.businessName });
      store.token = r.token; store.code = r.code; store.outlet = null;
      toast(`Your business code is ${r.code}. Staff use it to log in.`, "ok");
      nav("/");
      location.reload();
    } catch (e2) { toast((e2 as Error).message, "err"); setBusy(false); }
  };
  return (
    <div className="login">
      <form className="box" onSubmit={go} style={{ maxWidth: 520 }}>
        <div className="row"><div className="logo">{Icon.cup}</div><div><h1 style={{ fontSize: 22 }}>Set up your business</h1><div className="muted small">30-day free trial. No card needed.</div></div></div>
        <Field label="Business name"><input required minLength={2} value={f.businessName} onChange={(e) => set("businessName", e.target.value)} /></Field>
        <Field label="First outlet name (optional)"><input value={f.outletName} onChange={(e) => set("outletName", e.target.value)} placeholder={f.businessName || "Same as business"} /></Field>
        <div className="fgrid">
          <Field label="PAN / VAT number"><input inputMode="numeric" pattern="\d{9}" title="9 digits" value={f.pan} onChange={(e) => set("pan", e.target.value)} placeholder="9 digits" /></Field>
          <Field label="Tax status"><select value={String(f.vatRegistered)} onChange={(e) => set("vatRegistered", e.target.value === "true")}><option value="true">VAT registered (13%)</option><option value="false">Not VAT registered (PAN-only bills)</option></select></Field>
        </div>
        <div className="row"><label className="check"><input type="checkbox" checked={f.cafe} onChange={(e) => set("cafe", e.target.checked)} />Cafe / Restaurant</label><label className="check"><input type="checkbox" checked={f.hotel} onChange={(e) => set("hotel", e.target.checked)} />Hotel</label></div>
        <div className="fgrid">
          <Field label="Your name (owner)"><input required value={f.ownerName} onChange={(e) => set("ownerName", e.target.value)} /></Field>
          <Field label="Choose a PIN (4 to 6 digits)"><input required inputMode="numeric" pattern="\d{4,6}" title="4 to 6 digits" type="password" value={f.pin} onChange={(e) => set("pin", e.target.value)} /></Field>
        </div>
        <button className="btn primary lg" disabled={busy}>Create business</button>
        <p className="hint"><Link to="/login">Already have a business? Log in</Link></p>
      </form>
    </div>
  );
}
