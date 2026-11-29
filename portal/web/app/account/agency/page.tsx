"use client";
import { useEffect, useState } from "react";
import { api, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Data = { agency: null | { slug: string; name: string; logoUrl: string | null; color: string | null; whatsapp: string | null; email: string | null; status: "pending" | "active" | "suspended"; markupPct: number; link: string };
  clients?: { id: string; name: string; email: string; since: string; hosting: number; domains: number; earned: number }[]; earnings?: { total: number; month: number } };

// Account → Agency: resell Royalman Cloud under your own brand. Your clients pay your price; your markup lands in
// your wallet by itself when they pay.
export default function AgencyAccount() {
  const toast = useToast();
  const { data, reload } = useApi<Data>("/api/account/agency");
  const [f, setF] = useState({ slug: "", name: "", logoUrl: "", color: "#0b1d51", whatsapp: "", email: "", markupPct: 20 });
  const [busy, setBusy] = useState(false);
  useEffect(() => { const a = data?.agency; if (a) setF({ slug: a.slug, name: a.name, logoUrl: a.logoUrl ?? "", color: a.color ?? "#0b1d51", whatsapp: a.whatsapp ?? "", email: a.email ?? "", markupPct: a.markupPct }); }, [data]);
  if (!data) return <div className="card muted">Loading…</div>;
  const a = data.agency;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api("POST", "/api/account/agency", { ...f, markupPct: Number(f.markupPct) }); toast(a ? "Saved" : "Sent — we'll email you when it's approved"); reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack" style={{ gap: 8 }}>
        <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
          <h2 style={{ fontSize: 18, margin: 0 }}>Agency</h2>
          {a && <span className={`tag ${a.status === "active" ? "ok" : a.status === "pending" ? "gold" : "bad"}`}>{a.status === "active" ? "Approved" : a.status === "pending" ? "Waiting for approval" : "Paused"}</span>}
        </div>
        <span className="small soft">Web designer or agency? Sell domains, hosting and websites under your own brand. Your clients sign up on your page and pay your price; we do the servers, support and billing, and your markup goes into your wallet by itself every time a client pays.</span>
        {a?.status === "active" && (
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span className="small">Your page:</span><code style={{ overflowWrap: "anywhere" }}>{a.link}</code>
            <button className="btn sm" onClick={() => navigator.clipboard?.writeText(a.link).then(() => toast("Copied")).catch(() => {})}>Copy</button>
            <a className="btn sm ghost" href={a.link} target="_blank" rel="noopener noreferrer">Open</a>
          </div>
        )}
      </div>

      {a?.status === "active" && data.earnings && (
        <div className="grid g3">
          <div className="card stack"><span className="muted small">Earned this month</span><b style={{ fontSize: 24 }}>{ngn(data.earnings.month)}</b></div>
          <div className="card stack"><span className="muted small">Earned in total</span><b style={{ fontSize: 24 }}>{ngn(data.earnings.total)}</b></div>
          <div className="card stack"><span className="muted small">Clients</span><b style={{ fontSize: 24 }}>{data.clients?.length ?? 0}</b></div>
        </div>
      )}

      <form className="card stack" style={{ gap: 10 }} onSubmit={save}>
        <h3 style={{ margin: 0 }}>{a ? "Your brand" : "Apply for an agency account"}</h3>
        <div className="grid g2" style={{ gap: 10 }}>
          <label className="field">Agency name<input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={60} required /></label>
          <label className="field">Your link: royalmancloud.com/a/<input className="input" value={f.slug} disabled={a?.status === "active"} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 30) })} placeholder="ada-designs" required /></label>
          <label className="field">Logo link (https://…, optional)<input className="input" value={f.logoUrl} onChange={(e) => setF({ ...f, logoUrl: e.target.value })} placeholder="https://…/logo.png" /></label>
          <label className="field">Brand colour<input className="input" type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} /></label>
          <label className="field">WhatsApp for your clients<input className="input" value={f.whatsapp} onChange={(e) => setF({ ...f, whatsapp: e.target.value })} placeholder="+234 803 000 0000" /></label>
          <label className="field">Email for your clients<input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        </div>
        <label className="field">Your markup on every order: <b>{f.markupPct}%</b>
          <input type="range" min={0} max={100} step={5} value={f.markupPct} onChange={(e) => setF({ ...f, markupPct: Number(e.target.value) })} /></label>
        <span className="xs muted">Example: Starter hosting is {ngn(2_500_000)}/year with us; your client pays {ngn(Math.round(25_000 * (1 + f.markupPct / 100)) * 100)} and you earn {ngn(Math.round(25_000 * f.markupPct / 100) * 100)}. Wallet top-ups have no markup.</span>
        <div><button className="btn primary" disabled={busy}>{busy ? "Saving…" : a ? "Save" : "Apply"}</button></div>
      </form>

      {a?.status === "active" && (
        <div className="card stack" style={{ gap: 6 }}>
          <h3 style={{ margin: 0 }}>Your clients</h3>
          {!data.clients?.length && <span className="small muted">No clients yet — share your link.</span>}
          {data.clients?.map((c) => (
            <div key={c.id} className="row between small" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 6 }}>
              <span style={{ minWidth: 0, overflowWrap: "anywhere" }}><b>{c.name}</b> · {c.email}<span className="xs muted" style={{ display: "block" }}>{c.hosting} hosting · {c.domains} domain{c.domains === 1 ? "" : "s"} · since {new Date(c.since).toLocaleDateString("en-GB")}</span></span>
              <b>{ngn(c.earned)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
