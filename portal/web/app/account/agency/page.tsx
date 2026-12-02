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

      {a?.status === "active" && <ClientReports />}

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

type Reports = { onSale: boolean; price: number; sites: { id: string; domain: string; clientName: string; monthly: boolean; last: null | { period: string; health: number | null; link: string; at: string } }[] };

// Client reports: a website-health report in your brand for each client website, made now or every month by itself,
// to send to your clients (or sell to them as a monthly service).
function ClientReports() {
  const toast = useToast();
  const { data, reload } = useApi<Reports>("/api/account/agency/reports");
  const [domain, setDomain] = useState(""), [client, setClient] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  if (!data) return null;
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy("add");
    try { await api("POST", "/api/account/agency/reports/sites", { domain, clientName: client }); setDomain(""); setClient(""); toast("Added"); reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(null); }
  };
  const make = async (id: string) => {
    if (!confirm(`Make a report now for ${ngn(data.price)} from your wallet?`)) return;
    setBusy(id);
    try { const r = await api<{ link: string }>("POST", `/api/account/agency/reports/sites/${id}/report`, {}); toast("Report ready"); reload(); window.open(r.link, "_blank", "noopener"); }
    catch (x: any) { toast(x.message); } finally { setBusy(null); }
  };
  const patch = async (id: string, body: object) => { try { await api("PATCH", `/api/account/agency/reports/sites/${id}`, body); reload(); } catch (x: any) { toast(x.message); } };
  const remove = async (id: string, d: string) => { if (!confirm(`Remove ${d} and its reports?`)) return; try { await api("DELETE", `/api/account/agency/reports/sites/${id}`); reload(); } catch (x: any) { toast(x.message); } };
  const month = (p: string) => new Date(`${p}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>Client reports</h3>
        <span className="tag gold">{ngn(data.price)} per report</span>
      </div>
      <span className="small soft">A monthly website health report in <b>your</b> name, colours and logo — online or not, speed, SSL, security, Google basics, broken links, and what changed since last month. Share the link or save it as a PDF. Many agencies charge clients ₦5,000–₦20,000 a month for this.</span>
      {!data.onSale && <span className="small muted">Client reports open soon — you can add your clients' websites now.</span>}
      <form className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={add}>
        <input className="input" style={{ flex: "1 1 200px" }} placeholder="clientsite.com" value={domain} onChange={(e) => setDomain(e.target.value)} required />
        <input className="input" style={{ flex: "1 1 200px" }} placeholder="Client's name" value={client} onChange={(e) => setClient(e.target.value)} required minLength={2} />
        <button className="btn" disabled={busy === "add"}>Add website</button>
      </form>
      {data.sites.map((s) => (
        <div key={s.id} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 8 }}>
          <span style={{ minWidth: 0, overflowWrap: "anywhere", flex: "1 1 240px" }}>
            <b>{s.clientName}</b> · {s.domain}
            <span className="xs muted" style={{ display: "block" }}>{s.last ? `Last report: ${month(s.last.period)} · health ${s.last.health ?? "—"}/100` : "No report yet"}</span>
            <label className="xs" style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 4 }}><input type="checkbox" checked={s.monthly} onChange={(e) => patch(s.id, { monthly: e.target.checked })} /> Make a report every month by itself (on the 1st, {ngn(data.price)} from your wallet)</label>
          </span>
          <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            {s.last && <a className="btn sm" href={s.last.link} target="_blank" rel="noopener noreferrer">Open</a>}
            {s.last && <button className="btn sm ghost" onClick={() => navigator.clipboard?.writeText(s.last!.link).then(() => toast("Link copied — send it to your client")).catch(() => {})}>Copy link</button>}
            <button className="btn sm primary" disabled={!data.onSale || busy === s.id} onClick={() => make(s.id)}>{busy === s.id ? "Checking…" : "Make report now"}</button>
            <button className="btn sm ghost" onClick={() => remove(s.id, s.domain)}>Remove</button>
          </span>
        </div>
      ))}
    </div>
  );
}
