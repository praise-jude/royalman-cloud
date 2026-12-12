"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { COMPANY } from "@/lib/company";
import { ServiceOrderForm } from "@/components/service-order";
import { type ServicePackage } from "@/lib/services";

type Issue = { code: string; level: "critical" | "important" | "minor"; area: string; locked?: boolean; title?: string; description?: string; advice?: string | null };
type Result = { score: number; summary?: string; issues: Issue[]; counts: { critical: number; important: number; minor: number }; areas: Record<string, number>; facts: Record<string, unknown> };
type Kind = "email" | "api" | "security" | "speed";
type Check = { id: string; kind: Kind; target: string; score: number; result: Result; locked: boolean; fix: ServicePackage | null; lead: boolean };

const TOOLS = {
  email: { name: "Email Doctor", icon: "✉️", placeholder: "yourbusiness.com.ng", label: "Your domain name", button: "Check my email", blurb: "Will your business email arrive, or land in spam? We check receiving, sending trust (SPF, DKIM, DMARC) and protection." },
  api: { name: "API Doctor", icon: "🔌", placeholder: "https://api.yourbusiness.com/v1/products", label: "An API address", button: "Check my API", blurb: "Is your API up, fast, answering properly and safe? We call it like your app would, read-only, and report what's wrong." },
  security: { name: "WebGuard", icon: "🛡️", placeholder: "yourbusiness.com.ng", label: "Your website address", button: "Check my security", blurb: "Has your website been hacked, or could it be? We check encryption, protection settings, what it gives away and signs of a break-in." },
  speed: { name: "Speed Booster", icon: "⚡", placeholder: "yourbusiness.com.ng", label: "Your website address", button: "Test my speed", blurb: "How long does your website take to open on a phone? We weigh the page, time the server and list what slows it down." },
} as const;
const OTHERS: [string, string, string, string, string][] = [
  ["🔎", "SEO & Google Visibility Doctor", "Why Google isn't showing you, with every problem listed and fixed.", "/seo-scan", "Free scan"],
  ["🩺", "AI Website Doctor", "Watches your website every day and repairs common problems.", "/website-doctor", "Protect my site"],
  ["📱", "App Doctor (mobile)", "A health check for your app's store page, privacy policy and the server behind it. Coming soon.", "wa", "Ask us"],
];
const LEVEL: Record<string, [string, string]> = { critical: ["Critical", "bad"], important: ["Important", "warn"], minor: ["Minor", "gold"] };
const colour = (n: number) => (n >= 80 ? "var(--ok)" : n >= 50 ? "var(--warn)" : "var(--bad)");
const verdict = (n: number) => (n >= 90 ? "Excellent — keep it up" : n >= 80 ? "Good, with a few things to fix" : n >= 50 ? "Needs work — this is costing you" : "Poor — needs fixing now");

function Ring({ score }: { score: number }) {
  const r = 52, c = 2 * Math.PI * r;
  return (
    <svg width="140" height="140" viewBox="0 0 140 140" role="img" aria-label={`Score ${score} out of 100`}>
      <circle cx="70" cy="70" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="12" />
      <circle cx="70" cy="70" r={r} fill="none" stroke={colour(score)} strokeWidth="12" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} transform="rotate(-90 70 70)" />
      <text x="70" y="70" textAnchor="middle" fontSize="38" fontWeight="800" fill="var(--text)" dominantBaseline="central">{score}</text>
      <text x="70" y="102" textAnchor="middle" fontSize="12" fill="var(--muted)">/100</text>
    </svg>
  );
}

// The address is read on the server (page.tsx), so the whole page is in the HTML that Google receives.
export function Centre({ id, secret: key, asked }: { id: string | null; secret: string | null; asked: string | null }) {
  const router = useRouter();
  const [tool, setTool] = useState<Kind>(asked && asked in TOOLS ? (asked as Kind) : "email");
  const [target, setTarget] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const [check, setCheck] = useState<Check | null>(null), [filter, setFilter] = useState("all"), [paying, setPaying] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const [lead, setLead] = useState({ name: "", email: "", phone: "" }), [sent, setSent] = useState(false), [leadErr, setLeadErr] = useState("");

  useEffect(() => {
    if (!id) { setCheck(null); return; }
    let stop = false;
    api<Check>("GET", `/api/public/doctor-check/${id}${key ? `?key=${encodeURIComponent(key)}` : ""}`)
      .then((c) => { if (!stop) { setCheck(c); setSent(c.lead); setTool(c.kind); } })
      .catch((e) => { if (!stop) setErr(e.message); });
    return () => { stop = true; };
  }, [id, key]);

  const run = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { const r = await api<{ id: string }>("POST", "/api/public/doctor-check", { kind: tool, target }); router.push(`/support-centre?id=${r.id}`, { scroll: false }); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  const sendLead = async (e: React.FormEvent) => {
    e.preventDefault(); setLeadErr("");
    try { await api("POST", `/api/public/doctor-check/${id}/lead`, { name: lead.name, email: lead.email, phone: lead.phone || undefined }); setSent(true); }
    catch (x: any) { setLeadErr(x.message); }
  };

  const res = check?.result, T = TOOLS[tool];
  const list = res ? res.issues.filter((i) => filter === "all" || i.level === filter) : [];
  const wa = `${COMPANY.whatsappHref}?text=${encodeURIComponent(check && res ? `Hello Royalman Cloud, I ran the ${TOOLS[check.kind].name} on ${check.target} (score ${res.score}/100). Please help me fix it.` : "Hello Royalman Cloud, I need help with my website, email or app.")}`;

  return (
    <div className="wrap section stack" style={{ gap: 28 }}>
      <div className="stack" style={{ gap: 12, maxWidth: 820 }}>
        <span className="tag gold" style={{ alignSelf: "flex-start" }}>Digital Support Centre</span>
        <h1 style={{ fontSize: "clamp(32px, 6vw, 52px)", lineHeight: 1.05, margin: 0 }}>We find it. We fix it. <span style={{ color: "var(--gold)" }}>We keep it running.</span></h1>
        <p className="soft" style={{ fontSize: 18, margin: 0 }}>Your complete support centre for websites, business email, mobile apps and APIs. Run a free check, see your score, and our team fixes what's wrong.</p>
      </div>

      <div className="grid" style={{ gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))" }}>
        {(Object.keys(TOOLS) as Kind[]).map((k) => (
          <button key={k} className="card stack" style={{ gap: 6, textAlign: "left", cursor: "pointer", borderColor: tool === k ? "var(--gold)" : undefined }} onClick={() => { setTool(k); if (id) router.push(`/support-centre?tool=${k}`, { scroll: false }); box.current?.scrollIntoView({ behavior: "smooth", block: "center" }); box.current?.focus({ preventScroll: true }); }}>
            <span style={{ fontSize: 26 }}>{TOOLS[k].icon}</span><b>{TOOLS[k].name}</b><span className="soft small">{TOOLS[k].blurb}</span><span className="tag gold" style={{ alignSelf: "flex-start" }}>Free check →</span>
          </button>
        ))}
        {OTHERS.map(([icon, name, text, href, cta]) => (
          <div key={name} className="card stack" style={{ gap: 6 }}>
            <span style={{ fontSize: 26 }}>{icon}</span><b>{name}</b><span className="soft small">{text}</span>
            {href === "wa" ? <a className="btn sm" href={`${COMPANY.whatsappHref}?text=${encodeURIComponent("Hello Royalman Cloud, I'd like the App Doctor for my mobile app.")}`} target="_blank" rel="noopener noreferrer" style={{ alignSelf: "flex-start" }}>{cta}</a>
              : <Link className="btn sm" href={href} style={{ alignSelf: "flex-start" }}>{cta}</Link>}
          </div>
        ))}
      </div>

      <div className="card stack" style={{ gap: 10, maxWidth: 820 }}>
        <b style={{ fontSize: 18 }}>{T.icon} {T.name}</b>
        <span className="soft small">{T.blurb}</span>
        <form onSubmit={run} className="row" style={{ gap: 10 }}>
          <input ref={box} className="input" required value={target} onChange={(e) => setTarget(e.target.value)} placeholder={T.placeholder} aria-label={T.label} inputMode="url" style={{ flex: "1 1 260px", height: 50, fontSize: 16 }} />
          <button className="btn primary" disabled={busy} style={{ height: 50, padding: "0 22px", fontSize: 16 }}>{busy ? "Checking…" : `${T.button} →`}</button>
        </form>
        {err && <div className="banner warn">{err}</div>}
      </div>

      {res && check && <>
        <div className="card" style={{ display: "flex", flexWrap: "wrap", gap: 24, alignItems: "center" }}>
          <Ring score={res.score} />
          <div className="stack" style={{ gap: 8, flex: "1 1 260px", minWidth: 0 }}>
            <span className="small muted">{TOOLS[check.kind].name} result for</span>
            <h2 style={{ margin: 0, fontSize: 26, overflowWrap: "anywhere" }}>{check.target}</h2>
            <b style={{ color: colour(res.score) }}>{verdict(res.score)}</b>
            {res.summary && <span className="soft small">{res.summary}</span>}
            <div className="row" style={{ gap: 8 }}>{(["critical", "important", "minor"] as const).map((l) => <span key={l} className={`tag ${LEVEL[l][1]}`}>{res.counts[l]} {LEVEL[l][0]}</span>)}</div>
          </div>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 10, flex: "1 1 320px" }}>
            {Object.entries(res.areas).map(([a, n]) => <div key={a} className="card stack" style={{ gap: 2, padding: 12 }}><span className="xs muted">{a}</span><b style={{ fontSize: 22, color: colour(n) }}>{n}</b></div>)}
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
          <div className="stack" style={{ gap: 12, flex: "999 1 480px", minWidth: 0 }}>
            <div className="row" style={{ gap: 6 }}>
              {[["all", `All (${res.issues.length})`], ["critical", `Critical (${res.counts.critical})`], ["important", `Important (${res.counts.important})`], ["minor", `Minor (${res.counts.minor})`]].map(([k, l]) => (
                <button key={k} className={`btn${filter === k ? " primary" : ""}`} style={{ height: 34 }} onClick={() => setFilter(k)}>{l}</button>
              ))}
            </div>
            {res.issues.length === 0 && <div className="card">No problems found. This one is in great shape.</div>}
            {check.locked && res.issues.length > 0 && (
              <div className="card stack" style={{ gap: 6, borderColor: "var(--gold)" }}>
                <b>🔒 We found {res.issues.length} problem{res.issues.length === 1 ? "" : "s"} on {check.target}</b>
                <span className="soft small">Pay to have {res.issues.length === 1 ? "it" : "them"} fixed. The full report opens as soon as your payment is confirmed.</span>
              </div>
            )}
            {list.map((i) => i.locked ? (
              <div key={i.code} className="card stack" style={{ gap: 8 }}>
                <div className="row" style={{ gap: 8 }}><span className={`tag ${LEVEL[i.level][1]}`}>{LEVEL[i.level][0]}</span><span className="xs muted">{i.area}</span></div>
                <b>🔒 {LEVEL[i.level][0]} problem — details locked</b>
                <span aria-hidden="true" style={{ height: 10, width: "85%", borderRadius: 6, background: "var(--surface-2)" }} />
                <span aria-hidden="true" style={{ height: 10, width: "60%", borderRadius: 6, background: "var(--surface-2)" }} />
              </div>
            ) : (
              <div key={i.code} className="card stack" style={{ gap: 6 }}>
                <div className="row" style={{ gap: 8 }}><span className={`tag ${LEVEL[i.level][1]}`}>{LEVEL[i.level][0]}</span><span className="xs muted">{i.area}</span></div>
                <b>{i.title}</b>
                <span className="soft small">{i.description}</span>
                {i.advice && <span className="small"><b>How to fix:</b> {i.advice}</span>}
              </div>
            ))}
          </div>

          <div className="stack" style={{ gap: 14, flex: "1 1 300px", minWidth: 0, position: "sticky", top: 16 }}>
            <div className="card stack" style={{ gap: 10 }}>
              <b style={{ fontSize: 18 }}>Want us to fix it for you?</b>
              <span className="soft small">Our team fixes these problems and keeps an eye on them.{check.fix ? "" : " Leave your details and we'll contact you with a plan and a price."}</span>
              {check.fix && (paying
                ? <ServiceOrderForm pkg={check.fix} defaultDomain={check.target.split("/")[0].replace(/^www\./, "")} onDone={() => setPaying(false)} />
                : <button className="btn primary" onClick={() => setPaying(true)}>Pay to fix — ₦{(Number(check.fix.price) / 100).toLocaleString("en-NG")}</button>)}
              {check.fix && <Link className="small" href="/cart">Go to cart and pay →</Link>}
              {sent ? <div className="banner">Thank you. We&apos;ve got your details and will contact you shortly.</div> : (
                <form className="stack" style={{ gap: 8 }} onSubmit={sendLead}>
                  <input className="input" required minLength={2} placeholder="Your name" value={lead.name} onChange={(e) => setLead({ ...lead, name: e.target.value })} />
                  <input className="input" required type="email" placeholder="Email" value={lead.email} onChange={(e) => setLead({ ...lead, email: e.target.value })} />
                  <input className="input" inputMode="tel" placeholder="WhatsApp number (optional)" value={lead.phone} onChange={(e) => setLead({ ...lead, phone: e.target.value })} />
                  <button className="btn primary">Fix it for me</button>
                  {leadErr && <span className="small" style={{ color: "var(--bad)" }}>{leadErr}</span>}
                </form>
              )}
              {(check.kind === "security" || check.kind === "speed") && <span className="small soft">Hosted with us? <Link href="/account/doctor">Repair it in your account →</Link><br />Hosted elsewhere? <Link href="/hosting">Move to Royalman hosting</Link> and many problems can be repaired automatically.</span>}
              <a className="btn" href={wa} target="_blank" rel="noopener noreferrer">Or chat on WhatsApp</a>
            </div>
          </div>
        </div>
      </>}
    </div>
  );
}
