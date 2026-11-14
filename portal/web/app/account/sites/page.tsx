"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api, useApi } from "@/lib/api";
import { useToast } from "@/components/site";
import { GoPro, proDate } from "@/components/site-pro";
import { Site, Template, slugify } from "@/lib/sites";

type List = { max: number; base: string; sites: Site[] };

function NewSite({ base }: { base: string }) {
  const q = useSearchParams();
  const router = useRouter();
  const { data: tpl } = useApi<{ templates: Template[] }>("/api/public/sites/templates");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState(q.get("slug") ?? "");
  const [touched, setTouched] = useState(!!q.get("slug"));
  const [template, setTemplate] = useState(q.get("template") ?? "boutique");
  const [check, setCheck] = useState<{ available: boolean; problem: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => { if (!touched) setSlug(slugify(name)); }, [name, touched]);
  useEffect(() => {
    setCheck(null);
    if (slug.length < 3) return;
    const t = setTimeout(() => api("GET", `/api/public/sites/check?slug=${encodeURIComponent(slug)}`).then(setCheck).catch(() => {}), 350);
    return () => clearTimeout(t);
  }, [slug]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try { const s = await api<Site>("POST", "/api/account/sites", { name: name.trim(), slug, template }); router.push(`/account/sites/${s.id}`); }
    catch (x: any) { setErr(x.message); setBusy(false); }
  };

  return (
    <form onSubmit={create} className="card stack" style={{ gap: 16 }}>
      <h2 style={{ fontSize: 22, margin: 0 }}>Make your free website</h2>
      <label className="field">Business name<input className="input" required minLength={2} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ada's Fabrics" /></label>
      <label className="field">Your web address
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <input className="input" required value={slug} onChange={(e) => { setTouched(true); setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "")); }} maxLength={30} style={{ flex: "1 1 160px", minWidth: 0 }} aria-describedby="slug-help" />
          <span className="soft">.{base}</span>
        </div>
      </label>
      <div id="slug-help" className="small" aria-live="polite" style={{ marginTop: -8 }}>
        {slug.length >= 3 && check && (check.available ? <span style={{ color: "var(--ok)" }}>✓ {slug}.{base} is free</span> : <span style={{ color: "var(--bad)" }}>✗ {check.problem}</span>)}
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="small" style={{ marginBottom: 8 }}>Pick a design (you can change it later)</legend>
        <div className="grid g3">
          {tpl?.templates.map((t) => (
            <label key={t.id} className={`card ${template === t.id ? "hl" : ""}`} style={{ cursor: "pointer", display: "grid", gap: 6 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}><input type="radio" name="tpl" checked={template === t.id} onChange={() => setTemplate(t.id)} /><b>{t.name}</b><span style={{ marginLeft: "auto", width: 18, height: 18, borderRadius: 6, background: t.color }} /></span>
              <span className="muted small">{t.for}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div><button className="btn primary" disabled={busy || !check?.available || name.trim().length < 2}>{busy ? "Creating…" : "Create my website"}</button></div>
      {err && <div className="err" role="alert">{err}</div>}
    </form>
  );
}

type Stats = { today: number; week: number; month: number; days: { day: string; views: number }[] };
function Visitors({ id }: { id: string }) {
  const { data } = useApi<Stats>(`/api/account/sites/${id}/stats`, 60000);
  if (!data) return null;
  const max = Math.max(1, ...data.days.map((d) => d.views));
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row small" style={{ gap: 16, flexWrap: "wrap" }}><span>👁 Visitors today: <b>{data.today}</b></span><span>Last 7 days: <b>{data.week}</b></span><span>Last 30 days: <b>{data.month}</b></span></div>
      <div aria-hidden="true" style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 36 }}>
        {data.days.map((d) => <span key={d.day} title={`${d.day}: ${d.views}`} style={{ flex: 1, minWidth: 2, height: `${Math.max(4, (d.views / max) * 100)}%`, background: d.views ? "var(--gold)" : "var(--border)", borderRadius: 2 }} />)}
      </div>
    </div>
  );
}

function Sites() {
  const { data, error, reload } = useApi<List>("/api/account/sites");
  const toast = useToast();
  const publish = async (s: Site) => {
    try { await api("POST", `/api/account/sites/${s.id}/publish`); toast("Your website is live!"); await reload(); } catch (x: any) { toast(x.message); }
  };
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>My website</h1>
        <p className="soft small">Build a website for your business in minutes: no code, works on every phone, free at your own web address. <Link href="/website-builder">See the designs</Link></p>
      </div>
      {error && <div className="banner warn">{error}</div>}
      {data && data.sites.length === 0 && <NewSite base={data.base} />}
      {data?.sites.map((s) => (
        <div key={s.id} className="card stack" style={{ gap: 10 }}>
          <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
            <div style={{ minWidth: 0 }}><h2 style={{ fontSize: 20, margin: 0 }}>{s.content.name}</h2>
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="small" style={{ overflowWrap: "anywhere" }}>{s.url.replace("https://", "")}</a></div>
            <span className={`tag ${s.status === "published" ? "ok" : s.status === "suspended" ? "bad" : "gold"}`}>{s.status === "published" ? "Live" : s.status === "suspended" ? "Suspended" : "Draft — not public yet"}</span>
          </div>
          <div className="small soft">{s.plan === "pro" ? `⭐ Website Pro until ${proDate(s.proUntil)}` : "Free plan"}</div>
          {s.status === "draft" && <div className="banner">Your website isn't public yet. When you're happy with it, press <b>Publish now</b> and it goes live at {s.url.replace("https://", "")}.</div>}
          {s.status === "suspended" && <div className="banner warn">This website was suspended{s.suspendedReason ? `: ${s.suspendedReason}` : ""}. Contact support.</div>}
          {s.status === "published" && <Visitors id={s.id} />}
          {s.unpublishedChanges && <div className="small soft">You have changes that aren't live yet. Open the editor and press Publish.</div>}
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {s.status === "draft" && <button className="btn primary sm" onClick={() => publish(s)}>Publish now</button>}
            <Link href={`/account/sites/${s.id}`} className={`btn sm ${s.status === "draft" ? "" : "primary"}`}>Edit website</Link>
            {s.status === "published" && <a href={s.url} target="_blank" rel="noopener noreferrer" className="btn sm">View live site</a>}
            <Link href={`/account/sites/${s.id}?tab=messages`} className="btn sm">Messages{s.unread ? ` (${s.unread} new)` : ""}</Link>
            <GoPro site={s} compact />
          </div>
        </div>
      ))}
    </>
  );
}
export default function Page() { return <Suspense><Sites /></Suspense>; }
