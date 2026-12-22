import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

// ---------- toast ----------
type T = { id: number; text: string; kind: "ok" | "err" | "" };
const ToastCtx = createContext<(t: string, k?: "ok" | "err" | "") => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<T[]>([]);
  const push = useCallback((text: string, kind: "ok" | "err" | "" = "") => {
    const id = Date.now() + Math.random();
    setList((l) => [...l, { id, text, kind }]);
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), kind === "err" ? 6000 : 3000);
  }, []);
  return <ToastCtx.Provider value={push}>{children}<div className="toasts" role="status" aria-live="polite">{list.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div></ToastCtx.Provider>;
}

// ---------- modal ----------
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true" aria-label={title}>
      <div className={`modal ${wide ? "wide" : ""}`}>
        <div className="row sp"><h2>{title}</h2><button className="btn sm noprint" onClick={onClose} aria-label="Close">Close</button></div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="f"><span>{label}</span>{children}</label>;
}

export const Chip = ({ kind = "", children }: { kind?: "amber" | "green" | "red" | "gray" | ""; children: ReactNode }) => <span className={`chip ${kind}`}>{children}</span>;

export function Empty({ children }: { children: ReactNode }) { return <div className="empty">{children}</div>; }
export function Loading() { return <div className="empty">Loading…</div>; }

/** Simple data table. */
export function Table<R extends Record<string, any>>({ cols, rows, empty = "Nothing here yet" }: { cols: { key: string; label: string; num?: boolean; render?: (r: R) => ReactNode }[]; rows: R[]; empty?: string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div className="tablewrap"><table className="stack">
      <thead><tr>{cols.map((c) => <th key={c.key} className={c.num ? "num" : ""}>{c.label}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r.id ?? i}>{cols.map((c) => <td key={c.key} data-label={c.label} className={c.num ? "num" : ""}>{c.render ? c.render(r) : r[c.key]}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

export function Confirm({ title, text, onYes, onNo, yes = "Confirm", danger }: { title: string; text: string; onYes: () => void; onNo: () => void; yes?: string; danger?: boolean }) {
  return <Modal title={title} onClose={onNo}><p style={{ margin: 0 }}>{text}</p><div className="row"><button className={`btn ${danger ? "danger" : "primary"}`} onClick={onYes}>{yes}</button><button className="btn" onClick={onNo}>Cancel</button></div></Modal>;
}

const svg = (d: string) => <svg className="ic" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

export const Icon = {
  back: svg("M15 18l-6-6 6-6"),
  menu: svg("M4 6h16M4 12h16M4 18h16"),
  close: svg("M6 6l12 12M18 6L6 18"),
  bell: svg("M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20a2 2 0 0 0 4 0"),
  tables: svg("M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"),
  kitchen: svg("M7 14a4 4 0 0 1-1-7.9 6 6 0 0 1 12 0A4 4 0 0 1 17 14v6H7zM7 17h10"),
  bill: svg("M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"),
  home: svg("M4 11l8-7 8 7v9h-5v-6H9v6H4z"),
  bed: svg("M3 18V6M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5M7 11.5h.01"),
  list: svg("M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"),
  clock: svg("M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z"),
  users: svg("M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M17 14a6 6 0 0 1 4 6"),
  merge: svg("M7 4v4c0 4 5 4 5 8v4M17 4v4c0 4-5 4-5 8M9 17l3 3 3-3"),
  split: svg("M12 20v-6c0-4-6-4-6-10M12 14c0-4 6-4 6-10M3 7l3-3 3 3M15 7l3-3 3 3"),
  move: svg("M4 12h15M13 6l6 6-6 6"),
  bag: svg("M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2"),
  phone: svg("M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"),
  edit: svg("M4 20h4L19 9l-4-4L4 16zM13 7l4 4"),
  send: svg("M21 3L3 10.5l7 3 3 7zM10 13.5L21 3"),
  note: svg("M5 4h14v11l-5 5H5zM14 20v-5h5M8 9h8M8 12h5"),
  search: svg("M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4"),
  logout: svg("M10 4H5v16h5M15 8l4 4-4 4M19 12H9"),
  cup: <svg width="26" height="26" viewBox="0 0 64 64" aria-hidden="true"><path d="M16 22h24v14a10 10 0 0 1-10 10h-4a10 10 0 0 1-10-10zM40 25h4a5 5 0 0 1 0 10h-4" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /></svg>,
};

export const photoUrl = (id: string) => `/api/public/photo/${id}`;
