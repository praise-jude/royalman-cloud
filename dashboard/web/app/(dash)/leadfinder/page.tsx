"use client";
// LeadFinder AI (admin): switch it on, approve developers, review and release leads, saved searches, reports, exports.
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { C, Card, Loading, Tabs, Tag, Toggle, useToast } from "@/components/ui";

const naira = (kobo: number) => "₦" + (Number(kobo) / 100).toLocaleString("en-NG");
const day = (d: string | null) => (d ? new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }) : "—");
type Lead = { id: string; source: string; status: string; name: string | null; domain: string | null; email: string | null; phone: string | null; maps: string | null; industry: string; city: string; state: string;
  search: string; findings: { code: string; title: string; level: string }[]; opportunities: string[]; siteScore: number | null; score: number | null; band: string | null;
  scoreReasons: { points: number; reason: string }[]; exclusive: boolean; checkError: string | null; checkedAt: string | null; releasedAt: string | null; claims: number; reports: number };
type Dev = { id: string; email: string; name: string; status: string; accountStatus: string; skills: string[]; about: string; city: string; state: string; portfolio: string; note: string | null; appliedAt: string; claims: number; won: number; revenue: number };
type Data = {
  settings: Record<string, any>; skills: Record<string, string>; setup: { google: boolean; ai: string }; searchesToday: number; counts: Record<string, number>; nextRelease: string | null;
  cycles: { id: number; released_at: string; leads: number; by: string }[]; searches: { id: number; industry: string; city: string; state: string; active: boolean; last_run_at: string | null; last_found: number | null }[];
  reports: { id: string; reason: string; created_at: string; lead_id: string; name: string | null; domain: string | null; industry: string; city: string; email: string }[];
  developers: Dev[]; leads: Lead[];
  claims: { id: string; status: string; claimed_at: string; updated_at: string; final_value: number | null; proposed_price: number | null; email: string; name: string | null; domain: string | null; industry: string; city: string }[];
};
const STATUS: Record<string, string> = { checking: "Checking", review: "To review", approved: "Approved", released: "Released", rejected: "Rejected", archived: "Archived" };

const NUMS: [string, string, string][] = [
  ["release_hours", "Hours between releases", "72 = every 3 days"], ["batch_size", "Leads per release", ""], ["min_score", "Lowest score released", "0–100"],
  ["claims_per_cycle", "Claims per developer per release", ""], ["claim_days", "Days to contact before a claim expires", ""], ["shared_max", "Developers per shared lead", ""],
  ["free_claims", "Free leads per developer", "their first lead(s)"], ["claim_price", "Price per lead after that (kobo)", "e.g. 100000 = ₦1,000 · 0 = free"],
  ["daily_searches", "Google searches a day", "each costs money beyond Google's free allowance"], ["stale_days", "Archive unclaimed leads after (days)", ""], ["drafts_per_day", "AI drafts per developer a day", ""],
];

function Settings({ d, reload }: { d: Data; reload: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>(Object.fromEntries(NUMS.map(([k]) => [k, String(d.settings[k] ?? "")])));
  const put = async (patch: Record<string, any>) => { try { await api("PUT", "/api/leadfinder/settings", patch); toast("Saved"); reload(); } catch (e: any) { toast(e.message, true); } };
  return (
    <Card title="Settings" note="Every change is in the audit log.">
      <div style={{ display: "grid", gap: 10, marginBottom: 14 }}>
        {([["on", "Engine on", "find, check and release leads by itself"], ["open", "Open to developers", "customers can apply and claim"], ["auto_approve", "Approve leads by themselves", "at or above the lowest score, without your review"]] as [string, string, string][]).map(([k, l, n]) => (
          <div key={k} className="row" style={{ gap: 10 }}><Toggle on={!!d.settings[k]} label={l} onClick={() => put({ [k]: !d.settings[k] })} /><span><b>{l}</b> <span className="note">· {n}</span></span></div>
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
        {NUMS.map(([k, l, n]) => (
          <label key={k} className="note" style={{ display: "grid", gap: 4 }}>{l}{n && <span style={{ fontSize: 11 }}>{n}</span>}
            <input className="input" inputMode="numeric" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value.replace(/\D/g, "") })} style={{ height: 32 }} />
          </label>
        ))}
      </div>
      <div style={{ marginTop: 12 }}><button className="btn sm primary" onClick={() => put(Object.fromEntries(NUMS.map(([k]) => [k, Number(f[k])])))}>Save numbers</button>
        <span className="note" style={{ marginLeft: 10 }}>Now: {Number(d.settings.claim_price) ? `${d.settings.free_claims} free, then ${naira(d.settings.claim_price)} a lead` : "every lead free"}</span></div>
    </Card>
  );
}

function LeadRow({ l, reload }: { l: Lead; reload: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const act = async (body: any) => { try { await api("POST", `/api/leadfinder/leads/${l.id}`, body); reload(); } catch (e: any) { toast(e.message, true); } };
  return (
    <>
      <tr onClick={() => setOpen(!open)} style={{ cursor: "pointer" }}>
        <td className="mono" style={{ color: (l.score ?? 0) >= 75 ? C.ok : (l.score ?? 0) >= 50 ? C.gold : C.bad }}>{l.score ?? "—"}</td>
        <td>{l.name || <span className="note">{l.domain ? "(no name found)" : "(no website — see Maps)"}</span>}<div className="note">{l.domain ?? (l.maps ? "Google Maps listing" : "")}</div></td>
        <td style={{ textTransform: "capitalize" }}>{l.industry}<div className="note">{[l.city, l.state].filter(Boolean).join(", ")}</div></td>
        <td className="note">{l.findings.slice(0, 2).map((f) => f.title).join(" · ")}{l.findings.length > 2 ? ` +${l.findings.length - 2}` : ""}</td>
        <td><Tag kind={l.status === "released" ? "ok" : l.status === "review" ? "warn" : "dim"}>{STATUS[l.status] ?? l.status}</Tag>{l.reports ? <Tag kind="bad">{l.reports} report</Tag> : null}{l.checkError ? <div className="note" style={{ color: C.bad }}>{l.checkError}</div> : null}</td>
        <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: "nowrap" }}>
          {(l.status === "review" || l.status === "rejected") && l.score != null && <button className="btn sm primary" onClick={() => act({ action: "approve" })}>Approve</button>}{" "}
          {l.status === "review" && <button className="btn sm" onClick={() => act({ action: "reject" })}>Reject</button>}{" "}
          {["released", "approved"].includes(l.status) && <button className="btn sm" onClick={() => act({ action: "archive" })}>Archive</button>}
        </td>
      </tr>
      {open && <tr><td colSpan={6} style={{ background: "rgba(255,255,255,.02)" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14, padding: 6 }}>
          <div><b>Contact (from its own website)</b><div className="note">{l.email ?? "no email"} · {l.phone ?? "no phone"}</div>
            {l.domain && <div><a href={`https://${l.domain}`} target="_blank" rel="noopener noreferrer">{l.domain}</a></div>}{l.maps && <div><a href={l.maps} target="_blank" rel="noopener noreferrer">Google Maps listing</a></div>}
            <div className="note">Found by: {l.source === "maps" ? l.search : l.source} · checked {day(l.checkedAt)}{l.siteScore != null ? ` · site score ${l.siteScore}` : ""}</div></div>
          <div><b>Confirmed findings</b><ul style={{ margin: "4px 0", paddingLeft: 18 }}>{l.findings.map((f) => <li key={f.code} className="note">{f.title}</li>)}</ul>
            <b>Suggested services</b><div className="note">{l.opportunities.join(" · ") || "—"}</div></div>
          <div><b>Score {l.score ?? "—"}{l.band ? ` · ${l.band}` : ""}</b><ul style={{ margin: "4px 0", paddingLeft: 18 }}>{l.scoreReasons.map((r, i) => <li key={i} className="note">+{r.points} {r.reason}</li>)}</ul>
            <div className="row" style={{ gap: 8 }}><Toggle on={l.exclusive} label="Exclusive" onClick={() => act({ exclusive: !l.exclusive })} /><span className="note">{l.exclusive ? "Exclusive: one developer" : "Shared"}</span></div>
            <div style={{ marginTop: 8 }}><button className="btn sm" onClick={() => act({ action: "recheck" })}>Check again</button> {l.claims ? <span className="note">{l.claims} claim(s)</span> : null}</div></div>
        </div>
      </td></tr>}
    </>
  );
}

export default function LeadFinderAdmin() {
  const toast = useToast();
  const [tab, setTab] = useState("leads");
  const [status, setStatus] = useState("review");
  const { data: d, error, reload } = useApi<Data>(`/api/leadfinder?status=${status}`, { interval: 30000 });
  const [add, setAdd] = useState({ domain: "", industry: "", city: "", state: "" });
  const [srch, setSrch] = useState({ industry: "", city: "", state: "" });
  if (!d) return <Loading error={error} />;
  const call = async (method: string, url: string, body?: any, done?: (r: any) => string) => {
    try { const r = await api(method, url, body); if (done) toast(done(r)); reload(); } catch (e: any) { toast(e.message, true); }
  };
  const pending = d.developers.filter((x) => x.status === "pending").length;
  return (
    <div className="screen">
      {(!d.settings.on || !d.settings.open) && <div className="banner">LeadFinder is {d.settings.on ? "finding leads but closed to developers" : "switched off"} — see Settings.</div>}
      <div className="grid g200">
        {([["To review", d.counts.review ?? 0, `${d.counts.checking ?? 0} being checked`], ["Approved, waiting", d.counts.approved ?? 0, `next release ${day(d.nextRelease)}`], ["Released", d.counts.released ?? 0, `${d.cycles.length ? `last ${day(d.cycles[0].released_at)}` : "none yet"}`],
          ["Developers", d.developers.filter((x) => x.status === "approved").length, `${pending} waiting for approval`], ["Won projects", d.claims.filter((c) => c.status === "won").length, naira(d.claims.filter((c) => c.status === "won").reduce((n, c) => n + (c.final_value ?? 0), 0)) + " reported"],
          ["Setup", d.setup.google ? "Google ✓" : "No Google key", `AI: ${d.setup.ai} · ${d.searchesToday}/${d.settings.daily_searches} searches today`]] as [string, any, string][]).map(([l, v, n]) => (
          <div key={l} className="card"><div className="label">{l}</div><div className="mono" style={{ fontSize: 22, fontWeight: 700, margin: "8px 0 4px" }}>{v}</div><div className="note">{n}</div></div>
        ))}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[["leads", "Leads"], ["devs", `Developers${pending ? ` (${pending})` : ""}`], ["searches", "Searches"], ["activity", `Claims & reports${d.reports.length ? ` (${d.reports.length})` : ""}`], ["settings", "Settings"]]} />

      {tab === "leads" && <>
        <Card title="Add a business by its website" note="We check it the same way and it waits for your review.">
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {(["domain", "industry", "city", "state"] as const).map((k) => <input key={k} className="input" placeholder={k === "domain" ? "website, e.g. abcproperties.ng" : k} value={add[k]} onChange={(e) => setAdd({ ...add, [k]: e.target.value })} style={{ width: k === "domain" ? 260 : 150, height: 32 }} />)}
            <button className="btn sm primary" onClick={() => call("POST", "/api/leadfinder/leads", add, () => { setAdd({ domain: "", industry: "", city: "", state: "" }); return "Added — checking now"; })}>Add</button>
          </div>
        </Card>
        <Card flush title="Leads" action={<div className="row" style={{ gap: 6 }}>
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} style={{ height: 32 }}>{[...Object.keys(STATUS), "all"].map((s) => <option key={s} value={s}>{STATUS[s] ?? "All"} {s !== "all" ? `(${d.counts[s] ?? 0})` : ""}</option>)}</select>
          {status === "review" && <button className="btn sm" onClick={() => call("POST", "/api/leadfinder/leads/approve-all", {}, (r) => `${r.approved} approved`)}>Approve all {d.settings.min_score}+</button>}
          <button className="btn sm primary" onClick={() => confirm(`Release up to ${d.settings.batch_size} approved leads now and alert developers?`) && call("POST", "/api/leadfinder/release", {}, (r) => `${r.released} released`)}>Release now</button>
          <a className="btn sm" href="/api/leadfinder/export/leads.csv">CSV</a>
        </div>}>
          {!d.leads.length ? <div className="empty">No leads here.</div> : (
            <table className="table" style={{ width: "100%", fontSize: 12.5 }}>
              <thead><tr><th>Score</th><th style={{ textAlign: "left" }}>Business</th><th style={{ textAlign: "left" }}>Industry</th><th style={{ textAlign: "left" }}>Confirmed findings</th><th>Status</th><th /></tr></thead>
              <tbody>{d.leads.map((l) => <LeadRow key={l.id} l={l} reload={reload} />)}</tbody>
            </table>
          )}
        </Card>
      </>}

      {tab === "devs" && <Card flush title="Developers">
        {!d.developers.length ? <div className="empty">No applications yet.</div> : (
          <table className="table" style={{ width: "100%", fontSize: 12.5 }}>
            <tbody>{d.developers.map((x) => (
              <tr key={x.id}>
                <td>{x.name}<div className="note">{x.email}</div></td>
                <td className="note">{x.skills.map((k) => d.skills[k] ?? k).join(", ")}<div>{[x.city, x.state].filter(Boolean).join(", ")}</div>{x.portfolio && <a href={x.portfolio} target="_blank" rel="noopener noreferrer nofollow">portfolio</a>}</td>
                <td className="note" style={{ maxWidth: 320 }}>{x.about}</td>
                <td className="note">{x.claims} claims · {x.won} won · {naira(x.revenue)}</td>
                <td><Tag kind={x.status === "approved" ? "ok" : x.status === "pending" ? "warn" : "bad"}>{x.status}</Tag></td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {x.status !== "approved" && <button className="btn sm primary" onClick={() => call("POST", `/api/leadfinder/developers/${x.id}`, { status: "approved" }, () => "Approved — they've been emailed")}>Approve</button>}{" "}
                  {x.status === "pending" && <button className="btn sm" onClick={() => { const note = prompt("Reason (they'll see it)") ?? undefined; call("POST", `/api/leadfinder/developers/${x.id}`, { status: "rejected", note }, () => "Rejected"); }}>Reject</button>}{" "}
                  {x.status === "approved" && <button className="btn sm danger" onClick={() => { const note = prompt("Reason (they'll see it)") ?? undefined; call("POST", `/api/leadfinder/developers/${x.id}`, { status: "suspended", note }, () => "Suspended"); }}>Suspend</button>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>}

      {tab === "searches" && <Card title="Saved searches" note={`The engine runs one search an hour, each at most once a day, up to ${d.settings.daily_searches} a day. From Google it keeps only the place id; names and contacts come from each business's own website.`}>
        <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
          <input className="input" placeholder="Industry, e.g. law firms" value={srch.industry} onChange={(e) => setSrch({ ...srch, industry: e.target.value })} style={{ width: 220, height: 32 }} />
          <input className="input" placeholder="City, e.g. Abuja" value={srch.city} onChange={(e) => setSrch({ ...srch, city: e.target.value })} style={{ width: 160, height: 32 }} />
          <input className="input" placeholder="State (optional)" value={srch.state} onChange={(e) => setSrch({ ...srch, state: e.target.value })} style={{ width: 160, height: 32 }} />
          <button className="btn sm primary" onClick={() => call("POST", "/api/leadfinder/searches", srch, () => { setSrch({ industry: "", city: "", state: "" }); return "Search saved"; })}>Add search</button>
        </div>
        {!d.searches.length ? <div className="empty">No searches yet — add one, e.g. “real estate companies” in “Lagos”.</div> : (
          <table className="table" style={{ width: "100%", fontSize: 12.5 }}><tbody>{d.searches.map((q) => (
            <tr key={q.id}>
              <td><Toggle on={q.active} label="Active" onClick={() => call("PATCH", `/api/leadfinder/searches/${q.id}`, { active: !q.active })} /></td>
              <td style={{ textTransform: "capitalize" }}>{q.industry} in {q.city}{q.state ? `, ${q.state}` : ""}</td>
              <td className="note">{q.last_run_at ? `ran ${day(q.last_run_at)} · ${q.last_found ?? 0} new` : "not run yet"}</td>
              <td><button className="btn sm" disabled={!d.setup.google} onClick={() => call("POST", `/api/leadfinder/searches/${q.id}/run`, {}, (r) => `${r.added} new lead(s) from ${r.search}`)}>Run now</button></td>
            </tr>
          ))}</tbody></table>
        )}
      </Card>}

      {tab === "activity" && <>
        <Card flush title="Reports of wrong leads">
          {!d.reports.length ? <div className="empty">No open reports.</div> : (
            <table className="table" style={{ width: "100%", fontSize: 12.5 }}><tbody>{d.reports.map((r) => (
              <tr key={r.id}><td>{r.name || r.domain || r.industry}<div className="note">{r.city}</div></td><td>{r.reason}<div className="note">{r.email} · {day(r.created_at)}</div></td>
                <td style={{ whiteSpace: "nowrap" }}><button className="btn sm" onClick={() => call("POST", `/api/leadfinder/reports/${r.id}/resolve`, {}, () => "Closed")}>Lead is fine</button>{" "}
                  <button className="btn sm danger" onClick={() => call("POST", `/api/leadfinder/reports/${r.id}/resolve`, { removeLead: true }, () => "Lead archived")}>Archive lead</button></td></tr>
            ))}</tbody></table>
          )}
        </Card>
        <Card flush title="Latest claims" action={<a className="btn sm" href="/api/leadfinder/export/claims.csv">CSV</a>}>
          {!d.claims.length ? <div className="empty">No claims yet.</div> : (
            <table className="table" style={{ width: "100%", fontSize: 12.5 }}><tbody>{d.claims.map((c) => (
              <tr key={c.id}><td>{c.email}</td><td>{c.name || c.domain || c.industry}<div className="note">{c.city}</div></td><td><Tag kind={c.status === "won" ? "ok" : ["lost", "expired"].includes(c.status) ? "bad" : "dim"}>{c.status}</Tag></td>
                <td className="mono note">{c.final_value != null ? naira(c.final_value) : c.proposed_price != null ? `offer ${naira(c.proposed_price)}` : ""}</td><td className="note">{day(c.updated_at)}</td></tr>
            ))}</tbody></table>
          )}
        </Card>
        <Card title="Releases">{!d.cycles.length ? <div className="empty">None yet.</div> : d.cycles.map((c) => <div key={c.id} className="note">#{c.id} · {day(c.released_at)} · {c.leads} lead(s) · by {c.by}</div>)}</Card>
      </>}

      {tab === "settings" && <Settings d={d} reload={reload} />}
    </div>
  );
}
