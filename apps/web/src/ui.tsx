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
    <div className="tablewrap"><table>
      <thead><tr>{cols.map((c) => <th key={c.key} className={c.num ? "num" : ""}>{c.label}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r.id ?? i}>{cols.map((c) => <td key={c.key} className={c.num ? "num" : ""}>{c.render ? c.render(r) : r[c.key]}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

export function Confirm({ title, text, onYes, onNo, yes = "Confirm", danger }: { title: string; text: string; onYes: () => void; onNo: () => void; yes?: string; danger?: boolean }) {
  return <Modal title={title} onClose={onNo}><p style={{ margin: 0 }}>{text}</p><div className="row"><button className={`btn ${danger ? "danger" : "primary"}`} onClick={onYes}>{yes}</button><button className="btn" onClick={onNo}>Cancel</button></div></Modal>;
}

export const Icon = {
  back: <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>,
  cup: <svg width="26" height="26" viewBox="0 0 64 64" aria-hidden="true"><path d="M16 22h24v14a10 10 0 0 1-10 10h-4a10 10 0 0 1-10-10zM40 25h4a5 5 0 0 1 0 10h-4" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /></svg>,
};
