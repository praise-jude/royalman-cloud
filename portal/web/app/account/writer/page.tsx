"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Draft = { id: string; kind: string; brief: { topic: string; language: string; tone: string }; title: string; body: string; status: "draft" | "approved"; at: string; approvedAt: string | null };
type Data = { onSale: boolean; ready: boolean; monthly: number; used: number; emailVerified: boolean; kinds: { id: string; name: string }[]; tones: string[]; lengths: string[]; languages: string[]; drafts: Draft[] };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Account → AI content writer: drafts only. The customer edits, approves and copies; nothing is published for them.
export default function Writer() {
  const toast = useToast();
  const { data, error, reload } = useApi<Data>("/api/account/writer");
  const [f, setF] = useState({ kind: "blog", topic: "", business: "", industry: "", audience: "", tone: "friendly", length: "medium", language: "English", keywords: "", facts: "" });
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Draft | null>(null);
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const left = Math.max(0, data.monthly - data.used);
  const write = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const d = await api<Draft>("POST", "/api/account/writer", { ...f, keywords: f.keywords.split(",").map((k) => k.trim()).filter(Boolean).slice(0, 8) });
      setOpen(d); reload();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const save = async (approved: boolean) => {
    if (!open) return;
    try { const d = await api<Draft>("PUT", `/api/account/writer/${open.id}`, { title: open.title, body: open.body, approved }); setOpen(d); toast(approved ? "Approved — copy it and publish it yourself" : "Saved"); reload(); } catch (x: any) { toast(x.message); }
  };
  const copy = async () => { if (open) { await navigator.clipboard?.writeText(`${open.title}\n\n${open.body}`).catch(() => {}); toast("Copied"); } };
  const remove = async (d: Draft) => {
    if (!confirm(`Delete the draft "${d.title || "untitled"}"?`)) return;
    try { await api("DELETE", `/api/account/writer/${d.id}`); if (open?.id === d.id) setOpen(null); reload(); } catch (x: any) { toast(x.message); }
  };
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value }) });
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>AI content writer</h1>
        <p className="soft small">Blog posts, product descriptions, social and WhatsApp posts, emails and website pages, written for your business in your tone and language. You get a draft: check it, fill in anything in [brackets], approve it and publish it yourself. Nothing is posted for you.</p>
        {!data.onSale ? <p className="muted small" style={{ margin: 0 }}>The content writer opens soon.</p>
          : <p className="small" style={{ margin: 0 }}><b>{left}</b> of {data.monthly} drafts left this month.</p>}
      </div>
      {data.onSale && (
        <form onSubmit={write} className="card stack" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <label className="field" style={{ flex: "1 1 200px" }}>What to write<select className="input" {...field("kind")}>{data.kinds.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select></label>
            <label className="field" style={{ flex: "1 1 140px" }}>Language<select className="input" {...field("language")}>{data.languages.map((l) => <option key={l}>{l}</option>)}</select></label>
            <label className="field" style={{ flex: "1 1 140px" }}>Tone<select className="input" {...field("tone")}>{data.tones.map((t) => <option key={t} value={t}>{cap(t)}</option>)}</select></label>
            <label className="field" style={{ flex: "1 1 110px" }}>Length<select className="input" {...field("length")}>{data.lengths.map((l) => <option key={l} value={l}>{cap(l)}</option>)}</select></label>
          </div>
          <label className="field">What is it about?<input className="input" required minLength={5} maxLength={300} placeholder="e.g. Our new same-day delivery in Lekki for cakes" {...field("topic")} /></label>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <label className="field" style={{ flex: "1 1 180px" }}>Business name<input className="input" maxLength={100} {...field("business")} /></label>
            <label className="field" style={{ flex: "1 1 160px" }}>Industry<input className="input" maxLength={60} placeholder="e.g. bakery, school, salon" {...field("industry")} /></label>
            <label className="field" style={{ flex: "1 1 200px" }}>Audience<input className="input" maxLength={120} placeholder="e.g. busy mums in Lagos" {...field("audience")} /></label>
          </div>
          <label className="field">Keywords (comma between them, up to 8)<input className="input" maxLength={300} placeholder="cake delivery Lekki, birthday cakes" {...field("keywords")} /></label>
          <label className="field">Facts to use (prices, opening hours, offers…)<textarea className="input" rows={3} maxLength={2000} placeholder="The writer only uses facts you give it; anything else is left in [brackets] for you." {...field("facts")} /></label>
          {!data.emailVerified && <span className="small muted">Confirm your email first.</span>}
          <button className="btn primary" style={{ alignSelf: "flex-start" }} disabled={busy || !left || !data.ready}>{busy ? "Writing… (up to a minute)" : !data.ready ? "The writer is resting" : left ? "Write my draft" : "No drafts left this month"}</button>
        </form>
      )}
      {open && (
        <div className="card stack" style={{ gap: 8 }}>
          <div className="row between" style={{ gap: 8 }}><b>{open.status === "approved" ? "Approved" : "Draft"} · check it before you publish</b><button className="btn sm ghost" onClick={() => setOpen(null)}>Close</button></div>
          <input className="input" maxLength={200} value={open.title} onChange={(e) => setOpen({ ...open, title: e.target.value })} aria-label="Title" />
          <textarea className="input" rows={14} maxLength={30000} value={open.body} onChange={(e) => setOpen({ ...open, body: e.target.value })} aria-label="Content" />
          {/\[[^\]]+\]/.test(open.body) && <span className="small" style={{ color: "#b54708" }}>Fill in the parts in [brackets] before you publish.</span>}
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <button className="btn sm" onClick={() => save(false)}>Save changes</button>
            <button className="btn sm primary" onClick={() => save(true)}>Approve</button>
            <button className="btn sm ghost" onClick={copy}>Copy</button>
          </div>
        </div>
      )}
      {data.drafts.length > 0 && (
        <div className="card stack" style={{ gap: 6 }}>
          <b>Your drafts</b>
          {data.drafts.map((d) => (
            <div key={d.id} className="row between small" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 6, flexWrap: "wrap" }}>
              <span><b>{d.title || "Untitled"}</b> {d.status === "approved" && <span className="tag ok">Approved</span>}
                <div className="muted xs">{data.kinds.find((k) => k.id === d.kind)?.name ?? d.kind} · {d.brief.language} · {new Date(d.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</div></span>
              <span className="row" style={{ gap: 4 }}><button className="btn sm ghost" onClick={() => setOpen(d)}>Open</button><button className="btn sm ghost" onClick={() => remove(d)}>Delete</button></span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
