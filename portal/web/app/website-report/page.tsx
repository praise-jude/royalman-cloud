"use client";
import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { COMPANY } from "@/lib/company";
import { ServiceOrderForm } from "@/components/service-order";
import { type ServicePackage } from "@/lib/services";

type Level = "critical" | "important" | "minor";
type Issue = { code: string; level: Level; locked?: boolean; title?: string | null; description?: string | null; advice?: string | null };
type Area = { key: string; label: string; score: number | null; error?: string; counts: Record<Level, number>; issues: Issue[]; locked: boolean; fix: ServicePackage | null; parts?: Record<string, number | null>; vitals?: Vitals };
type Vitals = { field: { lcp: number | null; inp: number | null; cls: number | null; passed: boolean | null } | null; lab: { score: number | null; lcp: number | null; cls: number | null; tbt: number | null } | null; url?: string };
type Report = { id: string; domain: string; status: "running" | "done" | "failed"; score: number | null; error: string | null; lead: boolean; access?: "full" | "details" | "locked"; createdAt?: string;
  result: { score: number; counts: Record<Level, number>; areas: Area[]; priorities: string[] } | null; history?: { at: string; score: number }[] };
const PART: Record<string, string> = { google: "Google", mobile: "Mobile", health: "Website health", images: "Images & sharing", local: "Local SEO", aeo: "AEO (answers)", geo: "GEO (AI recommendations)" };
// How the score is worked out (the same words as in the PDF: METHOD in the API's website-report.js).
const METHOD = [
  "Each area starts at 100 and loses points for every problem a real check found: more for critical problems, fewer for minor ones.",
  "The website score is the average of the areas that could be checked. An area we couldn't check is left out of the average and says why; it never counts as passed.",
  "Speed also uses Google PageSpeed when Google can test the page: real visitors' Core Web Vitals (if Google has enough of them) and a test load on a phone. Only numbers Google measured are shown.",
  "We look at the home page the way Google, AI assistants and a visitor's phone do, plus robots.txt, the sitemap, llms.txt, the security certificate and the links on the page. Nothing on the website is changed.",
  "AEO (answers): questions and answers, text that AI can read without JavaScript, and signs the page is current. GEO (AI recommendations): whether AI tools may read the website, business details in schema, contact details, an About page and llms.txt.",
  "A good score can't promise a place on Google or in AI answers; it means nothing we checked stands in the way.",
];

const LEVEL: Record<Level, [string, string]> = { critical: ["Critical", "bad"], important: ["Important", "warn"], minor: ["Minor", "gold"] };
const colour = (n: number) => (n >= 80 ? "var(--ok)" : n >= 50 ? "var(--warn)" : "var(--bad)");
const verdict = (n: number) => (n >= 90 ? "Excellent: keep it up" : n >= 80 ? "Good, with a few things to fix" : n >= 50 ? "Needs work: you're losing customers" : "Poor: customers and Google struggle with this website");
const naira = (k: number) => `₦${(Number(k) / 100).toLocaleString("en-NG")}`;
const STEPS = ["Finding the website", "Reading it the way Google does", "Checking links, pictures and phones", "Asking whether AI assistants can read it", "Checking data protection (NDPA)", "Checking security settings and the padlock", "Timing how fast it loads", "Checking it works for blind and disabled visitors", "Working out your score"];

function Ring({ score, size = 140 }: { score: number; size?: number }) {
  const r = 52, c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox="0 0 140 140" role="img" aria-label={`Score ${score} out of 100`}>
      <circle cx="70" cy="70" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="12" />
      <circle cx="70" cy="70" r={r} fill="none" stroke={colour(score)} strokeWidth="12" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} transform="rotate(-90 70 70)" />
      <text x="70" y="70" textAnchor="middle" fontSize="38" fontWeight="800" fill="var(--text)" dominantBaseline="central">{score}</text>
      <text x="70" y="102" textAnchor="middle" fontSize="12" fill="var(--muted)">/100</text>
    </svg>
  );
}

function ReportPage() {
  const params = useSearchParams(), router = useRouter();
  const [url, setUrl] = useState(""), [rep, setRep] = useState<Report | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0), [paying, setPaying] = useState<string | null>(null);
  const [lead, setLead] = useState({ name: "", email: "", phone: "" }), [sent, setSent] = useState(false), [leadErr, setLeadErr] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = params.get("id"), key = params.get("key");
  // A badge on someone's website links here with ?domain=: the address is filled in, ready to check.
  useEffect(() => { const d = params.get("domain"); if (d) setUrl((u) => u || d); }, [params]);

  useEffect(() => {
    if (!id) { setRep(null); return; }
    let stop = false, n = 0;
    const poll = async () => {
      try {
        const r = await api<Report>("GET", `/api/public/website-check/${id}${key ? `?key=${encodeURIComponent(key)}` : ""}`);
        if (stop) return;
        setRep(r); setSent(r.lead && r.access !== "locked");
        if (r.status === "running" && n++ < 120) { setStep((x) => Math.min(STEPS.length - 1, x + (n % 3 === 0 ? 1 : 0))); timer.current = setTimeout(poll, 2500); }
      } catch (e: any) { if (!stop) setErr(e.message); }
    };
    setStep(0); poll();
    return () => { stop = true; if (timer.current) clearTimeout(timer.current); };
  }, [id, key]);

  const start = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { const r = await api<{ id: string }>("POST", "/api/public/website-check", { url }); router.push(`/website-report?id=${r.id}`, { scroll: false }); }
    catch (x: any) {
      const at = x?.body?.retryAt ? when(x.body.retryAt, false) : "";
      setErr(`${x.message}${at ? ` You can check again after ${at}.` : ""}${rep?.status === "done" ? ` The report below is the earlier one, checked ${when(rep.createdAt)}.` : ""}`);
    } finally { setBusy(false); }
  };
  const sendLead = async (e: React.FormEvent) => {
    e.preventDefault(); setLeadErr("");
    try {
      const r = await api<{ key?: string }>("POST", `/api/public/website-check/${id}/lead`, { name: lead.name, email: lead.email, phone: lead.phone || undefined });
      setSent(true);
      if (r.key && !key) router.replace(`/website-report?id=${id}&key=${encodeURIComponent(r.key)}`, { scroll: false }); // opens the problems
    } catch (x: any) { setLeadErr(x.message); }
  };
  const leadForm = (label: string) => (
    <form className="stack" style={{ gap: 8 }} onSubmit={sendLead}>
      <input className="input" required minLength={2} placeholder="Your name" autoComplete="name" value={lead.name} onChange={(e) => setLead({ ...lead, name: e.target.value })} />
      <input className="input" required type="email" placeholder="Email" autoComplete="email" value={lead.email} onChange={(e) => setLead({ ...lead, email: e.target.value })} />
      <input className="input" inputMode="tel" placeholder="WhatsApp number (optional)" autoComplete="tel" value={lead.phone} onChange={(e) => setLead({ ...lead, phone: e.target.value })} />
      <button className="btn primary">{label}</button>
      {leadErr && <span className="small" style={{ color: "var(--bad)" }}>{leadErr}</span>}
    </form>
  );

  const res = rep?.status === "done" ? rep.result : null;
  const wa = res && rep ? `${COMPANY.whatsappHref}?text=${encodeURIComponent(`Hello Royalman Cloud, I checked ${rep.domain} (website score ${res.score}/100). Please help me fix it.`)}` : COMPANY.whatsappHref;
  const byKey = (k: string) => res?.areas.find((a) => a.key === k);
  const lockedCount = res ? res.areas.filter((a) => a.locked).reduce((s, a) => s + a.issues.length, 0) : 0;

  return (
    <div className="wrap section stack" style={{ gap: 26 }}>
      <div className="stack" style={{ gap: 12, maxWidth: 780 }}>
        <span className="tag gold" style={{ alignSelf: "flex-start" }}>Free · no sign-up · read-only</span>
        <h1 style={{ fontSize: "clamp(32px, 6vw, 52px)", lineHeight: 1.05, margin: 0 }}>Your whole website, <span style={{ color: "var(--gold)" }}>checked in one go</span></h1>
        <p className="soft" style={{ fontSize: 18, margin: 0 }}>Google (SEO), AI answers, security, speed, data protection and accessibility: one score out of 100, what is wrong in each area, and what to fix first. We only look at your website; nothing on it is changed.</p>
        <form onSubmit={start} className="row" style={{ gap: 10, marginTop: 6 }}>
          <input className="input" required inputMode="url" autoComplete="url" placeholder="yourbusiness.com.ng" value={url} onChange={(e) => setUrl(e.target.value)} style={{ flex: "1 1 260px", height: 50, fontSize: 16 }} aria-label="Your website address" />
          <button className="btn primary" disabled={busy} style={{ height: 50, padding: "0 22px", fontSize: 16 }}>{busy ? "Starting…" : "Check my website free →"}</button>
        </form>
        {err && <div className="banner warn">{err}</div>}
      </div>

      {rep?.status === "running" && (
        <div className="card stack" style={{ gap: 10, maxWidth: 780 }} aria-live="polite">
          <b>Checking {rep.domain}… <span className="muted small">(one to two minutes)</span></b>
          {STEPS.map((s, i) => <span key={s} className="small" style={{ color: i < step ? "var(--ok)" : i === step ? "var(--text)" : "var(--muted)" }}>{i < step ? "✓" : i === step ? "●" : "○"} {s}</span>)}
          {step === STEPS.length - 1 && <span className="xs muted">Big websites with many pages and pictures take up to four minutes. You can leave this page open — the report appears here by itself.</span>}
        </div>
      )}
      {rep?.status === "failed" && <div className="banner warn" style={{ maxWidth: 780 }}>We couldn&apos;t finish checking {rep.domain}: {rep.error}. Check the address and try again.</div>}

      {res && rep && <>
        <div className="card" style={{ display: "flex", flexWrap: "wrap", gap: 24, alignItems: "center" }}>
          <Ring score={res.score} />
          <div className="stack" style={{ gap: 8, flex: "1 1 260px", minWidth: 0 }}>
            <span className="small muted">Website score for</span>
            <h2 style={{ margin: 0, fontSize: 26, overflowWrap: "anywhere" }}>{rep.domain}</h2>
            {rep.createdAt && <span className="small muted">Checked {when(rep.createdAt)}</span>}
            <b style={{ color: colour(res.score) }}>{verdict(res.score)}</b>
            <div className="row" style={{ gap: 8 }}>{(["critical", "important", "minor"] as const).map((l) => <span key={l} className={`tag ${LEVEL[l][1]}`}>{res.counts[l]} {LEVEL[l][0]}</span>)}</div>
            {!!rep.history?.length && <span className="small soft">Earlier: {rep.history.slice(0, 3).map((h) => `${h.score} on ${when(h.at)}`).join(" · ")}{rep.history[0].score !== res.score ? ` (${res.score > rep.history[0].score ? "up" : "down"} ${Math.abs(res.score - rep.history[0].score)} since the last check)` : ""}</span>}
            <a className="btn sm" style={{ alignSelf: "flex-start" }} href={`/api/public/website-check/${rep.id}/pdf${key ? `?key=${encodeURIComponent(key)}` : ""}`} download>Download PDF report</a>
          </div>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10, flex: "1 1 360px" }}>
            {res.areas.map((a) => (
              <a key={a.key} href={`#area-${a.key}`} className="card stack" style={{ gap: 2, padding: 12, textDecoration: "none", color: "inherit" }}>
                <span className="xs muted">{a.label}</span>
                <b style={{ fontSize: 22, color: a.score == null ? "var(--muted)" : colour(a.score) }}>{a.score ?? "—"}</b>
              </a>
            ))}
          </div>
        </div>

        {res.priorities.length > 0 && (
          <div className="card stack" style={{ gap: 8 }}>
            <b>What to fix first</b>
            <ol style={{ margin: 0, paddingLeft: 20 }} className="small">
              {res.priorities.map((k) => { const a = byKey(k)!; return <li key={k}><a href={`#area-${k}`}>{a.label}</a>: {a.counts.critical ? `${a.counts.critical} critical, ` : ""}{a.counts.important} important, {a.counts.minor} minor (score {a.score})</li>; })}
            </ol>
          </div>
        )}

        {lockedCount > 0 && !sent && (
          <div className="card stack" style={{ gap: 8, borderColor: "var(--gold)", maxWidth: 780 }}>
            <b>🔒 See all {lockedCount} problem{lockedCount === 1 ? "" : "s"} on {rep.domain}, free</b>
            <span className="soft small">Enter your name and email and the report opens below, in the PDF too. We&apos;ll also email you what to fix first (two short emails, each with a stop link). Step-by-step fixes come with each fix, or our team does it all for you.</span>
            {leadForm(`Show me the ${lockedCount === 1 ? "problem" : "problems"}`)}
          </div>
        )}
        {rep.access === "details" && <div className="banner" style={{ maxWidth: 780 }}>🔓 Here is every problem we found. The step-by-step fixes come with the fix for each area, or our team does it all for you.</div>}

        <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
          <div className="stack" style={{ gap: 14, flex: "999 1 480px", minWidth: 0 }}>
            {res.areas.map((a) => (
              <div key={a.key} id={`area-${a.key}`} className="card stack" style={{ gap: 10, scrollMarginTop: 90 }}>
                <div className="row between" style={{ gap: 10, flexWrap: "wrap" }}>
                  <div className="row" style={{ gap: 12 }}>
                    {a.score != null && <Ring score={a.score} size={64} />}
                    <div className="stack" style={{ gap: 4 }}>
                      <b style={{ fontSize: 18 }}>{a.label}</b>
                      {a.score == null ? <span className="small muted">Not checked: {a.error}</span>
                        : a.issues.length === 0 ? <span className="small" style={{ color: "var(--ok)" }}>No problems found</span>
                        : <div className="row" style={{ gap: 6 }}>{(["critical", "important", "minor"] as const).filter((l) => a.counts[l]).map((l) => <span key={l} className={`tag ${LEVEL[l][1]}`}>{a.counts[l]} {LEVEL[l][0]}</span>)}</div>}
                      {a.vitals && <VitalsLine v={a.vitals} />}
                      {a.parts && <span className="xs soft">{Object.entries(a.parts).filter(([, v]) => v != null).map(([k, v]) => `${PART[k] ?? k} ${v}`).join(" · ")}</span>}
                    </div>
                  </div>
                  {a.fix && paying !== a.key && <button className="btn primary" onClick={() => setPaying(a.key)}>Fix it for me: {naira(a.fix.price)}{a.fix.billing === "monthly" ? "/month" : ""}</button>}
                </div>
                {a.fix && paying === a.key && <ServiceOrderForm pkg={a.fix} defaultDomain={rep.domain.replace(/^www\./, "")} onDone={() => setPaying(null)} onCancel={() => setPaying(null)} />}
                {a.locked && a.issues.length > 0 ? (
                  <span className="soft small">🔒 The {a.issues.length} problem{a.issues.length === 1 ? "" : "s"} and how to fix {a.issues.length === 1 ? "it" : "them"} open once you order the fix{a.fix ? ` (${a.fix.name})` : ""}. To see what they are free, enter your name and email above.</span>
                ) : a.issues.map((i) => (
                  <div key={i.code} className="stack" style={{ gap: 4, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                    <div className="row" style={{ gap: 8 }}><span className={`tag ${LEVEL[i.level][1]}`}>{LEVEL[i.level][0]}</span><b>{i.title}</b></div>
                    {i.description && <span className="soft small">{i.description}</span>}
                    {i.advice && <span className="small"><b>How to fix:</b> {i.advice}</span>}
                  </div>
                ))}
              </div>
            ))}
          </div>

          <div className="stack" style={{ gap: 14, flex: "1 1 300px", minWidth: 0, position: "sticky", top: 16 }}>
            <div className="card stack" style={{ gap: 10 }}>
              <b style={{ fontSize: 18 }}>Want us to fix everything?</b>
              <span className="soft small">Leave your details and our team will go through this report with you and give you one plan and one price. Or press &quot;Fix it for me&quot; on any area.</span>
              {sent ? <div className="banner">Thank you. We&apos;ve got your details and will contact you shortly.</div> : leadForm("Fix my website")}
              <a className="btn" href={wa} target="_blank" rel="noopener noreferrer">Or chat on WhatsApp</a>
              <Link className="small" href="/cart">Go to cart and pay →</Link>
            </div>
            <div className="card stack" style={{ gap: 8 }}>
              <b>Go deeper</b>
              <span className="soft small">This report checks your home page. The <b>in-depth audit</b> checks up to 30 pages one by one, and the <b>competitor report</b> puts your website side by side with up to 3 competitors. ₦5,000 each, ready in your account within the hour.</span>
              <Link className="btn" href="/services#website-audit">In-depth audit</Link>
              <Link className="btn" href="/services#competitor-report">Competitor report</Link>
              <span className="soft small"><b>Website Care</b> runs this check every week, backs up your website and fixes what comes up. <Link href="/services#website-care">See Website Care</Link></span>
            </div>
            {res.score >= 80 && <Badge domain={rep.domain} />}
            <details className="card">
              <summary style={{ fontWeight: 650, cursor: "pointer" }}>How the score works</summary>
              <ul className="small soft" style={{ margin: "8px 0 0", paddingLeft: 18 }}>{METHOD.map((m) => <li key={m}>{m}</li>)}</ul>
            </details>
            <div className="card stack" style={{ gap: 8 }}>
              <b>Keep it healthy, automatically</b>
              <span className="soft small">The AI Website Doctor watches your website around the clock and repairs common problems before customers notice.</span>
              <Link className="btn" href="/website-doctor">See the Website Doctor</Link>
            </div>
          </div>
        </div>
      </>}

      {!rep && (
        <div className="grid" style={{ gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))" }}>
          {[["Google (SEO)", "Title, description, headings, structured data, sitemap, broken links and phones: what Google needs to show you."],
            ["AI answers (GEO & AEO)", "Whether ChatGPT, Perplexity, Gemini and Claude can read your website and recommend your business."],
            ["Security", "The padlock (SSL), security settings, exposed files and what your server reveals about itself."],
            ["Speed", "How fast your pages load on a phone, how heavy they are, and what slows them down."],
            ["Data protection (NDPA)", "Privacy policy, cookie consent and trackers, the way the NDPC's rules describe."],
            ["Accessibility", "Picture descriptions, form labels, zoom and headings: whether blind and disabled visitors can use it."]].map(([t, d]) => (
            <div key={t} className="card stack" style={{ gap: 6 }}><b>{t}</b><span className="soft small">{d}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}

// "25 Dec, 11:09" (or just "11:09" for today when day is false), in the visitor's own time.
const when = (iso?: string, day = true) => {
  if (!iso) return "earlier";
  const d = new Date(iso), t = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return day ? `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${t}` : t;
};

// "Put your score on your website": the badge and the one line to paste.
function Badge({ domain }: { domain: string }) {
  const host = domain.replace(/^www\./, "");
  const code = `<a href="https://royalmancloud.com/website-report?domain=${host}"><img src="https://royalmancloud.com/api/public/website-badge/${host}.svg" alt="Website score checked by Royalman Cloud" height="22"></a>`;
  const [copied, setCopied] = useState(false);
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <b>Show your score on your website</b>
      <span className="soft small">A good score tells customers your website is safe and well kept. Paste this line where you want the badge (the footer is a good place). It always shows your latest score.</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/public/website-badge/${host}.svg`} alt={`Website score for ${host}`} height={22} style={{ alignSelf: "flex-start" }} />
      <textarea className="input" readOnly value={code} rows={3} style={{ fontSize: 12, fontFamily: "monospace" }} aria-label="Badge code to paste" onFocus={(e) => e.target.select()} />
      <button className="btn" type="button" onClick={async () => { await navigator.clipboard?.writeText(code).catch(() => {}); setCopied(true); }}>{copied ? "Copied ✓" : "Copy the code"}</button>
    </div>
  );
}

// Shown while the page starts (and what search engines read first): the same heading and promise as the live page,
// so the page isn't just "Loading…" before its script runs.
function ReportIntro() {
  return (
    <div className="wrap section stack" style={{ gap: 26 }}>
      <div className="stack" style={{ gap: 12, maxWidth: 780 }}>
        <span className="tag gold" style={{ alignSelf: "flex-start" }}>Free · no sign-up · read-only</span>
        <h1 style={{ fontSize: "clamp(32px, 6vw, 52px)", lineHeight: 1.05, margin: 0 }}>Your whole website, <span style={{ color: "var(--gold)" }}>checked in one go</span></h1>
        <p className="soft" style={{ fontSize: 18, margin: 0 }}>Google (SEO), AI answers, security, speed, data protection and accessibility: one score out of 100, what is wrong in each area, and what to fix first. We only look at your website; nothing on it is changed.</p>
        <p className="muted">Loading the checker…</p>
      </div>
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={<ReportIntro />}><ReportPage /></Suspense>;
}

// Core Web Vitals from Google PageSpeed: real visitors when Google has them, and the test load on a phone.
function VitalsLine({ v }: { v: Vitals }) {
  const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  const f = v.field;
  return (
    <span className="xs soft">
      {f ? <>Real visitors: {[f.lcp != null && `LCP ${sec(f.lcp)}`, f.inp != null && `INP ${Math.round(f.inp)} ms`, f.cls != null && `CLS ${f.cls.toFixed(2)}`].filter(Boolean).join(" · ")}{f.passed != null && <b style={{ color: f.passed ? "var(--ok)" : "var(--bad)" }}> {f.passed ? "passes" : "doesn't pass yet"}</b>}</> : "Real visitors: not enough visits for Google to measure yet"}
      {v.lab?.score != null && <><br />Google PageSpeed (phone test{v.url ? ` of ${v.url.replace(/^https:\/\/|\/$/g, "")}` : ""}, best of 2 runs): {v.lab.score}/100{v.lab.lcp != null ? ` · LCP ${sec(v.lab.lcp)}` : ""}</>}
    </span>
  );
}
