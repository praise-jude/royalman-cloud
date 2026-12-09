"use client";
import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { COMPANY } from "@/lib/company";
import { ServiceOrderForm } from "@/components/service-order";
import { type ServicePackage } from "@/lib/services";

type Issue = { code: string; level: "critical" | "important" | "minor"; area: string; locked?: boolean; title?: string; description?: string; advice?: string | null };
type Result = { score: number; status: string; issues: Issue[]; counts: { critical: number; important: number; minor: number }; areas: Record<string, number>;
  facts: { responseMs: number | null; weight: { grade: string; bytes: number; seconds: number } | null; sslDaysLeft: number | null } };
type Scan = { id: string; domain: string; status: "running" | "done" | "failed"; score: number | null; result: Result | null; error: string | null; lead: boolean; locked: boolean; fix: ServicePackage | null };

const LEVEL: Record<string, [string, string]> = { critical: ["Critical", "bad"], important: ["Important", "warn"], minor: ["Minor", "gold"] };
const colour = (n: number) => (n >= 80 ? "var(--ok)" : n >= 50 ? "var(--warn)" : "var(--bad)");
const verdict = (n: number) => (n >= 90 ? "Excellent — keep it up" : n >= 80 ? "Good, with a few things to fix" : n >= 50 ? "Needs work — you're losing visitors" : "Poor — Google struggles to show this website");
const STEPS = ["Finding the website", "Checking it answers and how fast", "Checking the security certificate", "Reading the page the way Google does", "Testing links and pictures", "Working out your score"];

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

function Scanner() {
  const params = useSearchParams(), router = useRouter();
  const [url, setUrl] = useState(""), [scan, setScan] = useState<Scan | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0), [filter, setFilter] = useState<string>("all");
  const [lead, setLead] = useState({ name: "", email: "", phone: "" }), [sent, setSent] = useState(false), [leadErr, setLeadErr] = useState("");
  const [paying, setPaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = params.get("id"), key = params.get("key");

  useEffect(() => {
    if (!id) { setScan(null); return; }
    let stop = false, n = 0;
    const poll = async () => {
      try {
        const s = await api<Scan>("GET", `/api/public/seo-scan/${id}${key ? `?key=${encodeURIComponent(key)}` : ""}`);
        if (stop) return;
        setScan(s); setSent(s.lead);
        if (s.status === "running" && n++ < 120) { setStep((x) => Math.min(STEPS.length - 1, x + (n % 3 === 0 ? 1 : 0))); timer.current = setTimeout(poll, 2000); }
      } catch (e: any) { if (!stop) setErr(e.message); }
    };
    setStep(0); poll();
    return () => { stop = true; if (timer.current) clearTimeout(timer.current); };
  }, [id, key]);

  const start = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { const r = await api<{ id: string }>("POST", "/api/public/seo-scan", { url }); router.push(`/seo-scan?id=${r.id}`, { scroll: false }); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  const sendLead = async (e: React.FormEvent) => {
    e.preventDefault(); setLeadErr("");
    try { await api("POST", `/api/public/seo-scan/${id}/lead`, { name: lead.name, email: lead.email, phone: lead.phone || undefined }); setSent(true); }
    catch (x: any) { setLeadErr(x.message); }
  };

  const res = scan?.status === "done" ? scan.result : null;
  const list = res ? res.issues.filter((i) => filter === "all" || i.level === filter) : [];
  const wa = res && scan ? `${COMPANY.whatsappHref}?text=${encodeURIComponent(`Hello Royalman Cloud, I scanned ${scan.domain} (score ${res.score}/100). Please help me fix it.`)}` : COMPANY.whatsappHref;

  return (
    <div className="wrap section stack" style={{ gap: 26 }}>
      <div className="stack" style={{ gap: 12, maxWidth: 760 }}>
        <span className="tag gold" style={{ alignSelf: "flex-start" }}>Free · no sign-up</span>
        <h1 style={{ fontSize: "clamp(32px, 6vw, 52px)", lineHeight: 1.05, margin: 0 }}>Is your website showing up on <span style={{ color: "var(--gold)" }}>Google?</span></h1>
        <p className="soft" style={{ fontSize: 18, margin: 0 }}>Scan your website free and see what&apos;s holding you back from getting more customers: a score out of 100, and how many problems you have, from critical to minor. We fix them for you.</p>
        <form onSubmit={start} className="row" style={{ gap: 10, marginTop: 6 }}>
          <input className="input" required inputMode="url" autoComplete="url" placeholder="yourbusiness.com.ng" value={url} onChange={(e) => setUrl(e.target.value)} style={{ flex: "1 1 260px", height: 50, fontSize: 16 }} aria-label="Your website address" />
          <button className="btn primary" disabled={busy} style={{ height: 50, padding: "0 22px", fontSize: 16 }}>{busy ? "Starting…" : "Scan my website free →"}</button>
        </form>
        {err && <div className="banner warn">{err}</div>}
      </div>

      {scan?.status === "running" && (
        <div className="card stack" style={{ gap: 10, maxWidth: 760 }} aria-live="polite">
          <b>Scanning {scan.domain}… <span className="muted small">(about a minute)</span></b>
          {STEPS.map((s, i) => <span key={s} className="small" style={{ color: i < step ? "var(--ok)" : i === step ? "var(--text)" : "var(--muted)" }}>{i < step ? "✓" : i === step ? "●" : "○"} {s}</span>)}
        </div>
      )}
      {scan?.status === "failed" && <div className="banner warn" style={{ maxWidth: 760 }}>We couldn&apos;t finish checking {scan.domain}: {scan.error}. Check the address and try again.</div>}

      {res && scan && <>
        <div className="card" style={{ display: "flex", flexWrap: "wrap", gap: 24, alignItems: "center" }}>
          <Ring score={res.score} />
          <div className="stack" style={{ gap: 8, flex: "1 1 260px", minWidth: 0 }}>
            <span className="small muted">Website health score for</span>
            <h2 style={{ margin: 0, fontSize: 26, overflowWrap: "anywhere" }}>{scan.domain}</h2>
            <b style={{ color: colour(res.score) }}>{verdict(res.score)}</b>
            <div className="row" style={{ gap: 8 }}>
              {(["critical", "important", "minor"] as const).map((l) => <span key={l} className={`tag ${LEVEL[l][1]}`}>{res.counts[l]} {LEVEL[l][0]}</span>)}
            </div>
          </div>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 10, flex: "1 1 320px" }}>
            {Object.entries(res.areas).map(([a, n]) => (
              <div key={a} className="card stack" style={{ gap: 2, padding: 12 }}>
                <span className="xs muted">{a === "Google" ? "Google (SEO)" : a}</span>
                <b style={{ fontSize: 22, color: colour(n) }}>{n}</b>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
          <div className="stack" style={{ gap: 12, flex: "999 1 480px", minWidth: 0 }}>
            <div className="row" style={{ gap: 6 }}>
              {[["all", `All (${res.issues.length})`], ["critical", `Critical (${res.counts.critical})`], ["important", `Important (${res.counts.important})`], ["minor", `Minor (${res.counts.minor})`]].map(([k, l]) => (
                <button key={k} className={`btn${filter === k ? " primary" : ""}`} style={{ height: 34 }} onClick={() => setFilter(k)}>{l}</button>
              ))}
            </div>
            {res.issues.length === 0 && <div className="card">No problems found. Your website is in great shape.</div>}
            {scan.locked && res.issues.length > 0 && (
              <div className="card stack" style={{ gap: 6, borderColor: "var(--gold)" }}>
                <b>🔒 We found {res.issues.length} problem{res.issues.length === 1 ? "" : "s"} on {scan.domain}</b>
                <span className="soft small">Pay to have {res.issues.length === 1 ? "it" : "them"} fixed. The full report opens as soon as your payment is confirmed.</span>
              </div>
            )}
            {list.map((i) => i.locked ? (
              <div key={i.code} className="card stack" style={{ gap: 8 }}>
                <div className="row" style={{ gap: 8 }}><span className={`tag ${LEVEL[i.level][1]}`}>{LEVEL[i.level][0]}</span><span className="xs muted">{i.area === "Google" ? "Google (SEO)" : i.area}</span></div>
                <b>🔒 {LEVEL[i.level][0]} problem — details locked</b>
                <span aria-hidden="true" style={{ height: 10, width: "85%", borderRadius: 6, background: "var(--surface-2)" }} />
                <span aria-hidden="true" style={{ height: 10, width: "60%", borderRadius: 6, background: "var(--surface-2)" }} />
              </div>
            ) : (
              <div key={i.code} className="card stack" style={{ gap: 6 }}>
                <div className="row" style={{ gap: 8 }}><span className={`tag ${LEVEL[i.level][1]}`}>{LEVEL[i.level][0]}</span><span className="xs muted">{i.area === "Google" ? "Google (SEO)" : i.area}</span></div>
                <b>{i.title}</b>
                <span className="soft small">{i.description}</span>
                {i.advice && <span className="small"><b>How to fix:</b> {i.advice}</span>}
              </div>
            ))}
          </div>

          <div className="stack" style={{ gap: 14, flex: "1 1 300px", minWidth: 0, position: "sticky", top: 16 }}>
            <div className="card stack" style={{ gap: 10 }}>
              <b style={{ fontSize: 18 }}>Want us to fix it for you?</b>
              <span className="soft small">Our team fixes these problems, gets your business on Google Maps and keeps the website healthy.{scan.fix ? "" : " Leave your details and we'll contact you with a plan and a price."}</span>
              {scan.fix && (paying
                ? <ServiceOrderForm pkg={scan.fix} defaultDomain={scan.domain.replace(/^www\./, "")} onDone={() => setPaying(false)} />
                : <button className="btn primary" onClick={() => setPaying(true)}>Pay to fix — ₦{(Number(scan.fix.price) / 100).toLocaleString("en-NG")}</button>)}
              {scan.fix && <Link className="small" href="/cart">Go to cart and pay →</Link>}
              {scan.fix && <span className="xs muted">Or leave your details and we&apos;ll contact you first.</span>}
              {sent ? <div className="banner">Thank you. We&apos;ve got your details and will contact you shortly.</div> : (
                <form className="stack" style={{ gap: 8 }} onSubmit={sendLead}>
                  <input className="input" required minLength={2} placeholder="Your name" value={lead.name} onChange={(e) => setLead({ ...lead, name: e.target.value })} />
                  <input className="input" required type="email" placeholder="Email" value={lead.email} onChange={(e) => setLead({ ...lead, email: e.target.value })} />
                  <input className="input" inputMode="tel" placeholder="WhatsApp number (optional)" value={lead.phone} onChange={(e) => setLead({ ...lead, phone: e.target.value })} />
                  <button className="btn primary">Fix my website</button>
                  {leadErr && <span className="small" style={{ color: "var(--bad)" }}>{leadErr}</span>}
                </form>
              )}
              <a className="btn" href={wa} target="_blank" rel="noopener noreferrer">Or chat on WhatsApp</a>
            </div>
            <div className="card stack" style={{ gap: 8 }}>
              <b>Keep it healthy, automatically</b>
              <span className="soft small">The AI Website Doctor checks your website every hour and repairs common problems before customers notice.</span>
              <Link className="btn" href="/website-doctor">See the Website Doctor</Link>
            </div>
          </div>
        </div>
      </>}

      {!scan && (
        <div className="grid g3" style={{ gap: 14 }}>
          {[["Google (SEO)", "Title, description, headings, text, structured data, sitemap and robots.txt: what Google needs to show you."],
            ["Speed and phones", "How fast the page answers and how heavy it is on mobile data, and whether it's set up for phones."],
            ["Security and errors", "The padlock (SSL), security settings, broken links and pictures that don't load."]].map(([t, d]) => (
            <div key={t} className="card stack" style={{ gap: 6 }}><b>{t}</b><span className="soft small">{d}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={<div className="wrap section stack" style={{ gap: 12 }}><h1 style={{ fontSize: "clamp(32px, 6vw, 52px)", lineHeight: 1.05, margin: 0 }}>Is your website showing up on Google?</h1><p className="soft" style={{ fontSize: 18, margin: 0 }}>Scan your website free and see what&apos;s holding you back from getting more customers: a score out of 100, and how many problems you have, from critical to minor. We fix them for you.</p></div>}><Scanner /></Suspense>;
}
