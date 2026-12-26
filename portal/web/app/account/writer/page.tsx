"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Version = { title: string; body: string };
type Extras = { versions?: Version[]; seo?: { metaTitle: string; metaDescription: string; slug: string; faqs: { q: string; a: string }[] }; picture?: { idea: string; alt: string }; previous?: Version };
type Check = { score: number; words: number; checks: { ok: boolean; label: string }[] };
type Draft = { id: string; kind: string; brief: { topic: string; language: string; tone: string; keywords?: string[] }; title: string; body: string; status: "draft" | "approved"; at: string; approvedAt: string | null; extras: Extras; seoCheck: Check | null };
type PlanItem = { day: number; kind: string; topic: string; angle: string; draftId?: string };
type Plan = { id: string; goal: string; month: string; items: PlanItem[]; at: string };
type Profile = { business: string; industry: string; audience: string; location: string; contact: string; tone: string; language: string; about: string; facts: string; avoid: string };
type Kind = { id: string; name: string; versions: boolean; seo: boolean };
type Data = { onSale: boolean; ready: boolean; monthly: number; used: number; rewrites: number; rewritesUsed: number; emailVerified: boolean; profile: Partial<Profile>;
  kinds: Kind[]; tones: string[]; lengths: string[]; languages: string[]; drafts: Draft[]; plans: Plan[] };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const EMPTY_PROFILE: Profile = { business: "", industry: "", audience: "", location: "", contact: "", tone: "", language: "", about: "", facts: "", avoid: "" };
const nextMonth = () => { const d = new Date(); d.setMonth(d.getMonth() + 1, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const monthName = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const copyText = async (t: string) => { await navigator.clipboard?.writeText(t).catch(() => {}); };

// Account → AI content writer: drafts only. The customer edits, approves and copies or downloads; nothing is published for them.
export default function Writer() {
  const toast = useToast();
  const { data, error, reload } = useApi<Data>("/api/account/writer");
  const [tab, setTab] = useState<"write" | "plan" | "profile">("write");
  const [f, setF] = useState({ kind: "blog", topic: "", business: "", industry: "", audience: "", tone: "", length: "medium", language: "", keywords: "", facts: "", versions: 3 });
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<Draft | null>(null);
  const [planFor, setPlanFor] = useState<{ id: string; index: number } | null>(null);
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const left = Math.max(0, data.monthly - data.used);
  const rwLeft = Math.max(0, data.rewrites - data.rewritesUsed);
  const kind = data.kinds.find((k) => k.id === f.kind);
  const kindName = (id: string) => data.kinds.find((k) => k.id === id)?.name ?? id;
  const p = data.profile ?? {};

  const write = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy("write");
    try {
      const d = await api<Draft>("POST", "/api/account/writer", { ...f, versions: kind?.versions ? f.versions : 1,
        keywords: f.keywords.split(",").map((k) => k.trim()).filter(Boolean).slice(0, 8), ...(planFor ? { plan: planFor } : {}) });
      setOpen(d); setPlanFor(null); reload();
      setTimeout(() => document.getElementById("draft")?.scrollIntoView({ behavior: "smooth" }), 50);
    } catch (x: any) { toast(x.message); } finally { setBusy(""); }
  };
  const fromPlan = (plan: Plan, i: number) => {
    const it = plan.items[i];
    setF({ ...f, kind: it.kind, topic: it.topic.slice(0, 300), facts: it.angle ? `Angle: ${it.angle}` : f.facts });
    setPlanFor({ id: plan.id, index: i }); setTab("write");
    setTimeout(() => document.getElementById("write-form")?.scrollIntoView({ behavior: "smooth" }), 50);
  };
  const field = (k: keyof typeof f) => ({ value: f[k] as string, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value }) });
  const tabBtn = (id: typeof tab, label: string) => <button type="button" className={`btn sm ${tab === id ? "primary" : "ghost"}`} onClick={() => setTab(id)}>{label}</button>;

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>AI content writer</h1>
        <p className="soft small">Blog posts, web pages, product listings, social posts, ads, WhatsApp and SMS messages, emails, job adverts, press releases and video scripts, written for your business in your voice and language. You get a draft: check it, fill in anything in [brackets], approve it and publish it yourself. Nothing is posted for you.</p>
        {!data.onSale ? <p className="muted small" style={{ margin: 0 }}>The content writer opens soon.</p>
          : <p className="small" style={{ margin: 0 }}><b>{left}</b> of {data.monthly} drafts and <b>{rwLeft}</b> of {data.rewrites} rewrites left this month.</p>}
      </div>
      {data.onSale && (
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          {tabBtn("write", "Write")}{tabBtn("plan", "Month plan")}{tabBtn("profile", p.business ? "Business profile ✓" : "Business profile")}
        </div>
      )}

      {data.onSale && tab === "profile" && <ProfileForm data={data} reload={reload} />}

      {data.onSale && tab === "plan" && <PlanTab data={data} left={left} reload={reload} onWrite={fromPlan} kindName={kindName} openDraft={(id) => { const d = data.drafts.find((x) => x.id === id); if (d) { setOpen(d); setTab("write"); } else toast("That draft was deleted"); }} />}

      {data.onSale && tab === "write" && (
        <form id="write-form" onSubmit={write} className="card stack" style={{ gap: 10 }}>
          {planFor && <span className="small">Writing an idea from your month plan. <button type="button" className="btn sm ghost" onClick={() => setPlanFor(null)}>Not from the plan</button></span>}
          {!p.business && <span className="small muted">Tip: fill in your <a href="#" onClick={(e) => { e.preventDefault(); setTab("profile"); }}>business profile</a> once and every draft uses your name, facts and voice.</span>}
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <label className="field" style={{ flex: "1 1 220px" }}>What to write<select className="input" {...field("kind")}>{data.kinds.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select></label>
            <label className="field" style={{ flex: "1 1 140px" }}>Language<select className="input" {...field("language")}><option value="">{p.language ? `${p.language} (profile)` : "English"}</option>{data.languages.map((l) => <option key={l}>{l}</option>)}</select></label>
            <label className="field" style={{ flex: "1 1 140px" }}>Tone<select className="input" {...field("tone")}><option value="">{p.tone ? `${cap(p.tone)} (profile)` : "Friendly"}</option>{data.tones.map((t) => <option key={t} value={t}>{cap(t)}</option>)}</select></label>
            <label className="field" style={{ flex: "1 1 110px" }}>Length<select className="input" {...field("length")}>{data.lengths.map((l) => <option key={l} value={l}>{cap(l)}</option>)}</select></label>
          </div>
          <label className="field">What is it about?<input className="input" required minLength={5} maxLength={300} placeholder="e.g. Our new same-day delivery in Lekki for cakes" {...field("topic")} /></label>
          {kind?.versions && (
            <label className="row small" style={{ gap: 6, alignItems: "center" }}>
              <input type="checkbox" checked={f.versions === 3} onChange={(e) => setF({ ...f, versions: e.target.checked ? 3 : 1 })} /> Give me 3 versions to choose from (counts as one draft)
            </label>
          )}
          <details>
            <summary className="small" style={{ cursor: "pointer" }}>More details (business, audience, keywords, facts)</summary>
            <div className="stack" style={{ gap: 10, marginTop: 10 }}>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <label className="field" style={{ flex: "1 1 180px" }}>Business name<input className="input" maxLength={100} placeholder={p.business || ""} {...field("business")} /></label>
                <label className="field" style={{ flex: "1 1 160px" }}>Industry<input className="input" maxLength={60} placeholder={p.industry || "e.g. bakery, school, salon"} {...field("industry")} /></label>
                <label className="field" style={{ flex: "1 1 200px" }}>Audience<input className="input" maxLength={120} placeholder={p.audience || "e.g. busy mums in Lagos"} {...field("audience")} /></label>
              </div>
              <label className="field">Keywords (comma between them, up to 8; the first is the main one)<input className="input" maxLength={300} placeholder="cake delivery Lekki, birthday cakes" {...field("keywords")} /></label>
              <label className="field">Facts for this piece (prices, offers, dates…)<textarea className="input" rows={3} maxLength={2000} placeholder="The writer only uses facts you give it (here and in your profile); anything else is left in [brackets] for you." {...field("facts")} /></label>
            </div>
          </details>
          {kind?.seo && <span className="xs muted">Comes with an SEO pack: Google title, description, web address and FAQs, plus a quick check.</span>}
          {!data.emailVerified && <span className="small muted">Confirm your email first.</span>}
          <button className="btn primary" style={{ alignSelf: "flex-start" }} disabled={!!busy || !left || !data.ready}>{busy === "write" ? "Writing… (up to a minute)" : !data.ready ? "The writer is resting" : left ? "Write my draft" : "No drafts left this month"}</button>
        </form>
      )}

      {open && <Editor key={open.id} draft={open} data={data} rwLeft={rwLeft} kindName={kindName} onChange={(d) => { setOpen(d); reload(); }} onClose={() => setOpen(null)} />}

      {data.drafts.length > 0 && (
        <div className="card stack" style={{ gap: 6 }}>
          <b>Your drafts</b>
          {data.drafts.map((d) => (
            <div key={d.id} className="row between small" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 6, flexWrap: "wrap" }}>
              <span><b>{d.title || "Untitled"}</b> {d.status === "approved" && <span className="tag ok">Approved</span>}
                <div className="muted xs">{kindName(d.kind)} · {d.brief.language} · {new Date(d.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</div></span>
              <span className="row" style={{ gap: 4 }}>
                <button className="btn sm ghost" onClick={() => { setOpen(d); setTimeout(() => document.getElementById("draft")?.scrollIntoView({ behavior: "smooth" }), 50); }}>Open</button>
                <button className="btn sm ghost" onClick={async () => {
                  if (!confirm(`Delete the draft "${d.title || "untitled"}"?`)) return;
                  try { await api("DELETE", `/api/account/writer/${d.id}`); if (open?.id === d.id) setOpen(null); reload(); } catch (x: any) { toast(x.message); }
                }}>Delete</button>
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function Editor({ draft, data, rwLeft, kindName, onChange, onClose }: { draft: Draft; data: Data; rwLeft: number; kindName: (id: string) => string; onChange: (d: Draft) => void; onClose: () => void }) {
  const toast = useToast();
  const [d, setD] = useState(draft);
  const [busy, setBusy] = useState("");
  const [tone, setTone] = useState(data.tones[0]);
  const [lang, setLang] = useState(data.languages.find((l) => l !== draft.brief.language) ?? "English");
  const [instruction, setInstruction] = useState("");
  const dirty = d.title !== draft.title || d.body !== draft.body;
  const put = async (approved: boolean) => {
    const r = await api<Draft>("PUT", `/api/account/writer/${d.id}`, { title: d.title, body: d.body, approved });
    setD(r); onChange(r); return r;
  };
  const save = async (approved: boolean) => {
    try { await put(approved); toast(approved ? "Approved — copy or download it and publish it yourself" : "Saved"); } catch (x: any) { toast(x.message); }
  };
  const rewrite = async (action: string, extra: Record<string, string> = {}) => {
    setBusy(action);
    try { const r = await api<Draft>("POST", `/api/account/writer/${d.id}/rewrite`, { action, title: d.title, body: d.body, ...extra }); setD(r); onChange(r); if (action === "custom") setInstruction(""); }
    catch (x: any) { toast(x.message); } finally { setBusy(""); }
  };
  const undo = async () => { try { const r = await api<Draft>("POST", `/api/account/writer/${d.id}/undo`); setD(r); onChange(r); } catch (x: any) { toast(x.message); } };
  const download = async (format: "pdf" | "docx") => {
    try { if (dirty) await put(d.status === "approved"); window.location.href = `/api/account/writer/${d.id}/download?format=${format}`; } catch (x: any) { toast(x.message); }
  };
  const seo = d.extras?.seo, pic = d.extras?.picture, versions = d.extras?.versions ?? [];
  const rw = (action: string, label: string, extra?: Record<string, string>) =>
    <button type="button" className="btn sm" disabled={!!busy || !rwLeft} onClick={() => rewrite(action, extra)}>{busy === action ? "Working…" : label}</button>;
  const copyRow = (label: string, value: string, hint?: string) => value ? (
    <div className="row between small" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 6 }}>
      <span style={{ minWidth: 0 }}><span className="muted xs">{label}{hint ? ` · ${hint}` : ""}</span><div style={{ wordBreak: "break-word" }}>{value}</div></span>
      <button type="button" className="btn sm ghost" onClick={async () => { await copyText(value); toast("Copied"); }}>Copy</button>
    </div>) : null;

  return (
    <div id="draft" className="card stack" style={{ gap: 10 }}>
      <div className="row between" style={{ gap: 8 }}><b>{d.status === "approved" ? "Approved" : "Draft"} · {kindName(d.kind)} · check it before you publish</b><button className="btn sm ghost" onClick={onClose}>Close</button></div>
      {versions.length > 1 && (
        <div className="row small" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span className="muted">Versions:</span>
          {versions.map((v, i) => <button key={i} type="button" className={`btn sm ${v.body === d.body ? "primary" : "ghost"}`} onClick={() => setD({ ...d, title: v.title, body: v.body })}>Version {i + 1}</button>)}
          <span className="muted xs">Pick one, then Save.</span>
        </div>
      )}
      <input className="input" maxLength={200} value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} aria-label="Title" />
      <textarea className="input" rows={14} maxLength={30000} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} aria-label="Content" />
      <span className="xs muted">{d.body.split(/\s+/).filter(Boolean).length} words · {d.body.length} characters{d.kind === "sms" ? ` · ${Math.max(1, Math.ceil(d.body.length / 160))} SMS page${d.body.length > 160 ? "s" : ""}` : ""}</span>
      {/\[[^\]]+\]/.test(d.body) && <span className="small" style={{ color: "#b54708" }}>Fill in the parts in [brackets] before you publish.</span>}
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <button className="btn sm" onClick={() => save(false)}>Save changes</button>
        <button className="btn sm primary" onClick={() => save(true)}>Approve</button>
        <button className="btn sm ghost" onClick={async () => { await copyText(`${d.title}\n\n${d.body}`); toast("Copied"); }}>Copy</button>
        <button className="btn sm ghost" onClick={() => download("docx")}>Download Word</button>
        <button className="btn sm ghost" onClick={() => download("pdf")}>Download PDF</button>
      </div>

      <div className="stack" style={{ gap: 6, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
        <b className="small">Change it with AI <span className="muted xs">({rwLeft} of {data.rewrites} rewrites left this month)</span></b>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          {rw("improve", "Improve")}{rw("shorter", "Shorter")}{rw("longer", "Longer")}
          {d.extras?.previous && <button type="button" className="btn sm ghost" disabled={!!busy} onClick={undo}>Undo last change</button>}
        </div>
        <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <select className="input" style={{ width: "auto" }} value={tone} onChange={(e) => setTone(e.target.value)} aria-label="Tone">{data.tones.map((t) => <option key={t} value={t}>{cap(t)}</option>)}</select>
          {rw("tone", "Change tone", { tone })}
          <select className="input" style={{ width: "auto" }} value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language">{data.languages.map((l) => <option key={l}>{l}</option>)}</select>
          {rw("translate", "Translate", { language: lang })}
        </div>
        <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); if (instruction.trim().length >= 3) rewrite("custom", { instruction }); }}>
          <input className="input" style={{ flex: 1 }} maxLength={500} placeholder="Or say how to change it, e.g. 'mention free delivery on orders above [amount]'" value={instruction} onChange={(e) => setInstruction(e.target.value)} />
          <button className="btn sm" disabled={!!busy || !rwLeft || instruction.trim().length < 3}>{busy === "custom" ? "Working…" : "Change it"}</button>
        </form>
        {dirty && <span className="xs muted">The AI works on the text as it is on your screen now.</span>}
      </div>

      {(seo || d.seoCheck) && (
        <div className="stack" style={{ gap: 4, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <b className="small">SEO pack {d.seoCheck && <span className="tag" style={{ marginLeft: 6 }}>Check: {d.seoCheck.score}/100</span>}</b>
          {seo && copyRow("Google title", seo.metaTitle, `${seo.metaTitle.length} characters`)}
          {seo && copyRow("Google description", seo.metaDescription, `${seo.metaDescription.length} characters`)}
          {seo && copyRow("Web address", seo.slug ? `/${seo.slug}` : "")}
          {seo?.faqs?.length ? copyRow("FAQs for the page", seo.faqs.map((x) => `${x.q}\n${x.a}`).join("\n\n")) : null}
          {d.seoCheck && (
            <ul className="small" style={{ margin: "6px 0 0", paddingLeft: 0, listStyle: "none" }}>
              {d.seoCheck.checks.map((c, i) => <li key={i} style={{ color: c.ok ? "var(--ok, #067647)" : "#b54708" }}>{c.ok ? "✓" : "✗"} {c.label}</li>)}
            </ul>
          )}
          {d.seoCheck && <span className="xs muted">The check is of the saved text: save after editing to update it.</span>}
        </div>
      )}

      {pic?.idea && (
        <div className="stack" style={{ gap: 4, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <b className="small">Picture idea</b>
          <span className="small">{pic.idea}</span>
          {copyRow("Alt text (for the website, describes the picture to blind visitors and Google)", pic.alt)}
        </div>
      )}
    </div>
  );
}

function ProfileForm({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const [p, setP] = useState<Profile>({ ...EMPTY_PROFILE, ...data.profile });
  const [busy, setBusy] = useState(false);
  const field = (k: keyof Profile) => ({ value: p[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setP({ ...p, [k]: e.target.value }) });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api("PUT", "/api/account/writer/profile", p); toast("Saved — every new draft uses it"); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="card stack" style={{ gap: 10 }}>
      <b>Your business profile</b>
      <span className="small muted">Fill this in once. Every draft and month plan uses it, so you don't type the same things again. Anything you type in a brief wins over the profile.</span>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <label className="field" style={{ flex: "1 1 200px" }}>Business name<input className="input" maxLength={100} {...field("business")} /></label>
        <label className="field" style={{ flex: "1 1 160px" }}>Industry<input className="input" maxLength={60} placeholder="e.g. bakery" {...field("industry")} /></label>
        <label className="field" style={{ flex: "1 1 200px" }}>Main customers<input className="input" maxLength={120} placeholder="e.g. families and offices in Lekki" {...field("audience")} /></label>
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <label className="field" style={{ flex: "1 1 200px" }}>Location<input className="input" maxLength={120} placeholder="e.g. Admiralty Way, Lekki Phase 1, Lagos" {...field("location")} /></label>
        <label className="field" style={{ flex: "1 1 200px" }}>How customers reach you<input className="input" maxLength={200} placeholder="e.g. WhatsApp 080..., website, Instagram @..." {...field("contact")} /></label>
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <label className="field" style={{ flex: "1 1 160px" }}>Usual tone<select className="input" {...field("tone")}><option value="">Friendly</option>{data.tones.map((t) => <option key={t} value={t}>{cap(t)}</option>)}</select></label>
        <label className="field" style={{ flex: "1 1 160px" }}>Usual language<select className="input" {...field("language")}><option value="">English</option>{data.languages.map((l) => <option key={l}>{l}</option>)}</select></label>
      </div>
      <label className="field">About the business (what you do, what makes you different)<textarea className="input" rows={3} maxLength={1500} {...field("about")} /></label>
      <label className="field">Facts that are always true (prices, opening hours, delivery areas…)<textarea className="input" rows={3} maxLength={2000} placeholder="The writer only states facts you give it." {...field("facts")} /></label>
      <label className="field">Words or phrases never to use<input className="input" maxLength={300} placeholder="e.g. cheap, best in Nigeria" {...field("avoid")} /></label>
      <button className="btn primary" style={{ alignSelf: "flex-start" }} disabled={busy}>{busy ? "Saving…" : "Save profile"}</button>
    </form>
  );
}

function PlanTab({ data, left, reload, onWrite, kindName, openDraft }: { data: Data; left: number; reload: () => void; onWrite: (p: Plan, i: number) => void; kindName: (id: string) => string; openDraft: (id: string) => void }) {
  const toast = useToast();
  const [goal, setGoal] = useState("");
  const [month, setMonth] = useState(nextMonth());
  const [count, setCount] = useState(12);
  const [kinds, setKinds] = useState<string[]>(["social", "whatsapp", "blog"]);
  const [busy, setBusy] = useState(false);
  const months = [0, 1, 2].map((n) => { const d = new Date(); d.setMonth(d.getMonth() + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; });
  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kinds.length) return toast("Pick at least one kind of content");
    setBusy(true);
    try { await api("POST", "/api/account/writer/plan", { goal, month, count, kinds }); setGoal(""); reload(); } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const remove = async (pl: Plan) => {
    if (!confirm("Delete this plan? Drafts written from it stay.")) return;
    try { await api("DELETE", `/api/account/writer/plan/${pl.id}`); reload(); } catch (x: any) { toast(x.message); }
  };
  return (
    <>
      <form onSubmit={make} className="card stack" style={{ gap: 10 }}>
        <b>Plan a month of content</b>
        <span className="small muted">Say what you want this month; get a calendar of post ideas that fit Nigerian dates and your business. Each idea becomes a draft with one click. A plan counts as one draft.</span>
        <label className="field">Your goal for the month<input className="input" required minLength={5} maxLength={300} placeholder="e.g. More cake orders for Valentine's Day" value={goal} onChange={(e) => setGoal(e.target.value)} /></label>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <label className="field" style={{ flex: "1 1 160px" }}>Month<select className="input" value={month} onChange={(e) => setMonth(e.target.value)}>{months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</select></label>
          <label className="field" style={{ flex: "1 1 140px" }}>How many posts<select className="input" value={count} onChange={(e) => setCount(Number(e.target.value))}>{[8, 12, 20, 30].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        </div>
        <div className="stack" style={{ gap: 4 }}>
          <span className="small">Kinds of content</span>
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            {data.kinds.map((k) => (
              <label key={k.id} className="row xs" style={{ gap: 4, alignItems: "center" }}>
                <input type="checkbox" checked={kinds.includes(k.id)} disabled={!kinds.includes(k.id) && kinds.length >= 8}
                  onChange={(e) => setKinds(e.target.checked ? [...kinds, k.id] : kinds.filter((x) => x !== k.id))} />{k.name}
              </label>
            ))}
          </div>
        </div>
        <button className="btn primary" style={{ alignSelf: "flex-start" }} disabled={busy || !left || !data.ready}>{busy ? "Planning… (up to a minute)" : left ? "Make my plan" : "No drafts left this month"}</button>
      </form>
      {data.plans.map((pl) => (
        <div key={pl.id} className="card stack" style={{ gap: 6 }}>
          <div className="row between" style={{ gap: 8 }}><span><b>{monthName(pl.month)}</b> · <span className="small">{pl.goal}</span></span><button className="btn sm ghost" onClick={() => remove(pl)}>Delete</button></div>
          {pl.items.map((it, i) => (
            <div key={i} className="row between small" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 6, flexWrap: "wrap" }}>
              <span style={{ flex: "1 1 260px" }}><b>{new Date(`${pl.month}-${String(it.day).padStart(2, "0")}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</b> · <span className="muted">{kindName(it.kind)}</span>
                <div>{it.topic}</div>{it.angle && <div className="muted xs">{it.angle}</div>}</span>
              {it.draftId ? <button className="btn sm ghost" onClick={() => openDraft(it.draftId!)}>Open draft</button>
                : <button className="btn sm" disabled={!left} onClick={() => onWrite(pl, i)}>Write this</button>}
            </div>
          ))}
        </div>
      ))}
    </>
  );
}
