"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";
import { ServiceOrderForm } from "@/components/service-order";
import { type ServicePackage } from "@/lib/services";

type KitRow = { id: string; code: string; name: string | null; completed_at: string | null };
type List = { kits: KitRow[]; package: ServicePackage | null };
type Tier = { tier: string | null; name?: string; majorImportance: boolean; why: string[]; registration: { fee: number; renewYearly: boolean; note: string } | null;
  car: { fee: number; lateFee: number; due: string; viaDpco: boolean } | null; dpo: boolean; duties: string[] };
type Answers = { name: string; website: string; address: string; phone: string; email: string; dpoName: string; sector: string; people: number; staff: number; before2023: boolean;
  started: string; registeredOn: string; data: string[]; purposes: string[]; thirdParties: string[]; abroad: boolean; otherTrackers: string; retention: string };
type Kit = { id: string; answers: Partial<Answers>; completedAt: string | null; tier: Tier | null; usesCookies: boolean; docs: { id: string; title: string; body: string }[];
  links: { privacy: string; banner: string }; options: { data: Record<string, string>; purposes: Record<string, string>; thirdParties: Record<string, string>; sectors: Record<string, string> } };

const EMPTY: Answers = { name: "", website: "", address: "", phone: "", email: "", dpoName: "", sector: "other", people: 0, staff: 0, before2023: true, started: "", registeredOn: "",
  data: ["contact"], purposes: ["orders", "support"], thirdParties: ["payment", "hosting"], abroad: false, otherTrackers: "", retention: "" };

// Account → NDPA kit: answer a few questions; get the privacy policy, cookie banner, NDPC tier and deadlines.
export default function NdpaKit() {
  const { data, reload } = useApi<List>("/api/account/ndpa");
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <div className="card muted">Loading…</div>;
  const id = open ?? data.kits[0]?.id ?? null;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack" style={{ gap: 6 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>NDPA kit <span className="tag gold">Data protection</span></h2>
        <span className="small soft">The Nigeria Data Protection Act 2023 applies to every business that keeps customers&apos; names, phone numbers or other personal data. Answer a few questions and we write your privacy policy, give you a cookie banner, tell you whether you must register with the NDPC, and remind you before every deadline.</span>
        <span className="xs muted">A starter kit, not legal advice. We aren&apos;t a licensed Data Protection Compliance Organisation (DPCO): if your tier must file an audit return, it goes through a licensed DPCO.</span>
      </div>
      {data.kits.length > 1 && (
        <div className="card row" style={{ gap: 6 }}>
          {data.kits.map((k) => <button key={k.id} className={`btn sm ${id === k.id ? "primary" : "ghost"}`} onClick={() => setOpen(k.id)}>{k.name || "My kit"}</button>)}
        </div>
      )}
      {id ? <KitView key={id} id={id} onSaved={reload} /> : <Buy pkg={data.package} />}
    </div>
  );
}

function Buy({ pkg }: { pkg: ServicePackage | null }) {
  const [ordering, setOrdering] = useState(false);
  if (!pkg) return (
    <div className="card stack" style={{ gap: 6 }}>
      <b>The NDPA kit opens soon</b>
      <span className="small soft">Meanwhile, see your free data protection score with our <Link href="/seo-scan">website scan</Link>, and check whether you must register with the NDPC on the <Link href="/ndpa">NDPA page</Link>.</span>
    </div>
  );
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <b>{pkg.name}</b>
      <span className="price" style={{ fontSize: 22 }}>{ngn(pkg.price)}<span className="xs muted"> once</span></span>
      <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{pkg.features.map((f) => <li key={f}>{f}</li>)}</ul>
      {ordering ? <ServiceOrderForm pkg={pkg} onDone={() => setOrdering(false)} onCancel={() => setOrdering(false)} /> : <button className="btn primary" style={{ alignSelf: "flex-start" }} onClick={() => setOrdering(true)}>Get the NDPA kit</button>}
      <span className="xs muted">After payment your kit appears here straight away.</span>
    </div>
  );
}

function KitView({ id, onSaved }: { id: string; onSaved: () => void }) {
  const { data, reload } = useApi<Kit>(`/api/account/ndpa/${id}`);
  const [editing, setEditing] = useState(false);
  if (!data) return <div className="card muted">Loading…</div>;
  if (!data.completedAt || editing) return <Questions kit={data} onSaved={() => { setEditing(false); reload(); onSaved(); }} onCancel={data.completedAt ? () => setEditing(false) : undefined} />;
  return (
    <>
      {data.tier && <TierCard t={data.tier} />}
      <Website kit={data} />
      <div className="card stack" style={{ gap: 10 }}>
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0 }}>Your documents</h3>
          <button className="btn sm ghost" onClick={() => setEditing(true)}>Change my answers</button>
        </div>
        <span className="small soft">Written from your answers. Read them, keep a copy, and share the staff ones with your team. Your NDPC deadlines are in <Link href="/account/reminders">Reminders</Link>.</span>
        {data.docs.map((d) => <Doc key={d.id} d={d} />)}
      </div>
    </>
  );
}

function TierCard({ t }: { t: Tier }) {
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <h3 style={{ margin: 0 }}>{t.majorImportance ? `You must register with the NDPC: ${t.name}` : "You don't need to register with the NDPC"}</h3>
      {t.why.map((w) => <span key={w} className="small soft">{w}</span>)}
      {t.registration && <span className="small">Registration fee: <b>{ngn(t.registration.fee)}</b>{t.registration.renewYearly ? " every year" : " once"}. {t.registration.note}</span>}
      {t.car && <span className="small">Compliance Audit Return: due <b>{t.car.due}</b>, filing fee <b>{ngn(t.car.fee)}</b> ({ngn(t.car.lateFee)} if late), filed through a licensed DPCO.</span>}
      <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{t.duties.map((d) => <li key={d}>{d}</li>)}</ul>
      <span className="xs muted">From the NDPC&apos;s GAID 2025 (Schedules 7 and 10). Fees can change: check ndpc.gov.ng before paying.</span>
    </div>
  );
}

function Website({ kit }: { kit: Kit }) {
  const toast = useToast();
  const copy = (s: string, what: string) => navigator.clipboard.writeText(s).then(() => toast(`${what} copied`), () => toast("Couldn't copy: select it and copy by hand"));
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <h3 style={{ margin: 0 }}>Put it on your website</h3>
      <div className="stack" style={{ gap: 4 }}>
        <b className="small">1. Link your privacy policy in the footer of every page</b>
        <span className="small soft">We host it for you, always up to date with your answers:</span>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <a className="mono small" href={kit.links.privacy} target="_blank" rel="noopener noreferrer" style={{ wordBreak: "break-all" }}>{kit.links.privacy}</a>
          <button className="btn sm ghost" onClick={() => copy(kit.links.privacy, "Link")}>Copy link</button>
        </div>
      </div>
      {kit.usesCookies ? (
        <div className="stack" style={{ gap: 4 }}>
          <b className="small">2. Add the cookie banner</b>
          <span className="small soft">Paste this line just before <code>&lt;/body&gt;</code> on every page (in WordPress: a header/footer plugin). It shows Accept and Reject in the middle of the screen, as the NDPC asks, and a &quot;Cookie settings&quot; button to change the choice later.</span>
          <pre className="mono xs" style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", margin: 0, padding: 10, background: "var(--panel-2, #f5f5f5)", borderRadius: 8 }}>{kit.links.banner}</pre>
          <button className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => copy(kit.links.banner, "Banner code")}>Copy banner code</button>
          <span className="small soft">3. So trackers wait for Accept, change each tracker&apos;s <code>&lt;script&gt;</code> to <code>&lt;script type=&quot;text/plain&quot; data-consent=&quot;analytics&quot;&gt;</code> (Google Analytics, Meta Pixel and the like). Ask us in <Link href="/account/tickets">Support</Link> if you&apos;d like us to do it.</span>
        </div>
      ) : (
        <span className="small soft">You told us your website uses no tracking or advertising cookies, so it doesn&apos;t need a cookie banner. If you add Google Analytics, a Meta Pixel or similar later, update your answers and add the banner.</span>
      )}
    </div>
  );
}

function Doc({ d }: { d: { id: string; title: string; body: string } }) {
  const [open, setOpen] = useState(d.id === "privacy");
  const toast = useToast();
  const download = () => {
    const url = URL.createObjectURL(new Blob([d.body.replace(/^# /gm, "")], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `${d.title}.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="card stack" style={{ gap: 8, padding: 14 }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
        <button className="btn sm ghost" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "▾" : "▸"} {d.title}</button>
        <span className="row" style={{ gap: 6 }}>
          <button className="btn sm ghost" onClick={() => navigator.clipboard.writeText(d.body.replace(/^# /gm, "")).then(() => toast("Copied"), () => toast("Couldn't copy"))}>Copy</button>
          <button className="btn sm ghost" onClick={download}>Download</button>
        </span>
      </div>
      {open && <div className="small" style={{ whiteSpace: "pre-wrap", lineHeight: 1.6 }}>{d.body.split("\n").map((l, i) => l.startsWith("# ") ? <b key={i} style={{ display: "block", marginTop: 10 }}>{l.slice(2)}</b> : <span key={i}>{l}{"\n"}</span>)}</div>}
    </div>
  );
}

function Questions({ kit, onSaved, onCancel }: { kit: Kit; onSaved: () => void; onCancel?: () => void }) {
  const toast = useToast();
  const [a, setA] = useState<Answers>({ ...EMPTY, ...kit.answers } as Answers);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setA({ ...EMPTY, ...kit.answers } as Answers); }, [kit.answers]);
  const set = <K extends keyof Answers>(k: K, v: Answers[K]) => setA((x) => ({ ...x, [k]: v }));
  const toggle = (k: "data" | "purposes" | "thirdParties", v: string) => setA((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));
  const save = async () => {
    setBusy(true);
    try { const r = await api("PUT", `/api/account/ndpa/${kit.id}`, a); toast(`Documents written; ${r.reminders} deadline${r.reminders === 1 ? "" : "s"} added to Reminders`); onSaved(); }
    catch (e: any) { toast(e.message); } finally { setBusy(false); }
  };
  const checks = (k: "data" | "purposes" | "thirdParties", opts: Record<string, string>) => (
    <div className="grid" style={{ gap: 6, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
      {Object.entries(opts).map(([v, label]) => (
        <label key={v} className="small row" style={{ gap: 8, alignItems: "flex-start" }}><input type="checkbox" checked={a[k].includes(v)} onChange={() => toggle(k, v)} /> <span>{label}</span></label>
      ))}
    </div>
  );
  return (
    <div className="card stack" style={{ gap: 14 }}>
      <h3 style={{ margin: 0 }}>Tell us about your business</h3>
      <span className="small soft">About 5 minutes. You can change the answers any time and the documents update.</span>
      <div className="grid g2" style={{ gap: 10 }}>
        <label className="field">Business name<input className="input" value={a.name} onChange={(e) => set("name", e.target.value)} maxLength={120} /></label>
        <label className="field">Website (if any)<input className="input" value={a.website} onChange={(e) => set("website", e.target.value)} placeholder="https://" maxLength={200} /></label>
        <label className="field">Address<input className="input" value={a.address} onChange={(e) => set("address", e.target.value)} maxLength={200} /></label>
        <label className="field">Phone<input className="input" value={a.phone} onChange={(e) => set("phone", e.target.value)} maxLength={30} inputMode="tel" /></label>
        <label className="field">Email for privacy questions<input className="input" type="email" value={a.email} onChange={(e) => set("email", e.target.value)} maxLength={120} /></label>
        <label className="field">Person in charge of data protection (optional)<input className="input" value={a.dpoName} onChange={(e) => set("dpoName", e.target.value)} maxLength={80} /></label>
      </div>
      <b>Your organisation</b>
      <div className="grid g2" style={{ gap: 10 }}>
        <label className="field">What best describes you?<select className="input" value={a.sector} onChange={(e) => set("sector", e.target.value)}>{Object.entries(kit.options.sectors).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="field">About how many people&apos;s data do you handle in 6 months? (customers, students, patients, staff)<input className="input" type="number" min={0} value={a.people} onChange={(e) => set("people", Number(e.target.value))} /></label>
        <label className="field">Number of staff<input className="input" type="number" min={0} value={a.staff} onChange={(e) => set("staff", Number(e.target.value))} /></label>
        <label className="field">When did you start?<select className="input" value={a.before2023 ? "yes" : "no"} onChange={(e) => set("before2023", e.target.value === "yes")}><option value="yes">Before 12 June 2023</option><option value="no">On or after 12 June 2023</option></select></label>
        {!a.before2023 && <label className="field">Start date<input className="input" type="date" value={a.started} onChange={(e) => set("started", e.target.value)} /></label>}
        <label className="field">Already registered with the NDPC? Date (optional)<input className="input" type="date" value={a.registeredOn} onChange={(e) => set("registeredOn", e.target.value)} /></label>
      </div>
      <b>What personal data do you collect?</b>
      {checks("data", kit.options.data)}
      <b>What do you use it for?</b>
      {checks("purposes", kit.options.purposes)}
      <b>Who do you share it with, or which tools do you use?</b>
      {checks("thirdParties", kit.options.thirdParties)}
      <div className="grid g2" style={{ gap: 10 }}>
        <label className="small row" style={{ gap: 8 }}><input type="checkbox" checked={a.abroad} onChange={(e) => set("abroad", e.target.checked)} /> Some of these tools keep data outside Nigeria (Google, Meta, Microsoft and most email services do)</label>
        <label className="field">Other trackers on your website (optional)<input className="input" value={a.otherTrackers} onChange={(e) => set("otherTrackers", e.target.value)} placeholder="e.g. Hotjar, TikTok Pixel" maxLength={200} /></label>
        <label className="field">How long do you keep data? (optional)<input className="input" value={a.retention} onChange={(e) => set("retention", e.target.value)} placeholder="e.g. while you're a customer and 6 years after" maxLength={300} /></label>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={busy || a.name.trim().length < 2 || !a.email.includes("@")} onClick={save}>{busy ? "Writing…" : "Write my documents"}</button>
        {onCancel && <button className="btn ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  );
}
