"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Rules, Tag, Toggle, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

type Article = { id: number; slug: string; keyword: string | null; title: string; description: string; body: string; faq: { q: string; a: string }[]; status: string; note: string | null; created_at: string; published_at: string | null; link: string };
type Keyword = { id: number; keyword: string; page: string | null; source: string; status: string };
const ST: Record<string, string> = { published: "ok", draft: "warn", hidden: "dim" };

const STEPS: [string, string, string, string][] = [
  ["google", "Google Search Console", "https://search.google.com/search-console",
    "Sign in with your Google account → Add property → Domain → royalmancloud.com. Google gives a TXT line: add it in Cloudflare → DNS (or send it to Claude). Then Sitemaps → enter sitemap.xml → Submit. Google then reads every new guide by itself."],
  ["bing", "Bing Webmaster Tools (ChatGPT search uses Bing)", "https://www.bing.com/webmasters",
    "Sign in → Import from Google Search Console (one click once step 1 is done). The engine already tells Bing about every new page through IndexNow, so ChatGPT and Copilot see them within days."],
  ["business", "Google Business Profile (shows you on Google Maps)", "https://business.google.com",
    "Add Royalman Cloud with your Abuja address, WhatsApp number and royalmancloud.com. Ask happy customers for a Google review: reviews are the biggest reason a business shows up for \"near me\" searches."],
];

export default function Seo() {
  const { data, error, reload } = useApi<any>("/api/seo", { interval: 60000 });
  const can = useCan();
  const { setModal, modalEl, toast, run } = useActions();
  const [open, setOpen] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ title: string; description: string; body: string } | null>(null);
  const [phrases, setPhrases] = useState("");
  const [busy, setBusy] = useState("");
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
            <a className="btn" href={data.links.blog} target="_blank" rel="noreferrer">Open the guides page</a>
          </div>
        </div>
      </Card>

      <Card title="Your websites" note="Each one checked daily from its sitemap; sent to Bing and ChatGPT weekly once its key file is up."
        action={<div style={{ display: "flex", gap: 6 }}>
          <button className="btn sm" disabled={busy === "sites"} onClick={() => act("sites", () => api("POST", "/api/seo/sites/check", {}), "Websites checked")}>{busy === "sites" ? "Checking…" : "Check now"}</button>
          <button className="btn sm" disabled={busy === "sitesping"} onClick={() => act("sitesping", () => api("POST", "/api/seo/sites/check", { ping: true }), "Checked and sent")}>{busy === "sitesping" ? "Sending…" : "Check and send to Bing"}</button>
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
                {bad.slice(0, 8).map((p: any) => <div key={p.path} className="small"><span className="mono">{p.path}</span> <span style={{ color: C.warn }}>{p.issues.join(" · ")}</span></div>)}
                {bad.length > 8 && <span className="xs" style={{ color: C.dim }}>…and {bad.length - 8} more pages</span>}
              </div>
            );
          })}
          <span className="xs" style={{ color: C.dim }}>To connect a website to Bing/ChatGPT: serve a file at /indexnow-key.txt containing <span className="mono">{data.indexnowKey}</span>.</span>
        </div>
      </Card>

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

      <Card title={`Free scans (${data.scans30.scans} in 30 days · ${data.scans30.leads} asked for help)`} note="From royalmancloud.com/seo-scan. People who asked for help come first: contact them.">
        {data.scans.length === 0 ? <span className="small">No scans yet. Share royalmancloud.com/seo-scan on WhatsApp, LinkedIn and in ads.</span> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 420, overflow: "auto" }}>
            {data.scans.map((x: any) => (
              <div key={x.id} className="small" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <b style={{ color: x.score == null ? C.dim : x.score >= 80 ? C.ok : x.score >= 50 ? C.warn : C.bad, minWidth: 34 }}>{x.score ?? "—"}</b>
                <a href={x.link} target="_blank" rel="noreferrer" className="mono">{x.domain}</a>
                {x.email ? <span>· <b>{x.name}</b> {x.email}{x.phone ? ` · ${x.phone}` : ""}</span> : <span style={{ color: C.dim }}>· no details left</span>}
                <span className="xs" style={{ color: C.dim }}>{ago(x.created_at)}</span>
                {x.email && <button className="btn sm" onClick={() => act(`c${x.id}`, () => api("POST", `/api/seo/scans/${x.id}/contacted`), "Saved")}>{x.contacted ? "Contacted ✓" : "Mark contacted"}</button>}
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
