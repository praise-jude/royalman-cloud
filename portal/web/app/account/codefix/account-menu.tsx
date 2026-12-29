"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, authChanged, date, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

// The CodeFix account menu, the same as in VS Code, Chrome and the Windows app: who is signed in, the plan,
// usage and when it resets, the reply language, help, feedback, upgrade, apps, guest passes, keys and sign out.
export type Account = {
  email: string; name: string; plan: { id: string; name: string; paidUntil: string | null; guest: boolean; daily: number };
  usage: { daily: number | null; used: number; bonus: number; left: number | null; resetsAt: string; week?: { limit: number; used: number; resetsAt: string } | null };
  links: { help: string; support: string; plans: string; keys: string; apps: { web: string; vscode: string; chrome: string; windows: string } };
  guestPasses: { canShare: boolean; perMonth: number; days: number; left: number; why: string; passes: { code: string; url: string; createdAt: string; used: boolean; usedAt: string | null }[] };
};
export const REPLY_LANGS = ["auto", "English", "Nigerian Pidgin", "Yoruba", "Igbo", "Hausa", "French"];
const LANG_KEY = "cfx.reply";
// The language CodeFix answers in, chosen in the menu and sent with every question ("auto" = the language you write in).
export const replyLang = () => { try { const v = localStorage.getItem(LANG_KEY) ?? "auto"; return REPLY_LANGS.includes(v) ? v : "auto"; } catch { return "auto"; } };
const when = (iso: string) => {
  const d = new Date(iso), days = Math.round((d.getTime() - Date.now()) / 86400000);
  const t = d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" });
  return days <= 0 ? `today ${t}` : days === 1 ? `tomorrow ${t}` : d.toLocaleDateString("en-GB", { weekday: "short" });
};

export function AccountMenu({ go }: { go: (tab: "plans" | "vscode" | "guests" | "memory") => void }) {
  const { data: a } = useApi<Account>("/api/account/codefix/account");
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"" | "apps" | "lang" | "feedback">("");
  const [lang, setLang] = useState("auto");
  const box = useRef<HTMLDivElement>(null);
  const router = useRouter();
  useEffect(() => setLang(replyLang()), []);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) { setOpen(false); setView(""); } };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); setView(""); } };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (!a) return null;
  const initials = (a.name || a.email).split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
  const u = a.usage, pct = u.daily ? Math.min(100, Math.round((u.used / u.daily) * 100)) : null;
  const pick = (tab: "plans" | "vscode" | "guests" | "memory") => { go(tab); setOpen(false); setView(""); };
  const item = (label: string, onClick: () => void, extra?: string) => (
    <button type="button" className="cfx-mi" role="menuitem" onClick={onClick}><span>{label}</span>{extra ? <span className="xs muted">{extra}</span> : null}</button>
  );
  const link = (label: string, href: string) => <a className="cfx-mi" role="menuitem" href={href} target="_blank" rel="noopener noreferrer"><span>{label}</span><span className="xs muted">↗</span></a>;

  return (
    <div className="cfx-acct" ref={box}>
      <button type="button" className="cfx-avatar" aria-haspopup="menu" aria-expanded={open} title={a.email} onClick={() => { setOpen(!open); setView(""); }}>{initials || "?"}</button>
      {open && (
        <div className="cfx-menu card" role="menu">
          {view === "" && <>
            <div className="cfx-mh"><b className="small">{a.email}</b><span className="xs muted">{a.plan.name}{a.plan.paidUntil ? ` · until ${date(a.plan.paidUntil)}` : ""}</span></div>
            <div className="cfx-sep" />
            {item("Usage", () => pick("plans"), pct === null ? "no daily limit" : `${pct}% · resets ${when(u.resetsAt)}`)}
            {u.week ? <div className="xs muted" style={{ padding: "0 12px 6px" }}>This week: {Math.min(100, Math.round((u.week.used / u.week.limit) * 100))}% · resets {when(u.week.resetsAt)}</div> : null}
            {item("Language", () => setView("lang"), lang === "auto" ? "same as you write" : lang)}
            {item("Memory", () => pick("memory"), "what CodeFix remembers")}
            {item("Get help", () => window.open(a.links.help, "_blank", "noopener"))}
            {item("Send feedback", () => setView("feedback"))}
            <div className="cfx-sep" />
            {!(a.plan.id === "pro" && !a.plan.guest) && item("Upgrade plan", () => pick("plans"))}
            {item("Get apps and extensions", () => setView("apps"), "›")}
            {item("Share guest passes", () => pick("guests"), a.guestPasses.canShare ? `${a.guestPasses.left} left` : "")}
            {item("Get API keys", () => pick("vscode"))}
            <div className="cfx-sep" />
            {item("Log out", async () => { await api("POST", "/api/account/logout").catch(() => {}); authChanged(); router.replace("/"); })}
          </>}
          {view === "apps" && <>
            {item("‹ Back", () => setView(""))}
            {link("VS Code extension", a.links.apps.vscode)}
            {link("Chrome extension", a.links.apps.chrome)}
            {link("Windows app", a.links.apps.windows)}
            <p className="xs muted" style={{ padding: "4px 12px", margin: 0 }}>Each one asks for a CodeFix key once — make one under Get API keys.</p>
          </>}
          {view === "lang" && <>
            {item("‹ Back", () => setView(""))}
            {REPLY_LANGS.map((l) => (
              <button key={l} type="button" role="menuitemradio" aria-checked={lang === l} className="cfx-mi" onClick={() => { try { localStorage.setItem(LANG_KEY, l); } catch {} setLang(l); setView(""); }}>
                <span>{l === "auto" ? "Same as I write" : l}</span>{lang === l ? <span>✓</span> : null}
              </button>
            ))}
          </>}
          {view === "feedback" && <Feedback onDone={() => { setOpen(false); setView(""); }} onBack={() => setView("")} />}
        </div>
      )}
    </div>
  );
}

export function Feedback({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const toast = useToast();
  const [kind, setKind] = useState("idea");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form className="stack" style={{ gap: 8, padding: 10 }} onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      try { await api("POST", "/api/account/codefix/feedback", { message, kind, source: "web" }); toast("Thank you — the Royalman team reads every message."); onDone(); }
      catch (x: any) { toast(x.message); } finally { setBusy(false); }
    }}>
      <b className="small">Send feedback</b>
      <div className="row" style={{ gap: 6 }}>
        {[["idea", "💡 Idea"], ["problem", "🐞 Problem"], ["praise", "🎉 Praise"]].map(([k, l]) => <button key={k} type="button" className={`btn sm ${kind === k ? "primary" : "ghost"}`} onClick={() => setKind(k)}>{l}</button>)}
      </div>
      <textarea className="input" rows={4} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What should we know? Don't include passwords or keys." autoFocus />
      <div className="row" style={{ gap: 6, justifyContent: "space-between" }}>
        <button type="button" className="btn sm ghost" onClick={onBack}>Back</button>
        <button className="btn sm primary" disabled={busy || message.trim().length < 3}>{busy ? "Sending…" : "Send"}</button>
      </div>
    </form>
  );
}

// Account → CodeFix → Guest passes: a paying customer shares a link; a friend gets CodeFix Pro for a few days.
export function GuestPasses() {
  const toast = useToast();
  const { data: a, reload } = useApi<Account>("/api/account/codefix/account");
  const [busy, setBusy] = useState(false);
  if (!a) return <p className="muted">Loading…</p>;
  const g = a.guestPasses;
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => toast("Link copied")).catch(() => {});
  return (
    <div className="card stack" style={{ gap: 12 }}>
      <h2 style={{ fontSize: 20, margin: 0 }}>Guest passes</h2>
      <p className="small soft" style={{ margin: 0 }}>Give a friend <b>CodeFix Pro free for {g.days} days</b>. Send them the link; they sign in (or make an account) and it starts. Each person can use one guest pass. You can share {g.perMonth} every 30 days.</p>
      {!g.canShare ? <div className="banner small">{g.why || "Guest passes come with CodeFix Student and Pro."} <a href="#" onClick={(e) => { e.preventDefault(); document.dispatchEvent(new CustomEvent("cfx-tab", { detail: "plans" })); }}>See plans</a></div>
        : <div className="row" style={{ gap: 10, alignItems: "center" }}>
            <button className="btn primary" disabled={busy || g.left < 1} onClick={async () => {
              setBusy(true);
              try { const p = await api<{ url: string }>("POST", "/api/account/codefix/guest-passes"); await copy(p.url); reload(); }
              catch (x: any) { toast(x.message); } finally { setBusy(false); }
            }}>{busy ? "Making…" : "Make a guest pass"}</button>
            <span className="small muted">{g.left} of {g.perMonth} left</span>
          </div>}
      {g.passes.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          {g.passes.map((p) => (
            <div key={p.code} className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <code className="small" style={{ wordBreak: "break-all" }}>{p.url}</code>
              {p.used ? <span className="xs muted">used {date(p.usedAt)}</span> : <>
                <button className="btn sm ghost" onClick={() => copy(p.url)}>Copy</button>
                <button className="btn sm ghost" onClick={async () => { if (!confirm("Cancel this guest pass? The link stops working.")) return; try { await api("DELETE", `/api/account/codefix/guest-passes/${p.code}`); reload(); } catch (x: any) { toast(x.message); } }}>Cancel</button>
              </>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
