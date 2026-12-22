"use client";
import { useEffect, useState } from "react";
import { api, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Hours = Record<string, [string, string] | null>;
type PageCfg = { slug: string; link: string; businessName: string; about: string | null; address: string | null; phone: string | null; hours: Hours; stepMin: number; capacity: number; noticeHours: number; daysAhead: number; active: boolean };
type Service = { id: string; name: string; durationMin: number; price: number | null; deposit: number; active: boolean };
type Booking = { id: string; code: string; service: string; startsAt: string; endsAt: string; name: string; phone: string | null; email: string | null; note: string | null; deposit: number; status: string; source: string };
type Data = { page: PageCfg | null; services: Service[]; bookings: Booking[]; fees: { onSale: boolean; feePct: number; feeMin: number }; defaultHours: Hours; emailVerified: boolean };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const ST: Record<string, [string, string]> = { pending: ["Waiting for deposit", "gold"], confirmed: ["Booked", "ok"], completed: ["Came", ""], no_show: ["Didn't come", "bad"], cancelled: ["Cancelled", "bad"] };
const dayOf = (d: string) => new Date(d).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Lagos" });
const timeOf = (d: string) => new Date(d).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Africa/Lagos" });
const lagosDate = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
// Nigerian numbers to international form for wa.me (0803… → 234803…).
const waNumber = (p: string) => { const d = p.replace(/\D/g, ""); return d.startsWith("0") && d.length === 11 ? `234${d.slice(1)}` : d; };

// Account → Bookings: a booking page for the business, its services and the bookings that come in.
export default function Bookings() {
  const { data, reload } = useApi<Data>("/api/account/bookings", 60_000);
  if (!data) return <div className="card muted">Loading…</div>;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack" style={{ gap: 6 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>Bookings</h2>
        <span className="small soft">Your own booking page: clients pick a service, a day and a free time, and book themselves — no more back-and-forth on WhatsApp. Ask for a deposit to stop no-shows; it lands in your wallet (fee {data.fees.feePct}%, at least {ngn(data.fees.feeMin)}). You get a message for every booking and a summary each morning; clients get an email reminder the day before.</span>
        {!data.emailVerified && <span className="small muted">Confirm your account email to set up your booking page.</span>}
      </div>
      {data.page && <Share page={data.page} />}
      {data.page && <List data={data} reload={reload} />}
      {data.page && <Services data={data} reload={reload} />}
      <Setup data={data} reload={reload} />
    </div>
  );
}

function Share({ page }: { page: PageCfg }) {
  const toast = useToast();
  const wa = `https://wa.me/?text=${encodeURIComponent(`Book with ${page.businessName} here: ${page.link}`)}`;
  return (
    <div className="card row between" style={{ gap: 8 }}>
      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}><span className="xs muted" style={{ display: "block" }}>Your booking page{page.active ? "" : " (switched off)"}</span><a href={page.link} target="_blank" rel="noopener noreferrer"><b>{page.link}</b></a></span>
      <span className="row" style={{ gap: 6 }}>
        <button className="btn sm" onClick={() => navigator.clipboard?.writeText(page.link).then(() => toast("Copied")).catch(() => {})}>Copy</button>
        <a className="btn sm ghost" href={wa} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
      </span>
    </div>
  );
}

function List({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const [past, setPast] = useState(false);
  const [add, setAdd] = useState(false);
  const now = Date.now();
  const shown = data.bookings.filter((b) => (past ? new Date(b.endsAt).getTime() < now : new Date(b.endsAt).getTime() >= now));
  if (past) shown.reverse();
  const set = async (b: Booking, status: string) => {
    if (status === "cancelled" && !confirm(`Cancel ${b.name}'s booking? Tell them yourself${b.deposit > 0 ? " and agree any refund of the deposit with them" : ""}.`)) return;
    try { await api("PATCH", `/api/account/bookings/${b.id}`, { status }); reload(); } catch (x: any) { toast(x.message); }
  };
  const remind = (b: Booking) => `https://wa.me/${waNumber(b.phone!)}?text=${encodeURIComponent(`Hello ${b.name.split(" ")[0]}, this is ${data.page!.businessName}. A reminder of your ${b.service} booking on ${dayOf(b.startsAt)} at ${timeOf(b.startsAt)}.${data.page!.address ? ` Address: ${data.page!.address}.` : ""} See you then!`)}`;
  let lastDay = "";
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <div className="row between" style={{ gap: 8 }}>
        <h3 style={{ margin: 0 }}>{past ? "Past bookings (2 weeks)" : "Coming up"}</h3>
        <span className="row" style={{ gap: 6 }}>
          <button className="btn sm ghost" onClick={() => setPast(!past)}>{past ? "Coming up" : "Past"}</button>
          {data.services.some((s) => s.active) && <button className="btn sm" onClick={() => setAdd(!add)}>{add ? "Close" : "Add a booking"}</button>}
        </span>
      </div>
      {add && <AddBooking data={data} done={() => { setAdd(false); reload(); }} />}
      {!shown.length && <span className="small muted">{past ? "Nothing in the last two weeks." : "No bookings yet. Share your page link with your clients."}</span>}
      {shown.map((b) => {
        const day = dayOf(b.startsAt), head = day !== lastDay; lastDay = day;
        const [label, tone] = ST[b.status] ?? [b.status, ""];
        const isPast = new Date(b.endsAt).getTime() < now;
        return (
          <div key={b.id}>
            {head && <div className="xs muted" style={{ fontWeight: 700, textTransform: "uppercase", letterSpacing: ".05em", marginTop: 6 }}>{lagosDate(new Date(b.startsAt)) === lagosDate(new Date()) ? `Today · ${day}` : day}</div>}
            <div className="row between small" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 8, opacity: b.status === "cancelled" ? 0.6 : 1 }}>
              <span style={{ minWidth: 0, flex: "1 1 240px", overflowWrap: "anywhere" }}>
                <b>{timeOf(b.startsAt)}</b> · {b.name} · {b.service} <span className={`tag ${tone}`}>{label}</span>
                <span className="xs muted" style={{ display: "block" }}>{[b.phone, b.email, b.deposit > 0 ? `deposit ${ngn(b.deposit)}` : null, b.source === "manual" ? "added by you" : null, b.note ? `"${b.note}"` : null, `#${b.code}`].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="row" style={{ gap: 6 }}>
                {b.phone && b.status === "confirmed" && !isPast && <a className="btn sm" href={remind(b)} target="_blank" rel="noopener noreferrer">Remind on WhatsApp</a>}
                {b.status === "confirmed" && isPast && <><button className="btn sm" onClick={() => set(b, "completed")}>Came</button><button className="btn sm ghost" onClick={() => set(b, "no_show")}>Didn&apos;t come</button></>}
                {b.status === "confirmed" && !isPast && <button className="btn sm ghost" onClick={() => set(b, "cancelled")}>Cancel</button>}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function AddBooking({ data, done }: { data: Data; done: () => void }) {
  const toast = useToast();
  const svcs = data.services.filter((s) => s.active);
  const [f, setF] = useState({ serviceId: svcs[0]?.id ?? "", date: lagosDate(new Date()), time: "10:00", name: "", phone: "", note: "" });
  const [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api("POST", "/api/account/bookings", { ...f, phone: f.phone || undefined, note: f.note || undefined }); toast("Booking added"); done(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <form className="stack" style={{ gap: 8, background: "var(--surface-2)", padding: 12, borderRadius: 10 }} onSubmit={go}>
      <span className="xs muted">For a client who booked by phone or walked in. It takes the time on your page; no deposit, no email.</span>
      <div className="grid g2" style={{ gap: 8 }}>
        <label className="field">Service<select className="input" value={f.serviceId} onChange={(e) => setF({ ...f, serviceId: e.target.value })}>{svcs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <span className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
          <label className="field" style={{ flex: 1 }}>Day<input className="input" type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          <label className="field" style={{ flex: 1 }}>Time<input className="input" type="time" required step={300} value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></label>
        </span>
        <label className="field">Client&apos;s name<input className="input" required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field">Phone (optional)<input className="input" type="tel" maxLength={30} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
      </div>
      <label className="field">Note (optional)<input className="input" maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      <div><button className="btn primary sm" disabled={busy}>{busy ? "Adding…" : "Add booking"}</button></div>
    </form>
  );
}

function Services({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const blank = { name: "", durationMin: "60", price: "", deposit: "" };
  const [f, setF] = useState(blank);
  const [edit, setEdit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const body = () => ({ name: f.name, durationMin: Number(f.durationMin), priceNaira: f.price ? Number(f.price) : null, depositNaira: f.deposit ? Number(f.deposit) : 0 });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      if (edit) await api("PATCH", `/api/account/bookings/services/${edit}`, body()); else await api("POST", "/api/account/bookings/services", body());
      toast(edit ? "Saved" : "Service added"); setF(blank); setEdit(null); reload();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const toggle = async (s: Service) => { try { await api("PATCH", `/api/account/bookings/services/${s.id}`, { active: !s.active }); reload(); } catch (x: any) { toast(x.message); } };
  const dep = Number(f.deposit) || 0;
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <h3 style={{ margin: 0 }}>Services</h3>
      {!data.services.length && <span className="small muted">Add what clients can book, like &quot;Haircut, 45 minutes&quot; or &quot;Consultation, 30 minutes&quot;.</span>}
      {data.services.map((s) => (
        <div key={s.id} className="row between small" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 8, opacity: s.active ? 1 : 0.6 }}>
          <span style={{ minWidth: 0, flex: "1 1 220px" }}><b>{s.name}</b> · {s.durationMin} min{s.price != null ? ` · ${ngn(s.price)}` : ""}
            <span className="xs muted" style={{ display: "block" }}>{s.deposit > 0 ? `${ngn(s.deposit)} deposit to book` : "No deposit"}{s.active ? "" : " · hidden from your page"}</span></span>
          <span className="row" style={{ gap: 6 }}>
            <button className="btn sm ghost" onClick={() => { setEdit(s.id); setF({ name: s.name, durationMin: String(s.durationMin), price: s.price != null ? String(s.price / 100) : "", deposit: s.deposit ? String(s.deposit / 100) : "" }); }}>Edit</button>
            <button className="btn sm ghost" onClick={() => toggle(s)}>{s.active ? "Hide" : "Show"}</button>
          </span>
        </div>
      ))}
      <form className="stack" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 10 }} onSubmit={save}>
        <b className="small">{edit ? "Edit service" : "Add a service"}</b>
        <div className="grid g2" style={{ gap: 8 }}>
          <label className="field">Name<input className="input" required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Braids · Consultation · Car wash" /></label>
          <label className="field">How long (minutes)<input className="input" inputMode="numeric" required value={f.durationMin} onChange={(e) => setF({ ...f, durationMin: e.target.value.replace(/\D/g, "") })} /></label>
          <label className="field">Price ₦ (optional, shown to clients)<input className="input" inputMode="numeric" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/\D/g, "") })} /></label>
          <label className="field">Deposit ₦ to book (0 for none, else ₦100 or more)<input className="input" inputMode="numeric" value={f.deposit} onChange={(e) => setF({ ...f, deposit: e.target.value.replace(/\D/g, "") })} disabled={!data.fees.onSale && !dep} /></label>
        </div>
        {dep >= 100 && <span className="xs muted">The client pays {ngn(dep * 100)} when booking; you receive {ngn(dep * 100 - Math.max(data.fees.feeMin, Math.ceil((dep * data.fees.feePct) / 100) * 100))} in your wallet.</span>}
        <div className="row" style={{ gap: 6 }}>
          <button className="btn primary sm" disabled={busy}>{busy ? "Saving…" : edit ? "Save" : "Add service"}</button>
          {edit && <button type="button" className="btn sm ghost" onClick={() => { setEdit(null); setF(blank); }}>Cancel</button>}
        </div>
      </form>
    </div>
  );
}

function Setup({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const p = data.page;
  const init = () => ({ businessName: p?.businessName ?? "", slug: p?.slug ?? "", about: p?.about ?? "", address: p?.address ?? "", phone: p?.phone ?? "",
    hours: (p?.hours ?? data.defaultHours) as Hours, stepMin: p?.stepMin ?? 30, capacity: p?.capacity ?? 1, noticeHours: p?.noticeHours ?? 2, daysAhead: p?.daysAhead ?? 30, active: p?.active ?? true });
  const [f, setF] = useState(init);
  const [open, setOpen] = useState(!p);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setF(init()); }, [p?.slug]); // eslint-disable-line react-hooks/exhaustive-deps
  const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  const setDay = (d: number, v: [string, string] | null) => setF({ ...f, hours: { ...f.hours, [d]: v } });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api<{ link: string }>("PUT", "/api/account/bookings/page", { ...f, about: f.about || undefined, address: f.address || undefined, phone: f.phone || undefined });
      toast(p ? "Saved" : "Your booking page is ready — now add your services"); if (!p) await navigator.clipboard?.writeText(r.link).catch(() => {});
      setOpen(false); reload();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  if (p && !open) return <div className="card row between"><span className="small soft">Business details, opening hours and booking rules</span><button className="btn sm" onClick={() => setOpen(true)}>Edit page settings</button></div>;
  return (
    <form className="card stack" style={{ gap: 10 }} onSubmit={save}>
      <h3 style={{ margin: 0 }}>{p ? "Page settings" : "Set up your booking page"}</h3>
      <div className="grid g2" style={{ gap: 8 }}>
        <label className="field">Business name<input className="input" required minLength={2} maxLength={80} value={f.businessName} onChange={(e) => setF({ ...f, businessName: e.target.value, slug: !p && (!f.slug || f.slug === slugify(f.businessName)) ? slugify(e.target.value) : f.slug })} placeholder="Amaka's Salon" /></label>
        <label className="field">Page link<span className="row" style={{ gap: 4, flexWrap: "nowrap" }}><span className="xs muted" style={{ whiteSpace: "nowrap" }}>royalmancloud.com/book/</span><input className="input" required minLength={3} maxLength={40} value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })} placeholder="amaka-salon" /></span></label>
        <label className="field">Address (optional)<input className="input" maxLength={200} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="12 Allen Avenue, Ikeja" /></label>
        <label className="field">Business phone (optional)<input className="input" type="tel" maxLength={30} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
      </div>
      <label className="field">About (optional)<textarea className="input" rows={2} maxLength={600} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} placeholder="What you do, parking, what to bring…" /></label>
      <div className="stack" style={{ gap: 4 }}>
        <b className="small">Opening hours</b>
        {ORDER.map((d) => { const v = f.hours[d] ?? null; return (
          <div key={d} className="row small" style={{ gap: 8, flexWrap: "nowrap" }}>
            <label className="row" style={{ gap: 6, width: 130, flexWrap: "nowrap" }}><input type="checkbox" checked={!!v} onChange={(e) => setDay(d, e.target.checked ? ["09:00", "18:00"] : null)} />{DAYS[d]}</label>
            {v ? <><input className="input" type="time" style={{ width: 120 }} value={v[0]} onChange={(e) => setDay(d, [e.target.value, v[1]])} /> to <input className="input" type="time" style={{ width: 120 }} value={v[1]} onChange={(e) => setDay(d, [v[0], e.target.value])} /></> : <span className="muted">Closed</span>}
          </div>
        ); })}
      </div>
      <div className="grid g2" style={{ gap: 8 }}>
        <label className="field">Times offered every<select className="input" value={f.stepMin} onChange={(e) => setF({ ...f, stepMin: Number(e.target.value) })}><option value={15}>15 minutes</option><option value={30}>30 minutes</option><option value={60}>hour</option></select></label>
        <label className="field">Clients you can take at the same time<input className="input" type="number" min={1} max={20} value={f.capacity} onChange={(e) => setF({ ...f, capacity: Number(e.target.value) || 1 })} /></label>
        <label className="field">Earliest booking (hours from now)<input className="input" type="number" min={0} max={168} value={f.noticeHours} onChange={(e) => setF({ ...f, noticeHours: Math.max(0, Number(e.target.value) || 0) })} /></label>
        <label className="field">Furthest ahead (days)<input className="input" type="number" min={1} max={90} value={f.daysAhead} onChange={(e) => setF({ ...f, daysAhead: Number(e.target.value) || 30 })} /></label>
      </div>
      {p && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Taking online bookings (untick to pause your page)</label>}
      <div className="row" style={{ gap: 6 }}>
        <button className="btn primary" disabled={busy || !data.emailVerified}>{busy ? "Saving…" : p ? "Save" : "Create my booking page"}</button>
        {p && <button type="button" className="btn ghost" onClick={() => { setF(init()); setOpen(false); }}>Close</button>}
      </div>
    </form>
  );
}
