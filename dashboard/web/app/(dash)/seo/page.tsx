"use client";
import { Fragment, useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Rules, Tag, Toggle, useActions, useToast } from "@/components/ui";
import { useCan } from "@/components/shell";
import { EmailedTag, OutreachHistory, useOutreach } from "@/components/outreach";
import { QuickCheck } from "@/components/quick-check";
import { FixWriterCard } from "@/components/fix-writer";
import { OwnerScans } from "@/components/owner-scans";

type Article = { id: number; slug: string; keyword: string | null; title: string; description: string; body: string; faq: { q: string; a: string }[]; status: string; note: string | null; created_at: string; published_at: string | null; link: string };
type Keyword = { id: number; keyword: string; page: string | null; source: string; status: string };
const ST: Record<string, string> = { published: "ok", draft: "warn", hidden: "dim" };

const STEPS: [string, string, string, string][] = [
  ["google", "Google Search Console", "https://search.google.com/search-console",
    "Sign in with your Google account → Add property → Domain → royalmancloud.com. Google gives a TXT line: add it in Cloudflare → DNS (or send it to Claude). Then Sitemaps → enter sitemap.xml → Submit. Google then reads every new guide by itself."],
  ["bing", "Bing Webmaster Tools (ChatGPT search uses Bing)", "https://www.bing.com/webmasters",
    "Sign in → Import from Google Search Console (one click once step 1 is done). The engine already tells Bing about every new page through IndexNow, so ChatGPT and Copilot see them within days."],
  ["business", "Google Business Profile (shows you on Google Maps)", "https://business.google.com",
    "Add Royalman Cloud with your office address (Angwan Lamu Junction, Karu), WhatsApp number and royalmancloud.com. Ask happy customers for a Google review: reviews are the biggest reason a business shows up for \"near me\" searches."],
];

// The message to send a business owner after scanning their website. Only what the scan found; the link opens the
// locked report (never the owner's full one).
const PLAIN: Record<string, string> = { Google: "showing up on Google", Speed: "how fast it opens", Security: "security", Mobile: "how it works on phones", Website: "pages that don't work properly" };
function clientMessage(x: any, price: number | null) {
  const n = (x.counts?.critical ?? 0) + (x.counts?.important ?? 0) + (x.counts?.minor ?? 0);
  const weak = Object.entries((x.areas ?? {}) as Record<string, number>).filter(([, v]) => v < 100).sort((a, b) => a[1] - b[1]).slice(0, 3).map(([a]) => PLAIN[a] ?? a);
  return [
    `Hello${x.name ? ` ${x.name.split(" ")[0]}` : ""}, I'm from Royalman Cloud. I checked your website ${x.domain} and it scored ${x.score} out of 100.`,
    `I found ${n} problem${n === 1 ? "" : "s"}${x.counts?.critical ? `, ${x.counts.critical} of them serious` : ""}${weak.length ? `, affecting ${weak.join(", ")}` : ""}. Problems like ${n === 1 ? "this" : "these"} can cost you customers.`,
    `See your score here: ${x.clientLink}`,
    `I can fix ${n === 1 ? "it" : "them all"} for you${price ? ` for ₦${(price / 100).toLocaleString("en-NG")}, paid once` : ""}, and show you your score before and after.`,
    "Should I go ahead?",
  ].join("\n\n");
}

export default function Seo() {
  const { data, error, reload } = useApi<any>("/api/seo", { interval: 60000 });
  const can = useCan();
  const { setModal, modalEl, toast, run } = useActions();
  const [open, setOpen] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ title: string; description: string; body: string } | null>(null);
  const [phrases, setPhrases] = useState("");
  const [busy, setBusy] = useState("");
  const outreach = useOutreach();
  const [pitch, setPitch] = useState<{ id: string; domain: string; text: string; phone: string; email: string } | null>(null);
  if (!can("ai.manage")) return <Card title="SEO engine">Only the owner's account can use the SEO engine.</Card>;
  if (!data) return <Loading error={error} />;
  const s = data.settings;
  const save = (b: any, done: string) => run(async () => { const r = await api("PUT", "/api/seo/settings", b); reload(); return r; }, done);
  const act = async (key: string, fn: () => Promise<any>, done: string) => { setBusy(key); await run(fn, done); setBusy(""); reload(); };
  const writeNow = () => setModal({
    title: "Write a guide now", cta: "Write it",
    body: "The AI writes one guide from today's prices and pages (about a minute). Leave the phrase empty to use the next waiting one.",
    fields: [{ key: "keyword", label: "Search phrase (optional)", placeholder: "e.g. how to register a .com.ng domain" }],
    run: async (v) => {
      const r = await api("POST", "/api/seo/write", v.keyword?.trim() ? { keyword: v.keyword.trim() } : {});
      toast(r.status === "published" ? `Published: ${r.title}` : `Saved as a draft: ${r.note ?? r.title}`); reload();
    },
  });
  const issues = (data.audit?.pages ?? []).filter((p: any) => p.issues.length);
  const articles: Article[] = data.articles;
  const waiting = (data.keywords as Keyword[]).filter((k) => k.status === "waiting");

  return (
    <div className="screen">
      {modalEl}
      <div className="grid g200">
        {[["Guides live", data.kpis.published], ["Drafts to check", data.kpis.drafts], ["Phrases waiting", data.kpis.waiting], ["Written this week", data.kpis.week]].map(([l, v]) => (
          <Card key={l as string}><div className="small" style={{ color: C.dim }}>{l}</div><div style={{ fontSize: 26, fontWeight: 700 }}>{v}</div></Card>
        ))}
      </div>

      <OwnerScans onEmailed={outreach.reload} />

      <Card title="Engine" note={data.ai ? `AI: ${data.ai === "claude" ? "Claude" : "Groq (free plan)"}` : "No AI key on the server"}
        action={<Toggle on={s.on} label={s.on ? "On" : "Off"} onClick={() => save({ on: !s.on }, s.on ? "SEO engine off" : "SEO engine on")} />}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <span className="small" style={{ color: C.dim }}>
            When on, it runs by itself: writes {s.perWeek} guide{s.perWeek > 1 ? "s" : ""} a week for the phrases below (and finds new phrases when they run low), tells Bing/ChatGPT about every new page, re-sends all pages weekly and checks the website's pages daily.
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <label className="small">Guides a week{" "}
              <select className="input" style={{ width: 80, display: "inline-block" }} value={s.perWeek} onChange={(e) => save({ perWeek: Number(e.target.value) }, "Saved")}>
                {[1, 2, 3, 4, 5, 7, 10, 14].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <Toggle on={s.autoPublish} label={s.autoPublish ? "Publishes by itself" : "Waits for me to publish"} onClick={() => save({ autoPublish: !s.autoPublish }, "Saved")} />
          </div>
          <span className="xs" style={{ color: C.dim }}>A guide that quotes a price that isn't on today's price list is always kept as a draft for you to check.</span>
          {s.failures > 0 && s.lastError && <div className="small" style={{ color: C.warn }}>Last try failed: {s.lastError}</div>}
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button className="btn primary" disabled={!data.ai} onClick={writeNow}>Write a guide now</button>
            <button className="btn" disabled={busy === "ping"} onClick={() => act("ping", () => api("POST", "/api/seo/ping"), "All pages sent to Bing and others")}>{busy === "ping" ? "Sending…" : "Send all pages to search engines"}</button>
            <button className="btn" disabled={busy === "audit"} onClick={() => act("audit", () => api("POST", "/api/seo/audit"), "Pages checked")}>{busy === "audit" ? "Checking…" : "Check pages now"}</button>
            <button className="btn" disabled={busy === "report"} onClick={() => act("report", () => api("POST", "/api/seo/report"), "Weekly report sent to your Telegram")}>{busy === "report" ? "Sending…" : "Send me the weekly report now"}</button>
            <a className="btn" href={data.links.blog} target="_blank" rel="noreferrer">Open the guides page</a>
          </div>
        </div>
      </Card>

      <Reach data={data} reload={reload} />

      <Card title="Your websites" note="Each one checked daily from its sitemap; sent to Bing and ChatGPT weekly once its key file is up."
        action={<div style={{ display: "flex", gap: 6 }}>
          <button className="btn sm" disabled={busy === "sites"} onClick={() => act("sites", () => api("POST", "/api/seo/sites/check", {}), "Checking your websites — results update here in a few minutes")}>{busy === "sites" ? "Checking…" : "Check now"}</button>
          <button className="btn sm" disabled={busy === "sitesping"} onClick={() => act("sitesping", () => api("POST", "/api/seo/sites/check", { ping: true }), "Checking and sending to Bing — results update here in a few minutes")}>{busy === "sitesping" ? "Sending…" : "Check and send to Bing"}</button>
        </div>}>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {[{ name: "Royalman Cloud", url: data.base, check: data.audit ? { at: data.audit.at, pages: data.audit.pages, keyOk: true, llms: true, sitemap: data.audit.pages.length } : null, own: true }, ...data.sites].map((w: any) => {
            const c = w.check, bad = c ? c.pages.filter((p: any) => p.issues.length) : [];
            return (
              <div key={w.url} style={{ display: "flex", flexDirection: "column", gap: 4, paddingBottom: 10, borderBottom: "1px solid rgba(255,255,255,.06)" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <b>{w.name}</b><a className="small mono" href={w.url} target="_blank" rel="noreferrer">{w.url.replace(/^https:\/\//, "")}</a>
                  {!c ? <Tag>not checked yet</Tag> : c.error ? <Tag kind="bad">{c.error}</Tag> : <>
                    <Tag kind={bad.length ? "warn" : "ok"}>{c.pages.length} pages · {bad.length ? `${bad.length} to improve` : "all good"}</Tag>
                    <Tag kind={c.keyOk ? "ok" : "warn"}>{c.keyOk ? "Bing/ChatGPT connected" : "Bing key file missing"}</Tag>
                    <Tag kind={c.llms ? "ok" : "dim"}>{c.llms ? "llms.txt" : "no llms.txt"}</Tag>
                    <span className="xs" style={{ color: C.dim }}>{ago(c.at)}</span>
                  </>}
                </div>
                {!w.own && (() => {
                  const key = w.url.replace(/\/$/, ""), st = data.search?.status?.sites?.[key] ?? {};
                  const tot = (e: string) => (data.search?.bySite ?? []).find((x: any) => x.site === key && x.engine === e);
                  const top = (data.search?.siteTop ?? []).filter((x: any) => x.site === key).slice(0, 5);
                  return <>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      {(["google", "bing"] as const).map((e) => { const x = st[e], t = tot(e); return (
                        <Tag key={e} kind={x?.connected ? "ok" : x ? "warn" : "dim"}>{e === "google" ? "Google" : "Bing"}: {x?.connected ? (t ? `${t.clicks} clicks · shown ${t.impressions}×` : "connected, no searches yet") : x?.error ?? (x?.reason === "no key" ? "not connected" : x?.reason ?? "not checked yet")}</Tag>
                      ); })}
                    </div>
                    {top.map((q: any) => <span key={q.engine + q.query} className="xs" style={{ color: C.dim }}>“{q.query}” · {q.engine} · {q.clicks} clicks · shown {q.impressions}× · position {q.position?.toFixed(1) ?? "—"}</span>)}
                  </>;
                })()}
                {bad.slice(0, 8).map((p: any) => <div key={p.path} className="small"><span className="mono">{p.path}</span> <span style={{ color: C.warn }}>{p.issues.join(" · ")}</span></div>)}
                {bad.length > 8 && <span className="xs" style={{ color: C.dim }}>…and {bad.length - 8} more pages</span>}
              </div>
            );
          })}
          <span className="xs" style={{ color: C.dim }}>To connect a website to Bing/ChatGPT: serve a file at /indexnow-key.txt containing <span className="mono">{data.indexnowKey}</span>.</span>
        </div>
      </Card>

      <Clients data={data} reload={reload} />
      <AiVisibility />

      <Card title="Get found: three one-time steps for you" note="Only you can sign in to these. Tick each one when done.">
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {STEPS.map(([key, title, href, text], i) => (
            <div key={key} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              <input type="checkbox" checked={!!s.checklist[key]} onChange={(e) => save({ checklist: { [key]: e.target.checked } }, "Saved")} style={{ marginTop: 4 }} />
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <b className="small">{i + 1}. <a href={href} target="_blank" rel="noreferrer">{title}</a></b>
                <span className="small" style={{ color: C.dim }}>{text}</span>
              </div>
            </div>
          ))}
          <span className="xs" style={{ color: C.dim }}>Already done for you: sitemap with every guide ({data.links.sitemap}), AI summary at {data.links.llms}, search engines and AI assistants allowed in robots.txt, business details for Google on every page.</span>
        </div>
      </Card>

      <Card title={`Guides (${articles.length})`} flush>
        {articles.length === 0 ? <div style={{ padding: 16 }} className="small">None yet. Switch the engine on, or press “Write a guide now”.</div> : (
          <div>
            {articles.map((a) => (
              <div key={a.id} style={{ padding: "12px 16px", borderTop: "1px solid rgba(255,255,255,.06)" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <Tag kind={ST[a.status]}>{a.status}</Tag>
                  <b>{a.status === "published" ? <a href={a.link} target="_blank" rel="noreferrer">{a.title}</a> : a.title}</b>
                  <span className="xs" style={{ color: C.dim }}>{a.keyword} · {ago(a.created_at)}</span>
                </div>
                {a.note && <div className="small" style={{ color: C.warn, marginTop: 4 }}>{a.note}</div>}
                {(a as any).old_title && <div className="xs" style={{ color: C.dim, marginTop: 4 }}>Title improved {ago((a as any).title_tuned_at)} to get more clicks (was: {(a as any).old_title})</div>}
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                  <button className="btn sm" onClick={() => { setOpen(open === a.id ? null : a.id); setEdit(null); }}>{open === a.id ? "Close" : "Read"}</button>
                  <button className="btn sm" onClick={() => { setOpen(a.id); setEdit({ title: a.title, description: a.description, body: a.body }); }}>Edit</button>
                  {a.status !== "published" && <button className="btn sm primary" onClick={() => act(`p${a.id}`, () => api("PATCH", `/api/seo/articles/${a.id}`, { status: "published" }), "Published")}>Publish</button>}
                  {a.status === "published" && <button className="btn sm" onClick={() => act(`h${a.id}`, () => api("PATCH", `/api/seo/articles/${a.id}`, { status: "hidden" }), "Hidden from the website")}>Hide</button>}
                  <button className="btn sm red" onClick={() => setModal({ title: "Delete this guide?", danger: true, cta: "Delete", body: a.title, run: async () => { await api("DELETE", `/api/seo/articles/${a.id}`); reload(); } })}>Delete</button>
                </div>
                {open === a.id && (edit ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
                    <input className="input" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
                    <textarea className="input" rows={2} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
                    <textarea className="input mono" rows={18} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <button className="btn primary sm" onClick={() => act(`e${a.id}`, async () => { const r = await api("PATCH", `/api/seo/articles/${a.id}`, edit); setEdit(null); return r; }, "Saved")}>Save</button>
                      <button className="btn sm" onClick={() => setEdit(null)}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div style={{ marginTop: 10, whiteSpace: "pre-wrap", lineHeight: 1.55, maxHeight: 420, overflow: "auto", fontSize: 13.5 }}>
                    <i>{a.description}</i>{"\n\n"}{a.body}{a.faq.length ? `\n\nQuestions people ask\n${a.faq.map((f) => `• ${f.q}\n  ${f.a}`).join("\n")}` : ""}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title={`Search phrases (${waiting.length} waiting)`} note="What people type into Google or ask ChatGPT. One guide is written for each.">
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <textarea className="input" rows={3} placeholder={"One per line, e.g.\nhow to register a .com.ng domain\nschool result portal in Abuja"} value={phrases} onChange={(e) => setPhrases(e.target.value)} />
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button className="btn primary sm" disabled={!phrases.trim()} onClick={() => act("add", async () => {
              const r = await api("POST", "/api/seo/keywords", { keywords: phrases.split("\n").map((x) => x.trim()).filter((x) => x.length >= 4).slice(0, 50) }); setPhrases(""); return r;
            }, "Added")}>Add phrases</button>
            <button className="btn sm" disabled={!data.ai || busy === "suggest"} onClick={() => act("suggest", () => api("POST", "/api/seo/keywords/suggest"), "New phrases added by the AI")}>{busy === "suggest" ? "Thinking…" : "Let the AI suggest 15 more"}</button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 360, overflow: "auto" }}>
            {(data.keywords as Keyword[]).map((k) => (
              <div key={k.id} className="small" style={{ display: "flex", gap: 8, alignItems: "center", opacity: k.status === "waiting" ? 1 : 0.55 }}>
                <span style={{ flex: 1 }}>{k.keyword}{k.page && <span style={{ color: C.dim }}> → {k.page}</span>}</span>
                <span className="xs" style={{ color: C.dim }}>{k.status === "written" ? "written" : k.status === "skipped" ? "skipped" : k.source === "ai" ? "AI idea" : k.source === "owner" ? "yours" : "starter"}</span>
                {k.status === "waiting" && <button className="btn sm" onClick={() => act(`k${k.id}`, () => api("POST", `/api/seo/keywords/${k.id}/skip`), "Skipped")}>Skip</button>}
                {k.status === "skipped" && <button className="btn sm" onClick={() => act(`k${k.id}`, () => api("POST", `/api/seo/keywords/${k.id}/restore`), "Back in the queue")}>Restore</button>}
              </div>
            ))}
          </div>
        </div>
      </Card>

      <QuickCheck />

      <FixWriterCard />

      <OutreachHistory {...outreach} />

      <Card title={`Free scans (${data.scans30.scans} in 30 days · ${data.scans30.leads} asked for help)`} note="From royalmancloud.com/seo-scan. People who asked for help come first: contact them. Your own scans are in the box at the top of this page.">
        {data.scans.length === 0 ? <span className="small">No scans yet. Share royalmancloud.com/seo-scan on WhatsApp, LinkedIn and in ads.</span> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 620, overflow: "auto" }}>
            {data.scans.map((x: any) => (
              <div key={x.id} className="small" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <b style={{ color: x.score == null ? C.dim : x.score >= 80 ? C.ok : x.score >= 50 ? C.warn : C.bad, minWidth: 34 }}>{x.score ?? "—"}</b>
                <a href={x.link} target="_blank" rel="noreferrer" className="mono">{x.domain}</a>
                {x.email ? <span>· <b>{x.name}</b> {x.email}{x.phone ? ` · ${x.phone}` : ""}</span> : <span style={{ color: C.dim }}>· no details left</span>}
                <span className="xs" style={{ color: C.dim }}>{ago(x.created_at)}</span>
                <EmailedTag emails={outreach.emails} domain={x.domain} />
                {x.status === "done" && x.score < 100 && <button className="btn sm primary" onClick={() => setPitch(pitch?.id === x.id ? null : { id: x.id, domain: x.domain, phone: x.phone ?? "", email: x.email ?? "", text: clientMessage(x, data.packages.find((p: any) => p.id === "seo-setup")?.price ?? null) })}>Message client</button>}
                {x.email && <button className="btn sm" onClick={() => act(`c${x.id}`, () => api("POST", `/api/seo/scans/${x.id}/contacted`), "Saved")}>{x.contacted ? "Contacted ✓" : "Mark contacted"}</button>}
                <button className="btn sm" onClick={() => window.confirm(`Delete ${x.domain} from this list? Its report link will stop working.`) && act(`d${x.id}`, () => api("DELETE", `/api/seo/scans/${x.id}`), "Deleted")}>Delete</button>
                {pitch?.id === x.id && (() => {
                  const digits = pitch!.phone.replace(/\D/g, "").replace(/^0/, "234");
                  return (
                    <div style={{ flexBasis: "100%", display: "grid", gap: 6 }}>
                      <textarea className="input" rows={11} value={pitch!.text} onChange={(e) => setPitch({ ...pitch!, text: e.target.value })} aria-label="Message to the client" style={{ width: "100%", height: "auto" }} />
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <input className="input" inputMode="tel" placeholder="Client's WhatsApp number" value={pitch!.phone} onChange={(e) => setPitch({ ...pitch!, phone: e.target.value })} style={{ flex: "1 1 180px" }} />
                        <a className="btn sm primary" target="_blank" rel="noreferrer" href={`https://wa.me/${digits}?text=${encodeURIComponent(pitch!.text)}`}>Send on WhatsApp</a>
                        <button className="btn sm" onClick={() => navigator.clipboard.writeText(pitch!.text).then(() => toast("Copied"))}>Copy</button>
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <input className="input" type="email" placeholder="Client's email address" value={pitch!.email} onChange={(e) => setPitch({ ...pitch!, email: e.target.value })} style={{ flex: "1 1 180px" }} />
                        <button className="btn sm primary" disabled={!pitch!.email.includes("@")} onClick={async () => { if (await run(() => api("POST", "/api/outreach/email", { to: pitch!.email.trim(), subject: `Your website ${pitch!.domain}`, body: pitch!.text, domain: pitch!.domain }), `Emailed to ${pitch!.email.trim()}`)) outreach.reload(); }}>Send email</button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Page check" note={data.audit ? `Checked ${ago(data.audit.at)} · ${data.audit.pages.length} pages` : "Runs daily once the engine is on"}>
        {!data.audit ? <span className="small">Not checked yet.</span> : issues.length === 0 ? <span className="small" style={{ color: C.ok }}>Every page answers, with a title, a description and one main heading.</span> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {issues.map((p: any) => <div key={p.path} className="small"><b className="mono">{p.path}</b> <span style={{ color: C.warn }}>{p.issues.join(" · ")}</span></div>)}
          </div>
        )}
      </Card>

      <Card title="Sent to search engines">
        {data.pings.length === 0 ? <span className="small">Nothing sent yet.</span> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {data.pings.map((p: any, i: number) => <div key={i} className="small"><span style={{ color: p.ok ? C.ok : C.warn }}>{p.ok ? "✓" : "!"}</span> {ago(p.at)} · IndexNow (Bing, ChatGPT, Yandex) · {p.detail}</div>)}
          </div>
        )}
      </Card>

      <Rules title="How it keeps you honest" items={[
        "Guides are written only from today's prices and pages. A price that isn't on the list keeps the guide as a draft.",
        "Links go only to your own pages. Other companies are never named.",
        "Google ranks helpful pages, not many pages: a few good guides a week beats dozens of thin ones.",
        "Results take weeks: Google and Bing usually show new guides within 1–4 weeks, and they climb as people read them.",
      ]} />
    </div>
  );
}

// ---- Paying SEO clients ----
const naira = (k: number) => `₦${(k / 100).toLocaleString("en-NG")}`;
function Clients({ data, reload }: { data: any; reload: () => void }) {
  const { setModal, modalEl, toast, run } = useActions();
  const [open, setOpen] = useState<string | null>(null);
  const [facts, setFacts] = useState<Record<string, string>>({});
  const [read, setRead] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const act = async (key: string, fn: () => Promise<any>, done: string) => { setBusy(key); await run(fn, done); setBusy(""); reload(); };
  const clients: any[] = data.clients ?? [];
  const add = () => setModal({
    title: "Add an SEO client", cta: "Add",
    body: "For a client who paid you directly. Clients who buy an SEO package on the website are added by themselves.",
    fields: [{ key: "name", label: "Business name" }, { key: "url", label: "Website", placeholder: "theirbusiness.com.ng" },
      { key: "plan", label: "Plan", options: ["monthly", "setup"] }, { key: "customerEmail", label: "Their customer account email (optional, for the monthly report)", type: "email" }],
    run: async (v) => { await api("POST", "/api/seo/clients", { name: v.name, url: v.url, plan: v.plan || "monthly", customerEmail: v.customerEmail || undefined }); toast("Client added — it's checked within 10 minutes"); reload(); },
  });
  const copy = (a: any) => { navigator.clipboard?.writeText(`# ${a.title}\n\n${a.body}${a.faq?.length ? `\n\n## Questions people ask\n\n${a.faq.map((f: any) => `### ${f.q}\n\n${f.a}`).join("\n\n")}` : ""}`); toast("Copied — paste it on the client's website"); };
  return (
    <Card title={`SEO clients (${clients.filter((c) => c.status === "active").length} active)`}
      note="Websites you look after for pay. Checked daily (alerts if down or the score drops), sent to Bing weekly once their key file is up; monthly plan: 2 article drafts a month for your approval and a report emailed to the client."
      action={<button className="btn sm primary" onClick={add}>Add client</button>}>
      {modalEl}
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="small" style={{ color: C.dim }}>
          Packages on your Services page: {(data.packages ?? []).map((p: any) => <span key={p.id}><b>{p.name}</b> {naira(p.price)}{p.billing === "monthly" ? " a month" : " one-time"} <Tag kind={p.active ? "ok" : "warn"}>{p.active ? "on sale" : "switched off"}</Tag>{" "}</span>)}
          {(data.packages ?? []).some((p: any) => !p.active) && <> — set the price and switch on in Client services → Packages.</>}
        </div>
        {clients.length === 0 && <span className="small">No clients yet. When someone buys an SEO package, or you add one, it shows here.</span>}
        {clients.map((c) => {
          const k = c.last_check, drafts = c.articles.filter((a: any) => a.status === "draft").length;
          return (
            <div key={c.id} style={{ display: "flex", flexDirection: "column", gap: 6, paddingBottom: 12, borderBottom: "1px solid rgba(255,255,255,.06)" }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <b>{c.name}</b><a className="small mono" href={c.url} target="_blank" rel="noreferrer">{c.url.replace(/^https:\/\//, "")}</a>
                <Tag kind={c.status === "active" ? "ok" : "dim"}>{c.status === "active" ? (c.plan === "monthly" ? "monthly" : "setup") : "paused"}</Tag>
                {c.score != null && <Tag kind={c.score >= 80 ? "ok" : c.score >= 50 ? "warn" : "bad"}>{c.score}/100{c.first_score != null && c.first_score !== c.score ? ` (was ${c.first_score})` : ""}</Tag>}
                {k && <Tag kind={k.keyOk ? "ok" : "warn"}>{k.keyOk ? "Bing connected" : "key file missing"}</Tag>}
                {drafts > 0 && <Tag kind="warn">{drafts} draft{drafts > 1 ? "s" : ""} to approve</Tag>}
                <span className="xs" style={{ color: C.dim }}>{c.customer_email ?? "no customer account"}{c.renews_at ? ` · paid until ${new Date(c.renews_at).toLocaleDateString("en-NG")}` : ""}{k ? ` · checked ${ago(k.at)}` : ""}</span>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button className="btn sm" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? "Close" : "Open"}</button>
                <button className="btn sm" disabled={busy === `c${c.id}`} onClick={() => act(`c${c.id}`, () => api("POST", `/api/seo/clients/${c.id}/check`, { ping: true }), "Checked")}>{busy === `c${c.id}` ? "Checking…" : "Check now"}</button>
                <button className="btn sm" disabled={!data.ai || busy === `w${c.id}`} onClick={() => setModal({ title: `Write an article for ${c.name}`, cta: "Write it", body: "Written only from the facts you saved for this client; kept as a draft for you.",
                  fields: [{ key: "topic", label: "Search question (optional)", placeholder: "e.g. how much is a wedding cake in Lagos" }],
                  run: async (v) => { const r = await api("POST", `/api/seo/clients/${c.id}/write`, v.topic?.trim() ? { topic: v.topic.trim() } : {}); toast(r.note ?? `Draft ready: ${r.title}`); reload(); } })}>Write article</button>
                {c.customer_id && <button className="btn sm" onClick={async () => { const r = await api("GET", `/api/seo/clients/${c.id}/report`); setModal({ title: r.subject, cta: "Email it to the client", body: r.body, run: async () => { await api("POST", `/api/seo/clients/${c.id}/report`); toast("Report sent"); reload(); } }); }}>Report</button>}
                <button className="btn sm" onClick={() => act(`s${c.id}`, () => api("PATCH", `/api/seo/clients/${c.id}`, { status: c.status === "active" ? "paused" : "active" }), "Saved")}>{c.status === "active" ? "Pause" : "Resume"}</button>
                <button className="btn sm red" onClick={() => setModal({ title: `Remove ${c.name}?`, danger: true, cta: "Remove", body: "Its checks and article drafts are deleted. A paid order is not affected.", run: async () => { await api("DELETE", `/api/seo/clients/${c.id}`); reload(); } })}>Remove</button>
              </div>
              {open === c.id && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
                  <label className="small" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <b>Facts about the business</b>
                    <span className="xs" style={{ color: C.dim }}>What they sell, where, prices, how to order, opening hours. Articles use only these facts (at least a few lines).</span>
                    <textarea className="input" rows={5} value={facts[c.id] ?? c.facts} onChange={(e) => setFacts({ ...facts, [c.id]: e.target.value })} />
                  </label>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                    <button className="btn sm primary" disabled={facts[c.id] === undefined} onClick={() => act(`f${c.id}`, () => api("PATCH", `/api/seo/clients/${c.id}`, { facts: facts[c.id] }), "Facts saved")}>Save facts</button>
                    {c.customer_id && <label className="small"><input type="checkbox" checked={c.reports} onChange={(e) => act(`r${c.id}`, () => api("PATCH", `/api/seo/clients/${c.id}`, { reports: e.target.checked }), "Saved")} /> Email the monthly report by itself</label>}
                  </div>
                  {k?.error && <span className="small" style={{ color: C.warn }}>{k.error}</span>}
                  {k?.issues?.length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                    <b className="small">Problems to fix ({k.issues.length})</b>
                    {k.issues.slice(0, 12).map((i: any) => <span key={i.code} className="small"><Tag kind={i.level === "critical" ? "bad" : i.level === "important" ? "warn" : "dim"}>{i.level}</Tag> {i.title}{i.advice ? <span style={{ color: C.dim }}> — {i.advice}</span> : null}</span>)}
                  </div>}
                  {k?.pageProblems?.length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <b className="small">Pages to improve ({k.pageProblems.length} of {k.pages})</b>
                    {k.pageProblems.slice(0, 10).map((p: any) => <span key={p.path} className="small"><span className="mono">{p.path}</span> <span style={{ color: C.warn }}>{p.issues.join(" · ")}</span></span>)}
                  </div>}
                  {k && !k.keyOk && <span className="xs" style={{ color: C.dim }}>To connect this site to Bing/ChatGPT: put a file at {c.url}/indexnow-key.txt containing <span className="mono">{data.indexnowKey}</span>.</span>}
                  <b className="small">Articles ({c.articles.length})</b>
                  {c.articles.map((a: any) => (
                    <div key={a.id} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                        <Tag kind={a.status === "published" ? "ok" : a.status === "draft" ? "warn" : "dim"}>{a.status === "published" ? "approved" : a.status}</Tag>
                        <span className="small">{a.title}</span><span className="xs" style={{ color: C.dim }}>{ago(a.created_at)}</span>
                        <button className="btn sm" onClick={() => setRead(read === a.id ? null : a.id)}>{read === a.id ? "Close" : "Read"}</button>
                        {a.status === "draft" && <button className="btn sm primary" onClick={() => act(`a${a.id}`, () => api("PATCH", `/api/seo/articles/${a.id}`, { status: "published" }), "Approved")}>Approve</button>}
                        <button className="btn sm" onClick={() => copy(a)}>Copy</button>
                        <button className="btn sm red" onClick={() => act(`d${a.id}`, () => api("DELETE", `/api/seo/articles/${a.id}`), "Deleted")}>Delete</button>
                      </div>
                      {a.note && <span className="small" style={{ color: C.warn }}>{a.note}</span>}
                      {read === a.id && <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.55, maxHeight: 380, overflow: "auto", fontSize: 13.5 }}><i>{a.description}</i>{"\n\n"}{a.body}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

// ---- Search engines worldwide, who reads the site, and what people searched ----
function Reach({ data, reload }: { data: any; reload: () => void }) {
  const { toast } = useActions();
  const [busy, setBusy] = useState(false);
  const [eng, setEng] = useState<"google" | "bing">("google");
  const crawls: any[] = data.crawls ?? [];
  const seen = new Map(crawls.map((c) => [c.bot, c]));
  const sr = data.search ?? {};
  const st = sr.status ?? {};
  const total = (e: string) => (sr.totals ?? []).find((t: any) => t.engine === e);
  const pos = (n: number | null) => (n == null ? "—" : n.toFixed(1));
  const sync = async () => { setBusy(true); try { const r = await api("POST", "/api/seo/search/sync"); toast(r.added ? `Updated · ${r.added} new phrase${r.added > 1 ? "s" : ""} added` : "Updated"); reload(); } catch (e: any) { toast(e.message, true); } setBusy(false); };
  const status = (e: "google" | "bing") => {
    const x = st[e];
    if (!x) return <Tag>not checked yet</Tag>;
    if (x.connected) return <Tag kind="ok">connected · {x.queries} phrases</Tag>;
    if (x.error) return <Tag kind="bad">{x.error}</Tag>;
    return <Tag kind="warn">{x.reason === "no key" ? "not connected" : x.reason}</Tag>;
  };
  const idx = data.index;
  const [checking, setChecking] = useState(false);
  const checkIndex = async () => { setChecking(true); try { const r = await api("POST", "/api/seo/index/check"); toast(`Asked Google about ${r.asked} page${r.asked === 1 ? "" : "s"} · ${r.indexed} of ${r.total} in Google`); reload(); } catch (e: any) { toast(e.message, true); } setChecking(false); };
  return (
    <>
      <Card title="Pages in Google" note="Every page in your sitemap, asked of Google each day (Search Console). Pages not in Google yet are listed with what helps.">
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {!idx ? <span className="small">Not checked yet — the SEO engine asks Google once a day, or press the button.</span> : (
            <>
              <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
                <b style={{ fontSize: 22 }}>{idx.indexed} of {idx.total}</b>
                <span className="small">pages of {idx.site} are in Google{idx.checked < idx.total ? ` (${idx.total - idx.checked} not asked yet)` : ""}</span>
                <Tag kind={idx.missing.length ? "warn" : "ok"}>{idx.missing.length ? `${idx.missing.length} not in Google yet` : "every page is in Google"}</Tag>
                <span className="xs" style={{ color: C.dim }}>checked {ago(idx.at)}</span>
              </div>
              {idx.missing.map((m: any) => (
                <div key={m.url} style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap", paddingTop: 6, borderTop: "1px solid rgba(255,255,255,.06)" }}>
                  <a className="mono small" href={m.url} target="_blank" rel="noreferrer" style={{ minWidth: 220 }}>{m.url.replace(/^https:\/\/[^/]+/, "") || "/"}</a>
                  <Tag kind="warn">{m.state}</Tag>
                  {m.why && <span className="xs" style={{ color: C.dim, flex: "1 1 240px" }}>{m.why}</span>}
                </div>
              ))}
            </>
          )}
          <button className="btn" style={{ alignSelf: "flex-start" }} disabled={checking} onClick={checkIndex}>{checking ? "Asking Google… (a few minutes)" : "Ask Google now"}</button>
        </div>
      </Card>

      <Card title="Search engines and AI assistants worldwide" note="Where people search, how your website reaches each one, and when each last read it (from their visits).">
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {(data.engines ?? []).map((e: any) => {
            const last = e.bots.map((b: string) => seen.get(b)).filter(Boolean).sort((x: any, y: any) => +new Date(y.last_at) - +new Date(x.last_at))[0] as any;
            const hits = e.bots.reduce((n: number, b: string) => n + ((seen.get(b) as any)?.hits ?? 0), 0);
            return (
              <div key={e.name} style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap", paddingBottom: 6, borderBottom: "1px solid rgba(255,255,255,.06)" }}>
                <b style={{ minWidth: 220 }}>{e.name}</b>
                <span className="xs" style={{ color: C.dim, flex: "1 1 220px" }}>{e.share} · {e.how}</span>
                {last ? <Tag kind="ok">read {ago(last.last_at)} · {hits} visits in 30 days</Tag> : <Tag kind={e.name === "Baidu" ? "dim" : "warn"}>{e.name === "Baidu" ? "not targeted" : "no visit seen yet"}</Tag>}
              </div>
            );
          })}
          <span className="xs" style={{ color: C.dim }}>Visits are counted from today. Search engines come back every few days; new AI crawlers can take weeks to find a site.</span>
        </div>
      </Card>

      <Card title={`Who reads your website (${crawls.reduce((n, c) => n + c.hits, 0)} visits in 30 days)`} flush>
        {crawls.length === 0 ? <div style={{ padding: 16 }} className="small">No visits counted yet — they appear here as search engines and AI assistants read your pages.</div> : crawls.map((c) => (
          <div key={c.bot} style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap", padding: "8px 16px", borderTop: "1px solid rgba(255,255,255,.06)" }}>
            <b style={{ minWidth: 170 }}>{c.bot}</b>
            <span className="small" style={{ color: C.dim, flex: "1 1 240px" }}>{c.what}</span>
            <span className="small">{c.hits} visits{c.week ? ` · ${c.week} this week` : ""}</span>
            <span className="xs mono" style={{ color: C.dim }}>{c.last_path} · {ago(c.last_at)}</span>
          </div>
        ))}
      </Card>

      <Card title="What people searched before finding you" note="Real searches from Google and Bing over the last 28 days: how often you were shown, clicked, and your average position (1 = top). Updated daily."
        action={<button className="btn sm" disabled={busy} onClick={sync}>{busy ? "Updating…" : "Update now"}</button>}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            {(["google", "bing"] as const).map((e) => (
              <div key={e} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <b>{e === "google" ? "Google" : "Bing"}</b>{status(e)}
                {total(e) && <span className="small">{total(e).clicks} clicks · {total(e).impressions} times shown</span>}
              </div>
            ))}
          </div>
          {!sr.googleReady && <div className="small" style={{ color: C.dim, lineHeight: 1.5 }}>
            <b style={{ color: "inherit" }}>Connect Google</b> (one time, about 10 minutes): in Google Cloud Console create a project, turn on the <i>Google Search Console API</i>, create a <i>service account</i> and download its JSON key. Save that file on your Desktop as <span className="mono">google-search-console.json</span> and tell Claude — it moves it to the server without showing it. Then in Search Console → Settings → Users and permissions, add the service account's email{sr.googleEmail ? <> (<span className="mono">{sr.googleEmail}</span>)</> : null} with <b>Full</b> permission.
          </div>}
          {!sr.bingReady && <div className="small" style={{ color: C.dim, lineHeight: 1.5 }}>
            <b style={{ color: "inherit" }}>Connect Bing</b> (2 minutes): in Bing Webmaster Tools add royalmancloud.com (Import from Google is one click), then Settings → API access → API key. Save it on your Desktop in <span className="mono">bing.txt</span> as <span className="mono">BING_WEBMASTER_API_KEY=…</span> and tell Claude.
          </div>}
          {(sr.close ?? []).length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <b className="small">Close to the top — shown, but not yet in the first results ({sr.close.length})</b>
            <span className="xs" style={{ color: C.dim }}>These become search phrases the AI writes guides for (up to 10 a day), to push you higher.</span>
            {sr.close.slice(0, 12).map((q: any) => <span key={q.engine + q.query} className="small">{q.query} <span style={{ color: C.dim }}>· {q.engine} · shown {q.impressions}× · position {pos(q.position)}{q.page ? ` · ${q.page}` : ""}</span></span>)}
          </div>}
          {(sr.top ?? []).length > 0 && <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", gap: 6 }}>{(["google", "bing"] as const).map((e) => <button key={e} className={`btn sm${eng === e ? " primary" : ""}`} onClick={() => setEng(e)}>{e === "google" ? "Google" : "Bing"}</button>)}</div>
            {sr.top.filter((q: any) => q.engine === eng).slice(0, 25).map((q: any) => (
              <div key={q.query} style={{ display: "flex", gap: 10, flexWrap: "wrap" }} className="small">
                <span style={{ flex: "1 1 260px" }}>{q.query}</span>
                <span style={{ color: C.dim }}>{q.clicks} clicks · {q.impressions} shown · position {pos(q.position)}</span>
              </div>
            ))}
          </div>}
        </div>
      </Card>
    </>
  );
}

// AI Visibility (GEO & AEO): which AI engines are connected, the two plans, and every website on a plan.
function AiVisibility() {
  const { data, reload } = useApi<{ engines: Record<string, boolean>; claudeOff: boolean; claudeOwnKey: boolean; packages: { id: string; price: number; active: boolean }[]; sites: any[] }>("/api/seo/ai-visibility", { interval: 120000 });
  const toast = useToast();
  const [keys, setKeys] = useState<Record<string, string>>({});
  // The website whose fixes are open below its row, and what is being done right now.
  const [openId, setOpenId] = useState<string | null>(null);
  const [fixes, setFixes] = useState<any[] | null>(null);
  const [busyFix, setBusyFix] = useState<string | null>(null);
  const loadFixes = async (id: string) => { try { setFixes((await api("GET", `/api/seo/ai-visibility/${id}/fixes`)).fixes); } catch (e: any) { toast(e.message, true); } };
  const toggle = (id: string) => { if (openId === id) { setOpenId(null); return; } setOpenId(id); setFixes(null); void loadFixes(id); };
  const fixAct = async (siteId: string, key: string, call: () => Promise<any>, done: (r: any) => string) => {
    setBusyFix(key);
    try { const r = await call(); toast(done(r)); await loadFixes(siteId); reload(); } catch (e: any) { toast(e.message, true); } finally { setBusyFix(null); }
  };
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); toast("Copied"); } catch { toast("Couldn't copy — select the text instead", true); } };
  const shown = (f: any) => { if (f.kind !== "faq") return String(f.content ?? ""); try { return JSON.parse(f.content).map((x: any) => `${x.q}\n${x.a}`).join("\n\n"); } catch { return String(f.content ?? ""); } };
  if (!data) return null;
  const where: Record<string, string> = { perplexity: "perplexity.ai → Settings → API", gemini: "aistudio.google.com → Get API key", chatgpt: "platform.openai.com → API keys", claude: "optional: the server's Anthropic key is used", serper: "serper.dev → API key (Google rankings)" };
  const saveKey = async (engine: string, key: string) => {
    try { await api("PUT", "/api/seo/ai-visibility/keys", { engine, key }); setKeys({ ...keys, [engine]: "" }); toast(key ? "Key saved (sealed) — answer tracking starts within the hour" : "Key removed"); reload(); }
    catch (e: any) { toast(e.message, true); }
  };
  const naira = (k: number) => "₦" + (k / 100).toLocaleString("en-NG");
  const name: Record<string, string> = { perplexity: "Perplexity", gemini: "Google Gemini", chatgpt: "ChatGPT", claude: "Claude", serper: "Google rankings" };
  const off = Object.entries(data.engines).every(([e, x]) => e === "serper" || !x);
  const claudeSwitch = async (offNow: boolean) => {
    try { await api("PUT", "/api/seo/ai-visibility/keys", { engine: "claude", off: offNow }); toast(offNow ? "Claude switched off in the tracker" : "Claude switched on in the tracker"); reload(); } catch (e: any) { toast(e.message, true); }
  };
  return (
    <Card title={`AI Visibility · GEO & AEO (${data.sites.filter((s) => s.status === "active").length} active)`} flush
      note="Websites on an AI Visibility plan (and Monthly SEO clients, who get Starter free). Checked weekly; AI answers tracked weekly once an engine is connected.">
      <div style={{ padding: "12px 16px", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {Object.entries(data.engines).map(([e, on]) => <Tag key={e} kind={on ? "ok" : "warn"}>{name[e] ?? e}: {on ? "connected" : "no key"}</Tag>)}
        {data.packages.map((p) => <Tag key={p.id} kind={p.active ? "ok" : "dim"}>{p.id === "ai-visibility" ? "Starter" : "Business"} {naira(p.price)}/month · {p.active ? "on sale" : "off"}</Tag>)}
      </div>
      <div style={{ padding: "0 16px 12px", display: "grid", gap: 8 }}>
        {Object.entries(data.engines).map(([e, on]) => (
          <form key={e} className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={(ev) => { ev.preventDefault(); if (keys[e]) void saveKey(e, keys[e]); }}>
            <span style={{ width: 130 }}>{name[e] ?? e} key</span>
            <input className="input" type="password" autoComplete="off" style={{ flex: "1 1 240px" }} placeholder={on ? "Connected — paste a new key to replace it" : `From ${where[e]}`} value={keys[e] ?? ""} onChange={(ev) => setKeys({ ...keys, [e]: ev.target.value.trim() })} />
            <button className="btn sm primary" disabled={!keys[e]}>Save</button>
            {on && (e !== "claude" || data.claudeOwnKey) && <button type="button" className="btn sm" onClick={() => { if (confirm(`Remove the ${name[e] ?? e} key?`)) void saveKey(e, ""); }}>Remove</button>}
            {e === "claude" && <button type="button" className="btn sm" onClick={() => claudeSwitch(!data.claudeOff)}>{data.claudeOff ? "Switch on" : "Switch off"}</button>}
          </form>
        ))}
        <div className="note">Claude asks with web search on the server&apos;s Anthropic key; its cost shows under AI services as &quot;AI Visibility tracker&quot;, where you can set a monthly cap. Google rankings use Serper.dev (2,500 free searches, then about $1 per 1,000): one search per keyword per week.</div>
        <div className="note">Keys are stored sealed and never shown again. Each answer checked costs about ₦10–₦50 on that company&apos;s bill.{off ? " Switch the plans on in Client services when you're ready to sell them." : ""}</div>
      </div>
      {!data.sites.length ? <div className="empty">No websites yet.</div> : (
        <table className="t"><thead><tr><th>Website</th><th>Plan</th><th>AI score</th><th>Questions</th><th>Fixes</th><th>Checked</th><th></th></tr></thead>
          <tbody>{data.sites.map((s) => (<Fragment key={s.id}>
            <tr style={{ opacity: s.status === "active" ? 1 : 0.55 }}>
              <td><b>{s.url.replace(/^https:\/\//, "")}</b><div className="note">{s.email ?? "—"}</div></td>
              <td>{s.plan}{s.status !== "active" ? " (paused)" : ""}</td>
              <td>{s.ai_score ?? "—"}{s.first_ai_score != null && s.ai_score != null ? <span className="note"> from {s.first_ai_score}</span> : null}</td>
              <td>{s.questions}</td>
              <td>{s.waiting ? <Tag kind="gold">{s.waiting} waiting for OK</Tag> : null} {s.manual ? <Tag kind="dim">{s.manual} to paste — offer to do it</Tag> : null}</td>
              <td className="note">{s.checked_at ? ago(s.checked_at) : "not yet"}</td>
              <td style={{ whiteSpace: "nowrap" }}>
                <button className={`btn sm ${s.waiting || s.manual ? "primary" : ""}`} onClick={() => toggle(s.id)}>{openId === s.id ? "Close" : s.waiting || s.manual ? "Fix now" : "Fixes"}</button>{" "}
                <button className="btn sm" disabled={busyFix === `chk${s.id}`} onClick={() => fixAct(s.id, `chk${s.id}`, () => api("POST", `/api/seo/ai-visibility/${s.id}/check`), (r) => `Checked: AI score ${r.aiScore ?? "—"}`)}>{busyFix === `chk${s.id}` ? "Checking…" : "Check now"}</button>
              </td>
            </tr>
            {openId === s.id && (
              <tr><td colSpan={7} style={{ background: "var(--panel-2, rgba(255,255,255,.03))" }}>
                {!fixes ? <span className="note">Loading…</span> : !fixes.length ? <span className="note">No fixes for this website: nothing to do. Press Check now after changing the website.</span> : (
                  <div style={{ display: "grid", gap: 12 }}>
                    {fixes.map((f) => (
                      <div key={f.id} style={{ display: "grid", gap: 6 }}>
                        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                          <b style={{ textTransform: "capitalize" }}>{f.name}</b>
                          <Tag kind={f.status === "applied" ? "ok" : f.status === "failed" ? "bad" : f.status === "manual" ? "warn" : f.status === "applying" ? "dim" : "gold"}>{f.status === "draft" ? "waiting for OK" : f.status === "manual" ? "to paste on the website" : f.status}</Tag>
                          {["draft", "failed"].includes(f.status) && <button className="btn sm primary" disabled={!!busyFix || s.status !== "active"} onClick={() => fixAct(s.id, f.id, () => api("POST", `/api/seo/ai-visibility/${s.id}/fixes/${f.id}/approve`), (r) => r.status === "applied" ? "Fixed on the website" : r.status === "applying" ? "Sent to the website — done within the hour" : "Ready to paste: copy it to the website, then press Mark done")}>{busyFix === f.id ? "Applying…" : "Approve & fix"}</button>}
                          {f.status === "manual" && <button className="btn sm" onClick={() => copy(f.kind === "faq" ? shown(f) : String(f.content ?? ""))}>Copy</button>}
                          {f.status === "manual" && <button className="btn sm primary" disabled={!!busyFix} onClick={() => fixAct(s.id, f.id, () => api("POST", `/api/seo/ai-visibility/${s.id}/fixes/${f.id}/done`), () => "Marked done — press Check now to update the score")}>Mark done</button>}
                          {["draft", "failed", "manual"].includes(f.status) && <button className="btn sm" disabled={!!busyFix} onClick={() => fixAct(s.id, f.id, () => api("POST", `/api/seo/ai-visibility/${s.id}/fixes/${f.id}/dismiss`), () => "Removed")}>Not needed</button>}
                        </div>
                        {f.note && <div className="note">{f.note}</div>}
                        {f.status !== "applied" && <pre style={{ whiteSpace: "pre-wrap", maxHeight: 220, overflow: "auto", margin: 0, fontSize: 12.5 }}>{shown(f)}</pre>}
                      </div>
                    ))}
                  </div>
                )}
              </td></tr>
            )}
          </Fragment>))}</tbody></table>
      )}
    </Card>
  );
}
