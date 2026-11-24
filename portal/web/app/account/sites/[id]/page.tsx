"use client";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { api, useApi } from "@/lib/api";
import { useToast } from "@/components/site";
import { Content, type Page as SitePage, Service, Site, Template, imgUrl, shrinkImage } from "@/lib/sites";
import { GoPro, proDate } from "@/components/site-pro";
import { SiteDomain } from "@/components/site-domain";

type Msg = { id: string; name: string; reply: string; message: string; created_at: string; read_at: string | null };
const area = { height: "auto", padding: "10px 12px", fontFamily: "inherit" } as const;
// Half-typed list items (no name yet) are left out of saves and the preview instead of failing.
const clean = (c: Content): Content => ({ ...c, services: c.services.filter((s) => s.name.trim()), pages: (c.pages ?? []).filter((p) => p.title.trim().length >= 2) });
const ProTag = () => <span className="tag gold" style={{ fontSize: 11, marginLeft: 6 }}>Pro</span>;

function Photo({ id, label, onPick, onClear, max, keepPng, busy }: { id: string | null; label: string; onPick: (f: File, max: number, png: boolean) => void; onClear: () => void; max: number; keepPng?: boolean; busy: boolean }) {
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="small">{label}</span>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        {id ? <img src={imgUrl(id)} alt="" style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 10, border: "1px solid var(--border)" }} /> : <div style={{ width: 64, height: 64, borderRadius: 10, border: "1px dashed var(--border)" }} />}
        <label className="btn sm" style={{ cursor: "pointer" }}>{busy ? "Uploading…" : id ? "Change" : "Upload"}
          <input type="file" accept="image/*" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f, max, !!keepPng); }} /></label>
        {id && <button type="button" className="btn sm ghost" onClick={onClear}>Remove</button>}
      </div>
    </div>
  );
}

function Section({ title, children, open = false }: { title: string; children: React.ReactNode; open?: boolean }) {
  return <details className="card" open={open} style={{ padding: 0 }}><summary style={{ padding: "14px 18px", cursor: "pointer", fontWeight: 700 }}>{title}</summary><div className="stack" style={{ gap: 12, padding: "0 18px 18px" }}>{children}</div></details>;
}

function Messages({ id }: { id: string }) {
  const { data, error } = useApi<Msg[]>(`/api/account/sites/${id}/messages`);
  if (error) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  if (!data.length) return <p className="muted">No messages yet. When visitors use the contact form on your website, their messages appear here and in your email.</p>;
  return (
    <div className="stack" style={{ gap: 10 }}>
      {data.map((m) => (
        <div key={m.id} className="card stack" style={{ gap: 6 }}>
          <div className="row between" style={{ flexWrap: "wrap", gap: 6 }}><b>{m.name}</b><span className="muted xs">{new Date(m.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span></div>
          <div className="small soft" style={{ overflowWrap: "anywhere" }}>{m.reply}</div>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{m.message}</div>
        </div>
      ))}
    </div>
  );
}

function Editor() {
  const { id } = useParams<{ id: string }>();
  const q = useSearchParams();
  const toast = useToast();
  const { data: site, error, setData } = useApi<Site>(`/api/account/sites/${id}`);
  const { data: tpl } = useApi<{ templates: Template[] }>("/api/public/sites/templates");
  const [c, setC] = useState<Content | null>(null);
  const [template, setTemplate] = useState("pro");
  const [tab, setTab] = useState<"edit" | "preview" | "messages">(q.get("tab") === "messages" ? "messages" : "edit");
  const [html, setHtml] = useState("");
  const [save, setSave] = useState<"saved" | "saving" | "dirty" | "error">("saved");
  const [saveErr, setSaveErr] = useState("");
  const [uploading, setUploading] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [page, setPage] = useState(""); // which page the preview shows ("" = home)
  const loaded = useRef(false);

  useEffect(() => { if (site && !loaded.current) { loaded.current = true; setC({ ...site.content, pages: site.content.pages ?? [] }); setTemplate(site.template); } }, [site]);
  const set = useCallback((patch: Partial<Content>) => { setC((x) => (x ? { ...x, ...patch } : x)); setSave("dirty"); }, []);

  // Live preview: re-rendered half a second after typing stops. Autosave: 1.5 seconds.
  useEffect(() => {
    if (!c) return;
    const t = setTimeout(async () => {
      try { const r = await fetch(`/api/account/sites/${id}/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ template, content: clean(c), page: page || undefined }) }); if (r.ok) setHtml(await r.text()); } catch {}
    }, 500);
    return () => clearTimeout(t);
  }, [c, template, id, page]);
  useEffect(() => {
    if (!c || save !== "dirty") return;
    const t = setTimeout(async () => {
      setSave("saving");
      try { const s = await api<Site>("PUT", `/api/account/sites/${id}`, { template, content: clean(c) }); setData(s); setSave("saved"); setSaveErr(""); }
      catch (x: any) { setSave("error"); setSaveErr(x.message); }
    }, 1500);
    return () => clearTimeout(t);
  }, [c, template, save, id, setData]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (save === "dirty" || save === "saving") e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [save]);

  const upload = async (f: File, max: number, png: boolean, slot: string, put: (id: string) => void) => {
    setUploading(slot);
    try { const data = await shrinkImage(f, max, png); const r = await api<{ id: string }>("POST", "/api/account/site-images", { data }); put(r.id); }
    catch (x: any) { toast(x.message); }
    finally { setUploading(null); }
  };
  const publish = async () => {
    setPublishing(true);
    try {
      if (save !== "saved" && c) { await api("PUT", `/api/account/sites/${id}`, { template, content: clean(c) }); setSave("saved"); }
      const s = await api<Site>("POST", `/api/account/sites/${id}/publish`); setData(s); toast("Your website is live!");
    } catch (x: any) { toast(x.message); }
    finally { setPublishing(false); }
  };
  const unpublish = async () => {
    if (!confirm("Take your website offline? You can publish it again any time.")) return;
    try { setData(await api<Site>("POST", `/api/account/sites/${id}/unpublish`)); toast("Website is offline"); } catch (x: any) { toast(x.message); }
  };

  if (error) return <div className="banner warn">{error} <Link href="/account/sites">Back</Link></div>;
  if (!site || !c) return <p className="muted">Loading…</p>;
  const services = c.services;
  const setService = (i: number, p: Partial<Service>) => set({ services: services.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  const listTitle = tpl?.templates.find((t) => t.id === template)?.listTitle ?? "Our services";
  const live = site.status === "published";
  const pro = site.plan === "pro";
  const pages = c.pages;
  const setPageAt = (i: number, p: Partial<SitePage>) => set({ pages: pages.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  // Preview page choices: the slugs the server gave for the saved pages.
  const previewPages = pro ? site.pageSlugs.map((slug, i) => [slug, site.content.pages?.[i]?.title ?? slug] as const) : [];

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row between" style={{ flexWrap: "wrap", gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <Link href="/account/sites" className="small">← My website</Link>
          <h1 style={{ fontSize: 26, margin: "4px 0 0" }}>{c.name || "My website"}</h1>
          <a href={site.url} target="_blank" rel="noopener noreferrer" className="small" style={{ overflowWrap: "anywhere" }}>{site.url.replace("https://", "")}</a>
          <span className="muted xs"> · {pro ? `⭐ Pro until ${proDate(site.proUntil)} · ` : "Free plan · "}{live ? (site.unpublishedChanges ? "live, with unpublished changes" : "live") : site.status === "suspended" ? "suspended" : "draft (not public)"}</span>
        </div>
        <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span className="muted xs" aria-live="polite">{save === "saving" ? "Saving…" : save === "dirty" ? "Unsaved" : save === "error" ? "Not saved" : "Saved"}</span>
          <GoPro site={site} compact />
          {live && <button className="btn sm ghost" onClick={unpublish}>Take offline</button>}
          <button className="btn primary" disabled={publishing || site.status === "suspended" || (live && !site.unpublishedChanges && save === "saved")} onClick={publish}>
            {publishing ? "Publishing…" : live ? (site.unpublishedChanges || save !== "saved" ? "Publish changes" : "Published ✓") : "Publish website"}</button>
        </div>
      </div>
      {save === "error" && <div className="err" role="alert">{saveErr}</div>}

      <div className="row sb-tabs" role="tablist" style={{ gap: 6 }}>
        {(["edit", "preview", "messages"] as const).map((k) => <button key={k} role="tab" aria-selected={tab === k} className={`btn sm ${tab === k ? "primary" : ""} ${k === "preview" ? "sb-only-narrow" : ""}`} onClick={() => setTab(k)}>{k === "edit" ? "Edit" : k === "preview" ? "Preview" : `Messages${site.unread ? ` (${site.unread})` : ""}`}</button>)}
      </div>

      {tab === "messages" ? <Messages id={id} /> : (
        <div className="sb-grid">
          <div className={`stack sb-form ${tab === "preview" ? "sb-hide-narrow" : ""}`} style={{ gap: 12 }}>
            <Section title="Your own domain" open={!!site.domain && site.domain.status !== "active"}>
              <SiteDomain site={site} onChange={setData} />
            </Section>
            <Section title="Design" open>
              <div className="grid" style={{ gap: 8, gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))" }}>
                {tpl?.templates.map((t) => <button type="button" key={t.id} className={`btn sm ${template === t.id ? "primary" : ""}`} onClick={() => { setTemplate(t.id); setSave("dirty"); }}>{t.name}</button>)}
              </div>
              <label className="field">Main colour
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input type="color" value={c.color ?? tpl?.templates.find((t) => t.id === template)?.color ?? "#1F5FBF"} onChange={(e) => set({ color: e.target.value })} style={{ width: 52, height: 40, border: 0, background: "none", padding: 0 }} />
                  {c.color && <button type="button" className="btn sm ghost" onClick={() => set({ color: undefined })}>Use the design's colour</button>}
                </div>
              </label>
            </Section>
            <Section title="Business details" open>
              <label className="field">Business name<input className="input" maxLength={60} value={c.name} onChange={(e) => set({ name: e.target.value })} /></label>
              <label className="field">Short slogan<input className="input" maxLength={120} value={c.tagline} onChange={(e) => set({ tagline: e.target.value })} placeholder="What you do, in one line" /></label>
              <label className="field">About your business<textarea className="input" rows={5} maxLength={1500} value={c.about} onChange={(e) => set({ about: e.target.value })} style={area} placeholder="Who you are, what you sell, why customers choose you" /></label>
            </Section>
            <Section title="Photos">
              <Photo label="Logo" id={c.logo} max={400} keepPng busy={uploading === "logo"} onPick={(f, m, p) => upload(f, m, p, "logo", (i) => set({ logo: i }))} onClear={() => set({ logo: null })} />
              <Photo label="Big photo at the top" id={c.hero} max={1800} busy={uploading === "hero"} onPick={(f, m, p) => upload(f, m, p, "hero", (i) => set({ hero: i }))} onClear={() => set({ hero: null })} />
              <div className="stack" style={{ gap: 6 }}>
                <span className="small">Gallery: {pro ? "up to 24 photos" : <>8 photos on the free plan, up to 24 with <ProTag /></>}</span>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {c.gallery.map((g, i) => (
                    <div key={g} style={{ position: "relative" }}>
                      <img src={imgUrl(g)} alt="" style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 10, opacity: !pro && i >= 8 ? 0.4 : 1 }} title={!pro && i >= 8 ? "Shows with Website Pro" : undefined} />
                      <button type="button" aria-label="Remove photo" onClick={() => set({ gallery: c.gallery.filter((_, j) => j !== i) })} style={{ position: "absolute", top: -6, right: -6, width: 24, height: 24, borderRadius: "50%", border: 0, background: "#000c", color: "#fff", cursor: "pointer" }}>×</button>
                    </div>
                  ))}
                  {c.gallery.length < 24 && <label className="btn sm" style={{ cursor: "pointer", height: 72, display: "grid", placeItems: "center" }}>{uploading === "gallery" ? "…" : "+ Add"}
                    <input type="file" accept="image/*" hidden disabled={uploading === "gallery"} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f, 1400, false, "gallery", (i) => setC((x) => { if (!x) return x; setSave("dirty"); return { ...x, gallery: [...x.gallery, i].slice(0, 24) }; })); }} /></label>}
                </div>
              </div>
            </Section>
            <Section title={`${listTitle} and prices`}>
              {services.map((s, i) => (
                <div key={i} className="stack" style={{ gap: 6, paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input className="input" aria-label="Name" maxLength={60} value={s.name} onChange={(e) => setService(i, { name: e.target.value })} placeholder="Name" style={{ flex: 2, minWidth: 0 }} />
                    <input className="input" aria-label="Price" maxLength={30} value={s.price} onChange={(e) => setService(i, { price: e.target.value })} placeholder="₦ Price" style={{ flex: 1, minWidth: 0 }} />
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    {s.image && <img src={imgUrl(s.image)} alt="" style={{ width: 44, height: 44, objectFit: "cover", borderRadius: 8 }} />}
                    <label className="btn sm ghost" style={{ cursor: "pointer" }}>{uploading === `item${i}` ? "Uploading…" : s.image ? "Change photo" : "Add photo"}<ProTag />
                      <input type="file" accept="image/*" hidden disabled={!!uploading} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f, 900, false, `item${i}`, (id) => setC((x) => { if (!x) return x; setSave("dirty"); return { ...x, services: x.services.map((y, j) => (j === i ? { ...y, image: id } : y)) }; })); }} /></label>
                    {s.image && <button type="button" className="btn sm ghost" onClick={() => setService(i, { image: null })}>Remove photo</button>}
                  </div>
                  <input className="input" aria-label="Description" maxLength={200} value={s.description} onChange={(e) => setService(i, { description: e.target.value })} placeholder="Short description (optional)" />
                  <label className="row small" style={{ gap: 6, alignItems: "center" }}><input type="checkbox" checked={!!s.soldOut} onChange={(e) => setService(i, { soldOut: e.target.checked })} /> Sold out (hides the order button)</label>
                  <div className="row" style={{ gap: 6 }}>
                    <button type="button" className="btn sm ghost" disabled={i === 0} onClick={() => { const n = [...services]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; set({ services: n }); }}>↑</button>
                    <button type="button" className="btn sm ghost" disabled={i === services.length - 1} onClick={() => { const n = [...services]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; set({ services: n }); }}>↓</button>
                    <button type="button" className="btn sm ghost" onClick={() => set({ services: services.filter((_, j) => j !== i) })}>Remove</button>
                  </div>
                </div>
              ))}
              {services.length < (pro ? 60 : 20) && <div><button type="button" className="btn sm" onClick={() => set({ services: [...services, { name: "", price: "", description: "", image: null }] })}>+ Add item</button></div>}
              {!pro && <p className="xs muted" style={{ margin: 0 }}>Free plan: up to 20 items, without photos. Item photos and up to 60 items come with <ProTag />.</p>}
              {services.some((s) => !s.name.trim()) && <p className="xs muted" style={{ margin: 0 }}>Items without a name aren't shown on your website.</p>}
            </Section>
            <Section title={`Extra pages (${pages.length} of 4)`}>
              {!pro && <p className="small soft" style={{ margin: 0 }}>Extra pages show on your website with <ProTag />. You can write them now; they appear as soon as you go Pro.</p>}
              {pages.map((p, i) => (
                <div key={i} className="stack" style={{ gap: 6, paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
                  <input className="input" aria-label="Page title" maxLength={40} value={p.title} onChange={(e) => setPageAt(i, { title: e.target.value })} placeholder="Page title, e.g. Our work" />
                  <textarea className="input" aria-label="Page text" rows={5} maxLength={5000} value={p.body} onChange={(e) => setPageAt(i, { body: e.target.value })} style={area} placeholder="What this page says" />
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    {p.image && <img src={imgUrl(p.image)} alt="" style={{ width: 44, height: 44, objectFit: "cover", borderRadius: 8 }} />}
                    <label className="btn sm ghost" style={{ cursor: "pointer" }}>{uploading === `page${i}` ? "Uploading…" : p.image ? "Change photo" : "Add photo"}
                      <input type="file" accept="image/*" hidden disabled={!!uploading} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload(f, 1600, false, `page${i}`, (id) => setC((x) => { if (!x) return x; setSave("dirty"); return { ...x, pages: x.pages.map((y, j) => (j === i ? { ...y, image: id } : y)) }; })); }} /></label>
                    <button type="button" className="btn sm ghost" onClick={() => { set({ pages: pages.filter((_, j) => j !== i) }); setPage(""); }}>Remove page</button>
                  </div>
                </div>
              ))}
              {pages.length < 4 && <div><button type="button" className="btn sm" onClick={() => set({ pages: [...pages, { title: "", body: "", image: null }] })}>+ Add page</button></div>}
            </Section>
            <Section title="Contact and location">
              <label className="field">WhatsApp number<input className="input" inputMode="tel" maxLength={30} value={c.whatsapp} onChange={(e) => set({ whatsapp: e.target.value })} placeholder="0803 123 4567" /></label>
              <label className="field">Phone number<input className="input" inputMode="tel" maxLength={30} value={c.phone} onChange={(e) => set({ phone: e.target.value })} /></label>
              <label className="field">Email<input className="input" type="email" maxLength={100} value={c.email} onChange={(e) => set({ email: e.target.value })} /></label>
              <label className="field">Address (shows a map)<input className="input" maxLength={200} value={c.address} onChange={(e) => set({ address: e.target.value })} placeholder="12 Market Road, Aba, Abia" /></label>
              <label className="field">Opening hours<textarea className="input" rows={3} maxLength={400} value={c.hours} onChange={(e) => set({ hours: e.target.value })} style={area} placeholder={"Mon–Sat: 8am – 7pm\nSunday: closed"} /></label>
              <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={c.contactForm} onChange={(e) => set({ contactForm: e.target.checked })} /> Show a contact form (messages come to your email)</label>
            </Section>
            <Section title="Google">
              <p className="small soft" style={{ margin: 0 }}>Your website already tells Google about itself (a sitemap at <b>{(site.domain?.status === "active" ? `https://${site.domain.host}` : site.url).replace("https://", "")}/sitemap.xml</b>). To appear faster and see your searches, add it to Google Search Console:</p>
              <ol className="small soft" style={{ margin: 0, paddingLeft: 18 }}>
                <li>Open <a href="https://search.google.com/search-console" target="_blank" rel="noopener noreferrer">Google Search Console</a> → Add property → <b>URL prefix</b> → type your website address.</li>
                <li>Choose <b>HTML tag</b>. Copy only the code inside <code>content="…"</code> and paste it below. Publish, then press Verify at Google.</li>
                <li>In Search Console → Sitemaps, submit <b>sitemap.xml</b>.</li>
              </ol>
              <label className="field">Google verification code<input className="input" maxLength={100} value={c.googleVerification ?? ""} onChange={(e) => set({ googleVerification: e.target.value.replace(/^.*content="?/, "").replace(/".*$/, "").trim() })} placeholder="e.g. DhyDfESEI5l8_V5yNeXk096x…" /></label>
            </Section>
            <Section title="Social media">
              {(["instagram", "facebook", "tiktok"] as const).map((k) => (
                <label key={k} className="field">{k === "tiktok" ? "TikTok" : k[0].toUpperCase() + k.slice(1)} handle<input className="input" maxLength={60} value={c[k]} onChange={(e) => set({ [k]: e.target.value.replace(/^https?:\/\/[^/]+\//, "").replace(/[^A-Za-z0-9._@-]/g, "") } as Partial<Content>)} placeholder="@yourbusiness" /></label>
              ))}
            </Section>
          </div>
          <div className={`sb-preview ${tab === "edit" ? "sb-hide-narrow" : ""}`}>
            {previewPages.length > 0 && (
              <div className="row" style={{ gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                {([["", "Home"], ...previewPages] as const).map(([slug, title]) => <button key={slug || "home"} type="button" className={`btn sm ${page === slug ? "primary" : ""}`} onClick={() => setPage(slug)}>{title}</button>)}
              </div>
            )}
            <div className="sb-frame">
              <div className="sb-chrome"><span /><span /><span /><em>{site.url.replace("https://", "")}{page ? `/p/${page}` : ""}</em></div>
              {html ? <iframe title="Preview of your website" sandbox="" srcDoc={html} /> : <div className="muted small" style={{ padding: 20 }}>Preparing preview…</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
export default function Page() { return <Suspense><Editor /></Suspense>; }
