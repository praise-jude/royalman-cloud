"use client";
// Account → LeadFinder: apply as a developer, browse released business leads, claim, record progress, get an AI draft.
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Finding = { code: string; title: string; area: string; level: string };
type Lead = { id: string; industry: string; city: string; state: string; country: string; countryName: string; whatsapp?: string | null; score: number; band: string; scoreReasons: { points: number; reason: string }[]; findings: Finding[]; opportunities: string[];
  hasWebsite: boolean; hasEmail: boolean; hasPhone: boolean; exclusive: boolean; releasedAt: string; siteScore: number | null;
  name?: string | null; website?: string | null; email?: string | null; phone?: string | null; maps?: string | null };
type Claim = { claimId: string; status: string; claimedAt: string; expiresAt: string; contactedAt: string | null; contactMethod: string | null; clientResponse: string | null;
  proposedPrice: number | null; finalValue: number | null; project: string | null; notes: string | null; nextFollowUp: string | null; paid: number; lead: Lead;
  emails: null | { sent: number; next: string | null; last: string | null } };
type Plan = { key: string; name: string; price: number; leads: number; emails: number };
type Results = { claimed: number; contacted: number; replies: number; won: number; lost: number; spent: number; revenue: number; replyRate: number | null; winRate: number | null;
  costPerLead: number | null; costPerReply: number | null; costPerWin: number | null; returnOnSpend: number | null };
type Data = {
  alerts?: { telegram: boolean; whatsapp: boolean };
  open: boolean; emailVerified: boolean; skills: Record<string, string>; stages: string[]; countries: Record<string, string>; plans: Plan[];
  reviewLinks: { google: string; trustpilot: string; g2: string };
  plan?: Plan & { leadsUsed: number; emailsUsed: number }; sending?: { ready: boolean; why: string | null }; results?: Results;
  rules: { claimsPerCycle: number; claimDays: number; releaseHours: number; sharedMax: number; freeClaims: number; claimPrice: number };
  nextRelease: string | null;
  developer: null | { status: string; plan: string; planUntil: string | null; planRenew: boolean; skills: string[]; about: string; city: string; state: string; country: string; portfolio: string; note: string | null;
    autopilot: { on: boolean; query: string; daily: number; replyEmail: string; bookingUrl: string; senderName: string }; hubspot: boolean };
  claimsLeft?: number; nextPrice?: number; wallet?: number;
  stats?: { available: number; newThisRelease: number; claimed: number; contacted: number; responded: number; proposals: number; negotiating: number; won: number; lost: number; revenue: number };
  available?: Lead[]; mine?: Claim[];
};

const STAGE: Record<string, [string, string]> = {
  claimed: ["Claimed", "gold"], contacted: ["Contacted", "gold"], responded: ["Responded", "gold"], interested: ["Interested", "ok"], proposal_sent: ["Proposal sent", "ok"],
  negotiating: ["Negotiating", "ok"], won: ["Won", "ok"], lost: ["Lost", "bad"], returned: ["Returned", ""], expired: ["Expired", "bad"],
};
const day = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const bandTag = (score: number) => (score >= 75 ? "ok" : score >= 50 ? "gold" : "");

function Apply({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const d = data.developer;
  const [skills, setSkills] = useState<string[]>(d?.skills ?? []);
  const [f, setF] = useState({ about: d?.about ?? "", city: d?.city ?? "", state: d?.state ?? "", country: d?.country ?? "NG", portfolio: d?.portfolio ?? "" });
  // What the "type your website" preview found, before they signed up.
  useEffect(() => {
    if (d) return;
    try {
      const o = JSON.parse(localStorage.getItem("lf-onboard") ?? "null");
      if (!o) return;
      setSkills((o.skills ?? []).filter((k: string) => k in data.skills));
      setF((x) => ({ ...x, portfolio: o.portfolio ?? "", country: o.country ?? "NG", city: o.city ? o.city.replace(/\b\w/g, (c: string) => c.toUpperCase()) : "" }));
    } catch { /* nothing saved */ }
  }, [d, data.skills]);
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api("POST", "/api/account/leadfinder/apply", { skills, ...f }); toast("Application sent — we'll email you when it's approved"); reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <form className="card stack" style={{ gap: 12 }} onSubmit={send}>
      <h3 style={{ margin: 0, fontSize: 16 }}>{d ? "Update your application" : "Apply as a developer"}</h3>
      {!data.emailVerified && <span className="err">Confirm your account email first.</span>}
      <div className="field">What do you build?
        <div className="row" style={{ gap: 8 }}>{Object.entries(data.skills).map(([k, label]) => (
          <label key={k} className="tag" style={{ cursor: "pointer", height: 30, background: skills.includes(k) ? "var(--gold-tint)" : undefined, color: skills.includes(k) ? "var(--gold)" : undefined }}>
            <input type="checkbox" checked={skills.includes(k)} onChange={() => setSkills(skills.includes(k) ? skills.filter((x) => x !== k) : [...skills, k])} style={{ marginRight: 6 }} />{label}
          </label>
        ))}</div>
      </div>
      <label className="field">About you <span className="hint">What you've built, how long you've done it</span>
        <textarea className="input" style={{ height: 90, padding: 12 }} maxLength={600} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} />
      </label>
      <div className="grid g4">
        <label className="field">Country<select className="input" value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })}>{Object.entries(data.countries).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        <label className="field">City<input className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></label>
        <label className="field">State<input className="input" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })} /></label>
        <label className="field">Portfolio link<input className="input" placeholder="e.g. yoursite.com" value={f.portfolio} onChange={(e) => setF({ ...f, portfolio: e.target.value })} /></label>
      </div>
      <div><button className="btn primary" disabled={busy || !skills.length || !data.emailVerified}>{d ? "Update and send" : "Send application"}</button></div>
    </form>
  );
}

function LeadFacts({ l }: { l: Lead }) {
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="small"><b>Confirmed by our check</b></div>
      <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{l.findings.map((f) => <li key={f.code}>{f.title}</li>)}</ul>
      {!!l.opportunities.length && <div className="small soft"><b>We'd suggest:</b> {l.opportunities.join(" · ")}</div>}
      <details className="xs muted"><summary style={{ cursor: "pointer" }}>Why it scored {l.score}</summary>
        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{l.scoreReasons.map((r, i) => <li key={i}>+{r.points} {r.reason}</li>)}</ul>
      </details>
    </div>
  );
}

function Market({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [min, setMin] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [found, setFound] = useState<null | { understood: string[]; ignored: string[]; ids: string[] }>(null);
  const search = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!q.trim()) { setFound(null); return; }
    try { setFound(await api("GET", `/api/account/leadfinder/search?q=${encodeURIComponent(q)}`)); } catch (x: any) { toast(x.message); }
  };
  const ids = found ? new Set(found.ids) : null;
  const list = (data.available ?? []).filter((l) => l.score >= min && (!ids || ids.has(l.id)));
  const price = data.nextPrice ?? 0;
  const claim = async (l: Lead) => {
    if (price > 0 && !confirm(`Claim this lead for ${ngn(price)} from your wallet?`)) return;
    setBusy(l.id);
    try { await api("POST", `/api/account/leadfinder/leads/${l.id}/claim`); toast("Claimed — the business's details are now in My leads"); reload(); }
    catch (x: any) { toast(x.message); reload(); } finally { setBusy(null); }
  };
  return (
    <div className="stack" style={{ gap: 12 }}>
      <form className="row" onSubmit={search}>
        <input className="input" style={{ flex: 1, minWidth: 240 }} placeholder='Search in plain English, e.g. "law firms in Lekki without SSL, with phone"' value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setFound(null); }} />
        <button className="btn">Search</button>
        <select className="input" style={{ width: 190 }} value={min} onChange={(e) => setMin(Number(e.target.value))}>
          <option value={0}>Any score</option><option value={50}>50+ moderate</option><option value={75}>75+ high potential</option><option value={90}>90+ excellent</option>
        </select>
      </form>
      {found && <div className="row xs" style={{ gap: 6 }}>
        <span className="muted">Understood:</span>{found.understood.length ? found.understood.map((u) => <span key={u} className="tag">{u}</span>) : <span className="muted">nothing yet — try an industry, a city, or a need like SSL or SEO</span>}
        {!!found.ignored.length && <span className="muted">· not used: {found.ignored.join(", ")}</span>}
        <span className="muted">· {found.ids.length} match{found.ids.length === 1 ? "" : "es"}</span>
      </div>}
      <div className="small soft">
        {data.plan && <>{data.plan.name} plan: {Math.max(0, data.plan.leads - data.plan.leadsUsed)} of {data.plan.leads} leads left this month · </>}
        {data.claimsLeft !== 999 && <>{data.claimsLeft} claim{data.claimsLeft === 1 ? "" : "s"} left this release · </>}{price > 0 ? <>next lead costs <b>{ngn(price)}</b> (wallet {ngn(data.wallet ?? 0)} · <Link href="/account/wallet">top up</Link>)</> : <>your next lead is <b>free</b></>}
        {" · "}you see who the business is after claiming.
      </div>
      {!list.length ? <div className="card muted">No leads right now{data.nextRelease ? ` — the next batch comes ${day(data.nextRelease)}` : ""}.</div> : list.map((l) => (
        <div key={l.id} className="card stack" style={{ gap: 10 }}>
          <div className="row between">
            <div className="row" style={{ gap: 8 }}>
              <span className={`tag ${bandTag(l.score)}`}>{l.score} · {l.band}</span>
              <b style={{ textTransform: "capitalize" }}>{l.industry || "Business"}</b><span className="soft small">{[l.city, l.state, l.country !== "NG" ? l.countryName : ""].filter(Boolean).join(", ")}</span>
            </div>
            <div className="row xs muted" style={{ gap: 8 }}>
              <span>{l.hasWebsite ? "Has a website" : "No website"}</span>{l.hasEmail && <span>· email</span>}{l.hasPhone && <span>· phone</span>}<span>· {l.exclusive ? "exclusive" : `shared (up to ${data.rules.sharedMax})`}</span>
            </div>
          </div>
          <LeadFacts l={l} />
          <div><button className="btn primary" disabled={busy === l.id || !data.claimsLeft} onClick={() => claim(l)}>{busy === l.id ? "Claiming…" : price > 0 ? `Claim · ${ngn(price)}` : "Claim free"}</button></div>
        </div>
      ))}
    </div>
  );
}

function ClaimCard({ c, stages, reload, data }: { c: Claim; stages: string[]; reload: () => void; data: Data }) {
  const toast = useToast();
  const l = c.lead;
  const ended = ["returned", "expired"].includes(c.status);
  const [f, setF] = useState({ status: c.status, contactMethod: c.contactMethod ?? "", clientResponse: c.clientResponse ?? "", proposed: c.proposedPrice == null ? "" : String(c.proposedPrice / 100),
    final: c.finalValue == null ? "" : String(c.finalValue / 100), project: c.project ?? "", notes: c.notes ?? "", nextFollowUp: c.nextFollowUp ? String(c.nextFollowUp).slice(0, 10) : "" });
  const [draft, setDraft] = useState<{ kind: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api("PATCH", `/api/account/leadfinder/claims/${c.claimId}`, {
        status: f.status, contactMethod: f.contactMethod || null, clientResponse: f.clientResponse || null, project: f.project || null, notes: f.notes || null, nextFollowUp: f.nextFollowUp || null,
        proposedPriceNaira: f.proposed === "" ? null : Number(f.proposed), finalValueNaira: f.final === "" ? null : Number(f.final),
      });
      toast("Saved"); reload();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const write = async (kind: string) => {
    setBusy(true);
    try { const r = await api<{ text: string }>("POST", `/api/account/leadfinder/claims/${c.claimId}/draft`, { kind }); setDraft({ kind, text: r.text }); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const giveBack = async () => {
    if (!confirm("Give this lead back? Other developers can then claim it, and you can't claim it again.")) return;
    try { await api("POST", `/api/account/leadfinder/claims/${c.claimId}/return`); toast("Returned"); reload(); } catch (x: any) { toast(x.message); }
  };
  const report = async () => {
    const reason = prompt("What's wrong with this lead? (e.g. business closed, wrong number)");
    if (!reason) return;
    try { await api("POST", `/api/account/leadfinder/leads/${l.id}/report`, { reason }); toast("Thanks — we'll check it"); } catch (x: any) { toast(x.message); }
  };
  const wa = l.whatsapp ? `https://wa.me/${l.whatsapp}${draft?.kind === "whatsapp" ? `?text=${encodeURIComponent(draft.text)}` : ""}` : null;
  const emailForMe = async () => {
    if (!confirm(`We'll write a personal email and ${"follow-ups"} and send them to ${l.email} with your name, until they reply. Go ahead?`)) return;
    setBusy(true);
    try { const r = await api<{ queued: number }>("POST", `/api/account/leadfinder/claims/${c.claimId}/sequence`); toast(`${r.queued} emails written — the first goes out in a minute`); reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const stopEmails = async () => { try { await api("POST", `/api/account/leadfinder/claims/${c.claimId}/stop`); toast("Stopped"); reload(); } catch (x: any) { toast(x.message); } };
  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="row between">
        <div className="stack" style={{ gap: 2 }}>
          <b>{l.name || <span style={{ textTransform: "capitalize" }}>{l.industry || "Business"}</span>}</b>
          <span className="xs muted">{[l.industry, l.city, l.state].filter(Boolean).join(" · ")} · claimed {day(c.claimedAt)}{c.paid ? ` · paid ${ngn(c.paid)}` : " · free"}</span>
        </div>
        <span className={`tag ${STAGE[c.status]?.[1] ?? ""}`}>{STAGE[c.status]?.[0] ?? c.status}</span>
      </div>
      {c.status === "claimed" && <div className="small" style={{ color: "var(--warn)" }}>Mark it as contacted by {day(c.expiresAt)}, or it goes back to the pool.</div>}
      <div className="row small" style={{ gap: 14 }}>
        {l.website && <a href={l.website} target="_blank" rel="noopener noreferrer">{l.website.replace(/^https:\/\//, "")}</a>}
        {l.email && <a href={`mailto:${l.email}`}>{l.email}</a>}
        {l.phone && <span className="mono">{l.phone}</span>}
        {wa && <a href={wa} target="_blank" rel="noopener noreferrer">WhatsApp</a>}
        {l.maps && <a href={l.maps} target="_blank" rel="noopener noreferrer">Google Maps listing{l.hasWebsite ? "" : " (name, phone and address are there)"}</a>}
      </div>
      <LeadFacts l={l} />
      {c.emails && <div className="small soft">📧 {c.emails.sent} email{c.emails.sent === 1 ? "" : "s"} sent{c.emails.last ? ` (last ${day(c.emails.last)})` : ""}{c.emails.next ? <> · next {day(c.emails.next)} <button className="btn sm" onClick={stopEmails}>Stop</button></> : ""}</div>}
      {c.status === "won" && (data.reviewLinks.google || data.reviewLinks.trustpilot || data.reviewLinks.g2) && <div className="banner">🎉 Congratulations on the job! Did LeadFinder help? A short review helps other developers find us:{" "}
        {([["google", "Google"], ["trustpilot", "Trustpilot"], ["g2", "G2"]] as const).filter(([k]) => data.reviewLinks[k]).map(([k, n]) => <a key={k} href={data.reviewLinks[k]} target="_blank" rel="noopener noreferrer" style={{ marginRight: 10 }}>{n}</a>)}</div>}
      {!ended && <>
        {data.sending?.ready && l.email && !c.emails && ["claimed", "contacted"].includes(c.status) && <div className="row"><button className="btn primary" disabled={busy} onClick={emailForMe}>Email them for me (with follow-ups)</button><span className="xs muted">Written from what we found, sent with your name; replies come to you.</span></div>}
        <div className="row" style={{ gap: 8 }}>
          <span className="small soft">AI draft:</span>
          {[["whatsapp", "WhatsApp"], ["email", "Email"], ["followup", "Follow-up"], ["proposal", "Proposal"]].map(([k, label]) => <button key={k} className="btn" disabled={busy} onClick={() => write(k)}>{label}</button>)}
        </div>
        {draft && <div className="stack" style={{ gap: 6 }}>
          <textarea className="input" style={{ height: 180, padding: 12 }} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
          <span className="xs muted">Edit it, then send it yourself. Only claims we confirmed are in it — check before sending. Stop if they ask you to.</span>
          <div className="row"><button className="btn" onClick={() => { navigator.clipboard?.writeText(draft.text); toast("Copied"); }}>Copy</button>
            {draft.kind === "whatsapp" && wa && <a className="btn" href={wa} target="_blank" rel="noopener noreferrer">Open in WhatsApp</a>}
            {draft.kind !== "whatsapp" && l.email && <a className="btn" href={`mailto:${l.email}?subject=${encodeURIComponent((/^Subject:\s*(.+)$/m.exec(draft.text)?.[1]) ?? "")}&body=${encodeURIComponent(draft.text.replace(/^Subject:.*\n+/, ""))}`}>Open in email</a>}</div>
        </div>}
        <div className="grid g4">
          <label className="field">Stage<select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{stages.filter((s) => s !== "claimed" || c.status === "claimed").map((s) => <option key={s} value={s}>{STAGE[s]?.[0] ?? s}</option>)}</select></label>
          <label className="field">Contacted by<select className="input" value={f.contactMethod} onChange={(e) => setF({ ...f, contactMethod: e.target.value })}><option value="">—</option>{["whatsapp", "email", "phone", "visit", "other"].map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
          <label className="field">Next follow-up<input className="input" type="date" value={f.nextFollowUp} onChange={(e) => setF({ ...f, nextFollowUp: e.target.value })} /></label>
          <label className="field">Your price (₦)<input className="input" inputMode="numeric" value={f.proposed} onChange={(e) => setF({ ...f, proposed: e.target.value.replace(/[^\d.]/g, "") })} /></label>
        </div>
        <label className="field">What the client said<input className="input" value={f.clientResponse} onChange={(e) => setF({ ...f, clientResponse: e.target.value })} /></label>
        {(f.status === "won" || f.status === "negotiating") && <div className="grid g3">
          <label className="field">Project<input className="input" value={f.project} onChange={(e) => setF({ ...f, project: e.target.value })} /></label>
          <label className="field">Final value (₦)<input className="input" inputMode="numeric" value={f.final} onChange={(e) => setF({ ...f, final: e.target.value.replace(/[^\d.]/g, "") })} /></label>
        </div>}
        <label className="field">Notes<input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        <div className="row"><button className="btn primary" disabled={busy} onClick={save}>Save</button><button className="btn" onClick={giveBack}>Give back</button><button className="btn" onClick={report}>Report a problem</button></div>
      </>}
    </div>
  );
}

function Autopilot({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const a = data.developer!.autopilot;
  const [f, setF] = useState({ query: a.query, daily: String(a.daily), replyEmail: a.replyEmail, bookingUrl: a.bookingUrl, senderName: a.senderName });
  const [agree, setAgree] = useState(a.on);
  const [busy, setBusy] = useState(false);
  const save = async (on: boolean) => {
    setBusy(true);
    try { await api("PUT", "/api/account/leadfinder/autopilot", { on, agree, ...f, daily: Number(f.daily) || 20 }); toast(on ? "Autopilot is on — it starts within a few minutes" : a.on && !on ? "Autopilot is off" : "Saved"); reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const p = data.plan!;
  return (
    <div className="card stack" style={{ gap: 12 }}>
      <h3 style={{ margin: 0, fontSize: 16 }}>Autopilot {a.on ? <span className="tag ok">on</span> : <span className="tag">off</span>}</h3>
      <span className="small soft">Tell us who to go after. Every few minutes we claim matching leads that show an email, write a personal email for each from what our check found, send it with your name, and follow up {"after a few days"} — until they reply, click &ldquo;I&apos;m interested&rdquo; or book a call. Replies go to your own email. It only takes leads that are free on your plan; it never spends your wallet.</span>
      {!data.sending?.ready && <div className="banner warn">{data.sending?.why ?? "Sending isn't ready yet"} — you can save your settings now and switch on later.</div>}
      <div className="small">This month: <b>{p.emailsUsed}</b> of <b>{p.emails}</b> emails on the {p.name} plan.</div>
      <label className="field">Who to go after <span className="hint">Plain English, e.g. &ldquo;schools in Abuja without SSL&rdquo; or &ldquo;restaurants in Accra with no website&rdquo;</span>
        <input className="input" value={f.query} onChange={(e) => setF({ ...f, query: e.target.value })} /></label>
      <div className="grid g4">
        <label className="field">Your name and business <span className="hint">shown as the sender</span><input className="input" placeholder="Ada Obi, Ada Studio" value={f.senderName} onChange={(e) => setF({ ...f, senderName: e.target.value })} /></label>
        <label className="field">Replies go to<input className="input" placeholder="you@yourstudio.com" value={f.replyEmail} onChange={(e) => setF({ ...f, replyEmail: e.target.value })} /></label>
        <label className="field">Booking link <span className="hint">optional — e.g. your Royalman Bookings page</span><input className="input" placeholder="yourstudio.com/book" value={f.bookingUrl} onChange={(e) => setF({ ...f, bookingUrl: e.target.value })} /></label>
        <label className="field">New businesses a day<input className="input" inputMode="numeric" value={f.daily} onChange={(e) => setF({ ...f, daily: e.target.value.replace(/\D/g, "") })} /></label>
      </div>
      <label className="small row" style={{ gap: 8 }}><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I&apos;ll describe my services honestly, and I understand every email has an opt-out that blocks the business for good.</label>
      <div className="row">
        {a.on ? <button className="btn" disabled={busy} onClick={() => save(false)}>Switch off</button> : <button className="btn primary" disabled={busy || !agree || !data.sending?.ready} onClick={() => save(true)}>Switch on</button>}
        <button className="btn" disabled={busy} onClick={() => save(a.on)}>Save</button>
      </div>
    </div>
  );
}

function ResultsTab({ r }: { r: Results }) {
  const m = (v: number | null) => (v == null ? "—" : ngn(v));
  const p = (v: number | null) => (v == null ? "not enough yet" : `${v}%`);
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="grid g4">
        {([["Leads", r.claimed], ["Contacted", r.contacted], ["Replies", r.replies], ["Won", r.won], ["Reply rate", p(r.replyRate)], ["Win rate", p(r.winRate)], ["Spent on leads", ngn(r.spent)], ["Revenue (reported)", ngn(r.revenue)],
          ["Cost per lead", m(r.costPerLead)], ["Cost per reply", m(r.costPerReply)], ["Cost per job won", m(r.costPerWin)], ["Return on spend", r.returnOnSpend == null ? "—" : `${r.returnOnSpend}×`]] as [string, any][]).map(([l, v]) => (
          <div key={l} className="card"><div className="xs muted">{l}</div><div className="stat" style={{ fontSize: 22 }}>{v}</div></div>
        ))}
      </div>
      <span className="xs muted">Plan fees aren&apos;t in &ldquo;spent&rdquo;, only what you paid per lead. Mark replies and wins on each lead to keep this right. <Link href="/leadfinder/results">Results across all developers</Link></span>
    </div>
  );
}

function PlanTab({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const d = data.developer!, cur = data.plan!;
  const [busy, setBusy] = useState(false);
  const buy = async (pl: Plan) => {
    if (!confirm(`${pl.name}: ${ngn(pl.price)} a month from your wallet (you have ${ngn(data.wallet ?? 0)}). It renews each month while your wallet can pay — switch renewal off any time.`)) return;
    setBusy(true);
    try { await api("POST", "/api/account/leadfinder/plan", { plan: pl.key }); toast(`You're on ${pl.name}`); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const renew = async (v: boolean) => { try { await api("POST", "/api/account/leadfinder/plan", { renew: v }); toast(v ? "Renewal on" : "Renewal off — your plan ends at the end of the month"); reload(); } catch (x: any) { toast(x.message); } };
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="card small">You&apos;re on <b>{cur.name}</b>{d.planUntil ? <> until {day(d.planUntil)} · renewal {d.planRenew ? <>on <button className="btn sm" onClick={() => renew(false)}>Switch off</button></> : <>off <button className="btn sm" onClick={() => renew(true)}>Switch on</button></>}</> : ""}.
        {" "}Wallet: <b>{ngn(data.wallet ?? 0)}</b> · <Link href="/account/wallet">top up</Link> (card, transfer or USSD).</div>
      <div className="grid g4">{data.plans.map((pl) => (
        <div key={pl.key} className="card stack" style={{ gap: 6, borderColor: pl.key === cur.key ? "var(--gold)" : undefined }}>
          <b>{pl.name}</b><div className="stat" style={{ fontSize: 22 }}>{pl.price ? ngn(pl.price) : "₦0"}<span className="xs muted">{pl.price ? " / month" : ""}</span></div>
          <div className="small">{pl.leads.toLocaleString()} leads a month</div><div className="small">{pl.emails.toLocaleString()} autopilot emails a month</div>
          {pl.key !== "free" && <button className="btn primary sm" disabled={busy} onClick={() => buy(pl)}>{pl.key === cur.key ? "Renew a month" : "Choose"}</button>}
        </div>
      ))}</div>
    </div>
  );
}

function Hubspot({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const [token, setToken] = useState("");
  const save = async (t: string | null) => { try { await api("PUT", "/api/account/leadfinder/hubspot", { token: t }); toast(t ? "HubSpot connected" : "HubSpot disconnected"); setToken(""); reload(); } catch (x: any) { toast(x.message); } };
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <h3 style={{ margin: 0, fontSize: 16 }}>HubSpot {data.developer!.hubspot && <span className="tag ok">connected</span>}</h3>
      <span className="small soft">Leads that are interested become HubSpot contacts, and won jobs become closed deals. In HubSpot: Settings → Integrations → Private apps → create one with the contacts and deals scopes, and paste its token here.</span>
      {data.developer!.hubspot ? <div><button className="btn" onClick={() => save(null)}>Disconnect</button></div> : (
        <div className="row"><input className="input" style={{ flex: 1 }} type="password" placeholder="pat-…" value={token} onChange={(e) => setToken(e.target.value)} /><button className="btn primary" disabled={!token} onClick={() => save(token)}>Connect</button></div>
      )}
    </div>
  );
}

function Mcp() {
  const url = typeof window === "undefined" ? "/api/v1/leadfinder/mcp" : `${window.location.origin}/api/v1/leadfinder/mcp`;
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <h3 style={{ margin: 0, fontSize: 16 }}>Use LeadFinder from your AI assistant (MCP)</h3>
      <span className="small soft">Claude, Cursor and other assistants can search, claim and update your leads. Make a live API key in <Link href="/account/developer">Developer</Link>, then add this MCP server (HTTP) with the header <span className="mono">Authorization: Bearer rc_live_…</span></span>
      <div className="mono small card" style={{ padding: 10, overflowX: "auto" }}>{url}</div>
    </div>
  );
}

export default function LeadFinder() {
  const { data, reload } = useApi<Data>("/api/account/leadfinder");
  const [tab, setTab] = useState("market");
  if (!data) return <div className="card muted">Loading…</div>;
  const d = data.developer;
  const intro = (
    <div className="card stack" style={{ gap: 6 }}>
      <h2 style={{ fontSize: 18, margin: 0 }}>LeadFinder AI</h2>
      <span className="small soft">Businesses that need a website, SEO, an app or a fix — found and checked by us, released every {Math.round(data.rules.releaseHours / 24)} days. Claim one, contact them yourself, win the job.
        {data.plans[0]?.leads ?? 20} leads a month free, more on a plan. Nigeria and across Africa. We can't promise any lead becomes a client. <Link href="/leadfinder">How it works</Link></span>
    </div>
  );
  if (!data.open) return <div className="stack" style={{ gap: 16 }}>{intro}<div className="card muted">LeadFinder opens soon.</div></div>;
  if (!d || d.status === "rejected") return <div className="stack" style={{ gap: 16 }}>{intro}{d?.status === "rejected" && <div className="card err">Your last application wasn&apos;t approved{d.note ? `: ${d.note}` : ""}. You can update it and apply again.</div>}<Apply data={data} reload={reload} /></div>;
  if (d.status === "pending") return <div className="stack" style={{ gap: 16 }}>{intro}<div className="card">Your application is waiting for approval. We&apos;ll email you.</div><Apply data={data} reload={reload} /></div>;
  if (d.status === "suspended") return <div className="stack" style={{ gap: 16 }}>{intro}<div className="card err">Your LeadFinder account is paused{d.note ? `: ${d.note}` : ""}. Contact support if you think this is a mistake.</div></div>;
  const s = data.stats!;
  const follow = (data.mine ?? []).filter((c) => c.nextFollowUp && !["won", "lost", "returned", "expired"].includes(c.status)).sort((a, b) => String(a.nextFollowUp).localeCompare(String(b.nextFollowUp)));
  const done = s.won + s.lost;
  return (
    <div className="stack" style={{ gap: 16 }}>
      {intro}
      {data.alerts && !data.alerts.telegram && !data.alerts.whatsapp && (
        <div className="banner">Be first to new leads: get a message on <b>Telegram</b> or <b>WhatsApp</b> the moment a new batch is released. <Link href="/account/settings">Link Telegram or WhatsApp in Settings</Link>.</div>
      )}
      <div className="grid g4">
        {([["Available", s.available, `${s.newThisRelease} new this release`], ["My active leads", s.claimed, `${data.claimsLeft} claims left`], ["Contacted", s.contacted, `${s.responded} responded`],
          ["Proposals", s.proposals, `${s.negotiating} negotiating`], ["Won", s.won, done ? `${Math.round((s.won / done) * 100)}% of decided` : `${s.lost} lost`], ["Reported revenue", ngn(s.revenue), "from won projects"]] as [string, any, string][]).map(([l, v, n]) => (
          <div key={l} className="card"><div className="muted xs">{l}</div><div className="stat">{v}</div><div className="xs soft">{n}</div></div>
        ))}
      </div>
      <div className="row" style={{ gap: 8 }}>
        {[["market", `Lead marketplace (${s.available})`], ["mine", `My leads (${(data.mine ?? []).length})`], ["follow", `Follow-ups (${follow.length})`], ["autopilot", d.autopilot.on ? "Autopilot · on" : "Autopilot"], ["results", "Results"], ["plan", "Plan"], ["profile", "Profile"]].map(([k, label]) => (
          <button key={k} className={`btn${tab === k ? " primary" : ""}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      {tab === "market" && <Market data={data} reload={reload} />}
      {tab === "mine" && (!(data.mine ?? []).length ? <div className="card muted">No claimed leads yet — claim one from the marketplace.</div> : data.mine!.map((c) => <ClaimCard key={c.claimId + c.status} c={c} stages={data.stages} reload={reload} data={data} />))}
      {tab === "mine" && (data.mine ?? []).length > 0 && <div className="banner">Won a client? Host their app or website close to their customers on a <Link href="/vps">VPS in Lagos, Nigeria</Link>, or on managed <Link href="/hosting">web hosting</Link>. Both are paid in naira from your wallet.</div>}
      {tab === "follow" && (!follow.length ? <div className="card muted">No follow-ups planned. Set a date on a lead under My leads.</div> : (
        <div className="card flush"><table style={{ width: "100%", fontSize: 14 }}><tbody>{follow.map((c) => (
          <tr key={c.claimId} style={{ borderTop: "1px solid var(--border)" }}>
            <td style={{ padding: "10px 14px", whiteSpace: "nowrap", color: new Date(String(c.nextFollowUp)) <= new Date() ? "var(--warn)" : undefined }}>{day(String(c.nextFollowUp))}</td>
            <td style={{ padding: "10px 14px" }}>{c.lead.name || c.lead.industry}<div className="xs muted">{STAGE[c.status]?.[0]} · {c.lead.phone ?? c.lead.email ?? ""}</div></td>
            <td style={{ padding: "10px 14px" }}><button className="btn" onClick={() => setTab("mine")}>Open</button></td>
          </tr>
        ))}</tbody></table></div>
      ))}
      {tab === "autopilot" && <Autopilot data={data} reload={reload} />}
      {tab === "results" && <ResultsTab r={data.results!} />}
      {tab === "plan" && <PlanTab data={data} reload={reload} />}
      {tab === "profile" && <><Apply data={data} reload={reload} /><Hubspot data={data} reload={reload} /><Mcp /></>}
    </div>
  );
}
