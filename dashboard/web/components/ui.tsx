"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PasswordInput } from "./password-input";

export const C = { gold: "#E9B949", ok: "#3DDC97", warn: "#F5A524", bad: "#FF6B5B", dim: "rgba(236,237,239,.45)", goldDim: "rgba(233,185,73,.6)" };
export const BADGE: Record<string, [string, string]> = {
  ok: ["rgba(61,220,151,.13)", C.ok], warn: ["rgba(245,165,36,.14)", C.warn], bad: ["rgba(255,107,91,.14)", C.bad],
  dim: ["rgba(255,255,255,.07)", "rgba(236,237,239,.6)"], gold: ["rgba(233,185,73,.14)", C.gold],
};

export function Tag({ kind = "dim", children }: { kind?: keyof typeof BADGE | string; children: ReactNode }) {
  const [bg, fg] = BADGE[kind] ?? BADGE.dim;
  return <span className="tag" style={{ background: bg, color: fg }}>{children}</span>;
}
export function Status({ color, children, size = 11.5 }: { color: string; children: ReactNode; size?: number }) {
  return <span className="status" style={{ color, fontSize: size }}><span className="dot" style={{ background: color }} />{children}</span>;
}
export function Bar({ pct, color = C.goldDim, height = 5 }: { pct: number; color?: string; height?: number }) {
  return <div className="bar" style={{ height }}><span style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} /></div>;
}
export function Card({ title, note, action, children, flush, className = "" }: { title?: ReactNode; note?: ReactNode; action?: ReactNode; children?: ReactNode; flush?: boolean; className?: string }) {
  if (flush) return (
    <div className={`card flush ${className}`}>
      {(title || action) && <div className="card-h"><div><div className="title">{title}</div>{note && <div className="note">{note}</div>}</div>{action}</div>}
      {children}
    </div>
  );
  return (
    <div className={`card ${className}`}>
      {(title || action) && <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 10 }}><div><div className="title">{title}</div>{note && <div className="note">{note}</div>}</div>{action}</div>}
      {children}
    </div>
  );
}
export function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (k: string) => void }) {
  return <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export function Rules({ title, items }: { title: string; items: string[] }) {
  return (
    <Card title={title}>
      {items.map((r) => <div key={r} className="li" style={{ lineHeight: 1.5 }}><span style={{ color: C.ok, fontWeight: 800 }}>✓</span><span style={{ color: "rgba(236,237,239,.75)" }}>{r}</span></div>)}
    </Card>
  );
}
export function Loading({ error }: { error?: string | null }) {
  return <div className="empty">{error ? <span style={{ color: C.bad }}>Couldn’t load: {error}</span> : "Loading…"}</div>;
}
export function Toggle({ on, onClick, disabled, label }: { on: boolean; onClick: () => void; disabled?: boolean; label: string }) {
  return <button className={`toggle ${on ? "on" : ""}`} onClick={onClick} disabled={disabled} aria-pressed={on} aria-label={label}><span /></button>;
}

// ---------- toast ----------
type ToastFn = (msg: string, err?: boolean) => void;
const ToastCtx = createContext<ToastFn>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [t, setT] = useState<{ msg: string; err: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback<ToastFn>((msg, err = false) => {
    clearTimeout(timer.current);
    setT({ msg, err });
    timer.current = setTimeout(() => setT(null), err ? 6000 : 3200);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return <ToastCtx.Provider value={show}>{children}{t && <div className={`toast ${t.err ? "err" : ""}`} role="status">{t.msg}</div>}</ToastCtx.Provider>;
}

// ---------- confirm modal (typed confirmation for destructive actions) ----------
export type ConfirmSpec = {
  title: string; body: ReactNode; cta: string; danger?: boolean; word?: string;
  fields?: { key: string; label: string; type?: string; placeholder?: string; options?: string[] }[];
  totp?: boolean;
  run: (values: Record<string, string>) => Promise<unknown>;
};
export function ConfirmModal({ spec, onClose }: { spec: ConfirmSpec | null; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setTyped(""); setVals({}); setErr(null); setBusy(false); }, [spec]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  if (!spec) return null;
  const ready = (!spec.word || typed === spec.word) && (!spec.totp || /^\d{6}$/.test(vals.totp || "")) && !busy;
  const go = async () => {
    if (!ready) return;
    setBusy(true); setErr(null);
    try { await spec.run({ ...vals, confirm: typed }); onClose(); } catch (e: any) { setErr(e.message); setBusy(false); }
  };
  // Drawn on the page itself, not inside the card that opened it: a tall card made the box appear far below the screen.
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={spec.title}>
        <h2>{spec.title}</h2>
        <div className="body" style={{ whiteSpace: "pre-line" }}>{spec.body}</div>
        {spec.fields?.map((f) => (
          <label key={f.key} className="field" style={{ marginBottom: 12 }}>{f.label}
            {f.options
              ? <select className="input" value={vals[f.key] ?? ""} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}><option value="">Choose…</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select>
              : f.type === "password"
                ? <PasswordInput placeholder={f.placeholder} value={vals[f.key] ?? ""} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} autoComplete="off" />
                : <input className="input" type={f.type || "text"} placeholder={f.placeholder} value={vals[f.key] ?? ""} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} />}
          </label>
        ))}
        {spec.totp && (
          <label className="field" style={{ marginBottom: 12 }}>Authenticator code (required for high-risk actions)
            <input className="input mono" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={vals.totp ?? ""} onChange={(e) => setVals({ ...vals, totp: e.target.value.replace(/\D/g, "") })} />
          </label>
        )}
        {spec.word && <>
          <div className="small" style={{ color: "rgba(236,237,239,.5)", marginBottom: 6 }}>Type <b className="mono" style={{ color: "var(--text)" }}>{spec.word}</b> to confirm</div>
          <input className="input mono" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} style={{ marginBottom: 14 }} />
        </>}
        {err && <div className="small" style={{ color: "#FF8A7D", marginBottom: 12 }}>{err}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="btn" onClick={onClose} style={{ background: "none" }}>Cancel</button>
          <button className={`btn ${spec.danger ? "red" : "primary"}`} disabled={!ready} onClick={go}>{busy ? "Working…" : spec.cta}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Shared hook: page-level modal + toast + "did it need approval?" messaging.
export function useActions() {
  const toast = useToast();
  const [modal, setModal] = useState<ConfirmSpec | null>(null);
  // API returns { pending, approvalId } when the policy routes an action to the Control Center.
  const report = (r: any, done: string) => {
    if (r?.pending) toast("Sent to the Control Center for approval");
    else toast(done);
    return r;
  };
  const run = async (fn: () => Promise<any>, done: string) => {
    try { return report(await fn(), done); } catch (e: any) { toast(e.message, true); }
  };
  return { toast, modal, setModal, report, run, modalEl: <ConfirmModal spec={modal} onClose={() => setModal(null)} /> };
}

export const STATUS_COLOR: Record<string, string> = { running: C.ok, high_load: C.warn, staging: C.gold, draft: C.dim, stopped: C.dim, failed: C.bad };
