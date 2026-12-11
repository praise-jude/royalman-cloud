"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Tag, useActions } from "@/components/ui";

// The owner's own scans, on the SEO engine and Website Doctor pages: no limit, many at once, with follow-ups.
type Scan = { id: string; domain: string; status: "running" | "done" | "failed"; score: number | null; error: string | null; email: string | null; phone: string | null; at: string;
  lastContactAt: string | null; followUps: number; outcome: "replied" | "paid" | "no" | null; due: boolean; counts: { critical: number; important: number; minor: number } | null;
  areas: Record<string, number> | null; down: boolean; problems: { level: string; title: string; advice: string | null }[]; report: string };

const PLAIN: Record<string, string> = { Google: "showing up on Google", Speed: "how fast it opens", Security: "security", Mobile: "how it works on phones", Website: "pages that don't work properly" };
const count = (s: Scan) => (s.counts ? s.counts.critical + s.counts.important + s.counts.minor : 0);

// Only what the scan found; the link opens the locked report.
function message(s: Scan, price: number | null) {
  if (s.lastContactAt) return ["Hello, it's Royalman Cloud again.", `I sent you a message about your website ${s.domain}.`, `You can see your score here: ${s.report}`, "Would you like us to fix it for you? A simple yes or no is fine."].join("\n\n");
  if (s.down) return ["Hello, I'm from Royalman Cloud.", `I tried to open your website ${s.domain} and it didn't load. Customers who try may think you've closed.`, "We can get it working again for you. Should I take a look?"].join("\n\n");
  const n = count(s);
  const weak = Object.entries(s.areas ?? {}).filter(([, v]) => v < 100).sort((a, b) => a[1] - b[1]).slice(0, 3).map(([a]) => PLAIN[a] ?? a);
  return ["Hello, I'm from Royalman Cloud.",
    `I checked your website ${s.domain} and it scored ${s.score} out of 100.`,
    `I found ${n} problem${n === 1 ? "" : "s"}${s.counts?.critical ? `, ${s.counts.critical} of them serious` : ""}${weak.length ? `, affecting ${weak.join(", ")}` : ""}. Problems like ${n === 1 ? "this" : "these"} can cost you customers.`,
    `See your score here: ${s.report}`,
    `I can fix ${n === 1 ? "it" : "them all"} for you${price ? ` for ₦${(price / 100).toLocaleString("en-NG")}, paid once` : ""}, and show you your score before and after.`,
    "Should I go ahead?"].join("\n\n");
}

export function OwnerScans({ onEmailed }: { onEmailed?: () => void }) {
  const { data, reload } = useApi<{ price: number | null; scans: Scan[] }>("/api/owner-scans", { interval: 6000 });
  const { toast, run } = useActions();
  const [websites, setWebsites] = useState("");
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [onlyDue, setOnlyDue] = useState(false);
  const [open, setOpen] = useState<{ id: string; what: "send" | "problems" } | null>(null);
  const [draft, setDraft] = useState({ text: "", email: "", phone: "" });
  const scans = data?.scans ?? [];
  const due = scans.filter((s) => s.due).length;
  const waiting = scans.filter((s) => s.status === "running").length;
  const shown = scans.filter((s) => (!onlyDue || s.due) && (!q || `${s.domain} ${s.email ?? ""}`.toLowerCase().includes(q.toLowerCase())));

  const scan = async () => {
    setBusy(true);
    try {
      const r = await api<{ added: number }>("POST", "/api/owner-scans", { websites });
      toast(`Scanning ${r.added} website${r.added === 1 ? "" : "s"}…`); setWebsites(""); setOnlyDue(false); setQ(""); reload();
    } catch (e: any) { toast(e.message, true); }
    setBusy(false);
  };
  const post = async (path: string, body: object, done: string) => { await run(() => api("POST", path, body), done); reload(); };
  const contacted = (s: Scan) => post(`/api/owner-scans/${s.id}/contacted`, { email: draft.email.trim(), phone: draft.phone.trim() }, "Saved. I'll remind you to follow up in 3 days.");
  const toggle = (s: Scan, what: "send" | "problems") => {
    if (open?.id === s.id && open.what === what) return setOpen(null);
    if (what === "send") setDraft({ text: message(s, data?.price ?? null), email: s.email ?? "", phone: s.phone ?? "" });
    setOpen({ id: s.id, what });
  };

  return (
    <Card title="Scan any website · no limit" note="Type one website, or paste many (one on each line). Then message the owner and follow up from here.">
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
        <textarea className="input" rows={2} placeholder={"mybusiness.com.ng\nanotherbusiness.com"} value={websites} onChange={(e) => setWebsites(e.target.value)} style={{ flex: "1 1 260px", height: "auto" }} aria-label="Websites to scan" />
        <button className="btn primary" disabled={busy || websites.trim().length < 3} onClick={scan}>{busy ? "Starting…" : "Scan"}</button>
      </div>
      {waiting > 0 && <div className="small" style={{ color: C.warn, marginTop: 8 }}>Scanning {waiting} website{waiting === 1 ? "" : "s"}… this updates by itself.</div>}
      {scans.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0 8px" }}>
          <button className={`btn sm${onlyDue ? "" : " primary"}`} onClick={() => setOnlyDue(false)}>All · {scans.length}</button>
          <button className={`btn sm${onlyDue ? " primary" : ""}`} onClick={() => setOnlyDue(true)}>Follow up today · {due}</button>
          <input className="input" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 220 }} aria-label="Search scanned websites" />
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 640, overflow: "auto" }}>
        {shown.map((s) => (
          <div key={s.id} style={{ display: "flex", flexDirection: "column", gap: 6, paddingBottom: 8, borderBottom: "1px solid rgba(255,255,255,.06)" }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <a className="mono small" href={`https://${s.domain}`} target="_blank" rel="noreferrer"><b>{s.domain}</b></a>
              {s.status === "running" ? <Tag>scanning…</Tag> : s.status === "failed" ? <Tag kind="warn">couldn&apos;t scan</Tag> : s.down ? <Tag kind="bad">not opening</Tag>
                : <Tag kind={s.score! >= 80 ? "ok" : s.score! >= 50 ? "warn" : "bad"}>{s.score}/100</Tag>}
              {s.outcome ? <Tag kind={s.outcome === "no" ? "dim" : "ok"}>{s.outcome === "paid" ? "paid 🎉" : s.outcome === "replied" ? "replied" : "not interested"}</Tag>
                : s.due ? <Tag kind="warn">follow up today</Tag> : s.lastContactAt ? <Tag kind="ok">messaged {ago(s.lastContactAt)}</Tag> : null}
              <span className="xs" style={{ color: C.dim }}>{[s.email, s.phone].filter(Boolean).join(" · ")}</span>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {s.status === "done" && <button className="btn sm primary" onClick={() => toggle(s, "send")}>{s.lastContactAt ? "Follow up" : "Message"}</button>}
              {s.status === "done" && <button className="btn sm" onClick={() => toggle(s, "problems")}>Problems · {s.problems.length}</button>}
              {s.status !== "running" && <button className="btn sm" onClick={() => post("/api/owner-scans", { websites: s.domain }, "Scanning again")}>Scan again</button>}
              {s.lastContactAt && !s.outcome && <button className="btn sm" onClick={() => post(`/api/owner-scans/${s.id}/outcome`, { outcome: "replied" }, "Marked as replied")}>They replied</button>}
              {s.lastContactAt && s.outcome !== "paid" && <button className="btn sm" onClick={() => post(`/api/owner-scans/${s.id}/outcome`, { outcome: "paid" }, "Well done! Marked as paid")}>They paid</button>}
              {s.lastContactAt && s.outcome !== "no" && s.outcome !== "paid" && <button className="btn sm" onClick={() => post(`/api/owner-scans/${s.id}/outcome`, { outcome: "no" }, "Marked as not interested")}>Not interested</button>}
              {s.outcome && <button className="btn sm" onClick={() => post(`/api/owner-scans/${s.id}/outcome`, { outcome: null }, "Undone")}>Undo</button>}
              <button className="btn sm" onClick={async () => { await run(() => api("DELETE", `/api/owner-scans/${s.id}`), "Removed"); reload(); }}>Remove</button>
            </div>
            {s.status === "failed" && <span className="xs" style={{ color: C.dim }}>{s.error}</span>}
            {open?.id === s.id && open.what === "problems" && (
              <div style={{ display: "grid", gap: 4 }}>
                {s.problems.length === 0 && <span className="small">No problems found.</span>}
                {s.problems.map((p, i) => <span key={i} className="small"><Tag kind={p.level === "critical" ? "bad" : p.level === "important" ? "warn" : "dim"}>{p.level}</Tag> {p.title}{p.advice && <span style={{ color: C.dim }}> · {p.advice}</span>}</span>)}
              </div>
            )}
            {open?.id === s.id && open.what === "send" && (
              <div style={{ display: "grid", gap: 6 }}>
                <textarea className="input" rows={10} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} aria-label="Message to the owner" style={{ width: "100%", height: "auto" }} />
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input className="input" inputMode="tel" placeholder="Their WhatsApp number" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} style={{ flex: "1 1 180px" }} />
                  <a className="btn sm primary" target="_blank" rel="noreferrer" href={`https://wa.me/${draft.phone.replace(/\D/g, "").replace(/^0/, "234")}?text=${encodeURIComponent(draft.text)}`} onClick={() => contacted(s)}>Send on WhatsApp</a>
                  <button className="btn sm" onClick={() => navigator.clipboard.writeText(draft.text).then(() => toast("Copied"))}>Copy</button>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input className="input" type="email" placeholder="Their email address" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} style={{ flex: "1 1 180px" }} />
                  <button className="btn sm primary" disabled={!draft.email.includes("@")} onClick={async () => {
                    if (await run(() => api("POST", "/api/outreach/email", { to: draft.email.trim(), subject: `Your website ${s.domain}`, body: draft.text, domain: s.domain }), `Emailed to ${draft.email.trim()}`)) { await contacted(s); onEmailed?.(); }
                  }}>Send email</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}
