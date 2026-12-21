"use client";
import { useState } from "react";
import Link from "next/link";
import { api, date, daysUntil, ngn, useApi } from "@/lib/api";
import { cart, topupLabel, topupTotal } from "@/lib/cart";
import { useToast } from "@/components/site";

type Num = { id: string; number: string | null; pretty: string; product: string; status: string; paidUntil: string | null; emailSms: boolean; texts: number; price: number; areaCode: string | null; forwardTo: string | null; forwarding: boolean; voicemail: Vm; docs: Docs | null };
type Docs = { status: "submitted" | "pending" | "approved" | "declined"; feedback: string | null; at: string };
type Vm = { on: boolean; greeting: string; ringSeconds: number; email: boolean; unheard: number; blocked: string[] };
type Message = { id: string; from: string | null; seconds: number; heard: boolean; at: string };
type Call = { from: string | null; at: string | null; minutes: number; charged: number };
type Text = { from: string; body: string; at: string };

const STATUS: Record<string, [string, string]> = {
  queued: ["Setting up…", "gold"], provisioning: ["Setting up…", "gold"], active: ["Active", "ok"],
  suspended: ["Paused — renew", "bad"], failed: ["Setup problem — we're on it", "bad"],
  needs_docs: ["Send your papers", "gold"], docs_review: ["Papers being checked", "gold"],
};
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Inbox({ id }: { id: string }) {
  const { data } = useApi<{ texts: Text[] }>(`/api/account/numbers/${id}/texts`, 15000);
  if (!data) return <p className="muted small">Loading texts…</p>;
  if (!data.texts.length) return <p className="muted small">No texts yet. They appear here within seconds of arriving.</p>;
  return (
    <div className="stack" style={{ gap: 6 }}>
      {data.texts.map((t, i) => (
        <div key={i} style={{ background: "var(--surface-2)", borderRadius: 10, padding: "8px 12px" }}>
          <div className="row between xs muted" style={{ gap: 8 }}><span>From {t.from}</span><span>{when(t.at)}</span></div>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{t.body}</div>
        </div>
      ))}
    </div>
  );
}

function Forwarding({ n, perMinute, balance, reload }: { n: Num; perMinute: number; balance: number; reload: () => void }) {
  const toast = useToast();
  const [to, setTo] = useState(n.forwardTo ? `0${n.forwardTo.slice(4)}` : "");
  const [busy, setBusy] = useState(false);
  const [topup, setTopup] = useState(2000);
  const fund = () => { cart.add({ kind: "wallet_topup", amount: topup * 100, price: topupTotal(topup * 100), label: topupLabel(topup * 100) }); toast("Added to cart — pay to fund your wallet"); };
  const { data } = useApi<{ calls: Call[] }>(`/api/account/numbers/${n.id}/calls`, 60000);
  const set = async (value: string | null) => {
    setBusy(true);
    try { await api("PUT", `/api/account/numbers/${n.id}/forwarding`, { to: value }); toast(value ? "Calls now ring your phone" : "Forwarding off"); await reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ gap: 8, borderTop: "1px dashed var(--border)", paddingTop: 10 }}>
      <b className="small">📞 Call forwarding <span className={`tag ${n.forwarding ? "ok" : ""}`}>{n.forwarding ? "On" : "Off"}</span></b>
      <p className="muted xs" style={{ margin: 0 }}>Calls to {n.pretty} ring your Nigerian phone. {ngn(perMinute)} per minute (rounded up), paid from your wallet ({ngn(balance)} now). It switches off by itself if the wallet runs low.</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <input className="input" type="tel" style={{ width: 200 }} placeholder="Your phone, e.g. 0803…" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn sm primary" disabled={busy || !to} onClick={() => set(to)}>{n.forwarding ? "Update" : "Switch on"}</button>
        {n.forwarding && <button className="btn sm ghost" disabled={busy} onClick={() => set(null)}>Switch off</button>}
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <span className="small">Wallet: <b>{ngn(balance)}</b></span>
        <select className="input" style={{ width: 120 }} value={topup} onChange={(e) => setTopup(Number(e.target.value))} aria-label="Top-up amount">{[1000, 2000, 5000, 10000, 20000].map((t) => <option key={t} value={t}>{ngn(t * 100)}</option>)}</select>
        <button className="btn sm" onClick={fund}>Fund wallet</button>
        <Link className="btn sm ghost" href="/cart">Cart</Link>
      </div>
      {!!data?.calls.length && (
        <div className="small">{data.calls.slice(0, 5).map((c, i) => <div key={i} className="muted xs">{c.at ? new Date(c.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""} · from {c.from ?? "unknown"} · {c.minutes} min · {ngn(c.charged)}</div>)}</div>
      )}
    </div>
  );
}

function Voicemail({ n, reload }: { n: Num; reload: () => void }) {
  const toast = useToast();
  const vm = n.voicemail;
  const [greeting, setGreeting] = useState(vm.greeting);
  const [busy, setBusy] = useState(false);
  const base = `/api/account/numbers/${n.id}`;
  const { data, reload: reloadList } = useApi<{ voicemails: Message[] }>(`${base}/voicemails`, 30000);
  const run = async (method: string, path: string, body?: unknown, done?: string) => {
    setBusy(true);
    try { await api(method, path, body); if (done) toast(done); await Promise.all([reload(), reloadList()]); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const save = (change: Partial<{ on: boolean; greeting: string; ringSeconds: number; email: boolean }>, done: string) =>
    run("PUT", `${base}/voicemail`, { on: vm.on, ...change }, done);
  const block = (caller: string, blocked: boolean) => run("PUT", `${base}/blocked`, { caller, blocked }, blocked ? "Caller blocked" : "Caller unblocked");

  return (
    <div className="stack" style={{ gap: 8, borderTop: "1px dashed var(--border)", paddingTop: 10 }}>
      <b className="small">🎙️ Voicemail <span className={`tag ${vm.on ? "ok" : ""}`}>{vm.on ? "On" : "Off"}</span>{vm.unheard > 0 && <span className="tag gold" style={{ marginLeft: 6 }}>{vm.unheard} new</span>}</b>
      <p className="muted xs" style={{ margin: 0 }}>
        {n.forwarding ? "Your phone rings first. If you don't answer in time, the caller leaves a message." : "Callers to this number hear your greeting and leave a message. Switch on call forwarding to have your phone ring first."}
      </p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button className={`btn sm ${vm.on ? "ghost" : "primary"}`} disabled={busy} onClick={() => save({ on: !vm.on }, vm.on ? "Voicemail off" : "Voicemail on")}>{vm.on ? "Switch off" : "Switch on voicemail"}</button>
        {vm.on && <label className="row small" style={{ gap: 6, alignItems: "center" }}><input type="checkbox" checked={vm.email} disabled={busy} onChange={() => save({ email: !vm.email }, "Saved")} /> Email me about new messages</label>}
      </div>
      {vm.on && (
        <>
          <label className="small stack" style={{ gap: 4 }}>
            Your greeting (read out to callers)
            <textarea className="input" rows={2} maxLength={300} value={greeting} onChange={(e) => setGreeting(e.target.value)} placeholder="Sorry, I can't take your call right now. Please leave a message after the tone, then hang up." />
          </label>
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button className="btn sm" disabled={busy || greeting === vm.greeting} onClick={() => save({ greeting }, "Greeting saved")}>Save greeting</button>
            <label className="row small" style={{ gap: 6, alignItems: "center" }}>Ring my phone for
              <select className="input" style={{ width: 130 }} value={vm.ringSeconds} disabled={busy} onChange={(e) => save({ ringSeconds: Number(e.target.value) }, "Saved")}>
                {[10, 15, 20, 30, 40].map((s) => <option key={s} value={s}>{s} seconds</option>)}
              </select>
            </label>
          </div>
          <p className="muted xs" style={{ margin: 0 }}>If your mobile network&apos;s own voicemail or &quot;switched off&quot; message answers first, choose a shorter ring time.</p>
        </>
      )}
      {!!data?.voicemails.length && (
        <div className="stack" style={{ gap: 6 }}>
          {data.voicemails.map((m) => (
            <div key={m.id} className="stack" style={{ gap: 6, background: "var(--surface-2)", borderRadius: 10, padding: "8px 12px" }}>
              <div className="row between xs muted" style={{ gap: 8, flexWrap: "wrap" }}>
                <span>{!m.heard && <b>● New · </b>}From {m.from || "a hidden number"} · {m.seconds}s</span><span>{when(m.at)}</span>
              </div>
              <audio controls preload="none" src={`${base}/voicemails/${m.id}/audio`} style={{ width: "100%" }} onPlay={() => { if (!m.heard) void run("PATCH", `${base}/voicemails/${m.id}`, { heard: true }); }} />
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <a className="btn sm ghost" href={`${base}/voicemails/${m.id}/audio`} download={`voicemail-${m.at.slice(0, 10)}.mp3`}>Download</a>
                {m.from && /^\+?\d{3,20}$/.test(m.from) && !vm.blocked.includes(m.from) && <button className="btn sm ghost" disabled={busy} onClick={() => block(m.from!, true)}>Block caller</button>}
                <button className="btn sm ghost" disabled={busy} onClick={() => { if (window.confirm("Delete this message?")) void run("DELETE", `${base}/voicemails/${m.id}`, undefined, "Deleted"); }}>Delete</button>
              </div>
            </div>
          ))}
          <p className="muted xs" style={{ margin: 0 }}>Messages are deleted after 60 days. Download any you want to keep.</p>
        </div>
      )}
      {!!vm.blocked.length && (
        <div className="row xs" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span className="muted">Blocked:</span>
          {vm.blocked.map((c) => <button key={c} className="btn sm ghost" disabled={busy} onClick={() => block(c, false)} title="Unblock">{c} ✕</button>)}
        </div>
      )}
    </div>
  );
}

const COUNTRIES: [string, string][] = [["NG", "Nigeria"], ["GB", "United Kingdom"], ["US", "United States"], ["CA", "Canada"], ["GH", "Ghana"], ["KE", "Kenya"], ["ZA", "South Africa"], ["IE", "Ireland"], ["DE", "Germany"], ["FR", "France"], ["NL", "Netherlands"], ["AE", "United Arab Emirates"], ["SA", "Saudi Arabia"], ["QA", "Qatar"], ["CM", "Cameroon"], ["BJ", "Benin"], ["TG", "Togo"], ["SN", "Senegal"], ["CI", "Côte d'Ivoire"], ["AU", "Australia"], ["IT", "Italy"], ["ES", "Spain"]];

// Reads a chosen file as base64. Big phone photos are shrunk (to 2000px JPEG) so they upload quickly.
async function readFile(f: File): Promise<{ name: string; data: string }> {
  const toB64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => no(new Error("couldn't read the file")); r.readAsDataURL(b); });
  if (f.type.startsWith("image/") && f.size > 1_500_000) {
    try {
      const img = await createImageBitmap(f);
      const k = Math.min(1, 2000 / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.85));
      if (blob) return { name: f.name.replace(/\.[^.]*$/, "") + ".jpg", data: await toB64(blob) };
    } catch { /* send as it is */ }
  }
  if (f.size > 4 * 1024 * 1024) throw new Error(`${f.name} is too big — keep it under 4 MB`);
  return { name: f.name, data: await toB64(f) };
}

function Papers({ n, reload }: { n: Num; reload: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ holder: "person", firstName: "", lastName: "", businessName: "", website: "", contactPhone: "", use: "", street: "", street2: "", city: "", region: "", postcode: "", country: "NG" });
  const [idDoc, setIdDoc] = useState<File | null>(null);
  const [addressDoc, setAddressDoc] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const biz = f.holder === "business";
  const send = async () => {
    if (!idDoc || !addressDoc) return toast("Add both files");
    setBusy(true);
    try {
      await api("POST", `/api/account/numbers/${n.id}/docs`, { ...f, idDoc: await readFile(idDoc), addressDoc: await readFile(addressDoc) });
      toast("Sent — we'll email you when the carrier approves them");
      await reload();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const input = (k: keyof typeof f, label: string, props: Record<string, unknown> = {}) => (
    <label className="small stack" style={{ gap: 4, flex: "1 1 200px" }}>{label}<input className="input" value={f[k]} onChange={set(k)} {...props} /></label>
  );
  return (
    <div className="stack" style={{ gap: 10, borderTop: "1px dashed var(--border)", paddingTop: 10 }}>
      <b>📄 Your papers for the UK number</b>
      <p className="small soft" style={{ margin: 0 }}>UK rules say every number must belong to a named person or business whose ID and address have been checked. We send these to the UK carrier; once they approve (it can take a few working days), your number is set up and the paid month starts then.</p>
      {n.docs?.status === "declined" && <div className="banner warn"><b>The carrier couldn&apos;t accept the last papers.</b>{n.docs.feedback ? <> They said: <i>{n.docs.feedback}</i></> : ""} Please send them again.</div>}
      <div className="row" style={{ gap: 8 }}>
        {[["person", "In my own name"], ["business", "In my business's name"]].map(([k, l]) => (
          <button key={k} className={`btn sm ${f.holder === k ? "primary" : "ghost"}`} onClick={() => setF({ ...f, holder: k })}>{l}</button>
        ))}
      </div>
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        {input("firstName", "First name", { autoComplete: "given-name" })}
        {input("lastName", "Last name", { autoComplete: "family-name" })}
      </div>
      {biz && <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        {input("businessName", "Business name (as registered)")}
        {input("website", "Business website", { placeholder: "https://yourbusiness.com", inputMode: "url" })}
      </div>}
      {input("contactPhone", "Phone number we can reach you on", { type: "tel", placeholder: "e.g. 08031234567", autoComplete: "tel" })}
      <label className="small stack" style={{ gap: 4 }}>What will you use the number for?
        <textarea className="input" rows={2} maxLength={400} value={f.use} onChange={set("use")} placeholder="e.g. Customers in the UK call and text us about orders; we receive texts from UK services." />
      </label>
      <b className="small">Your address (it must match your proof of address)</b>
      {input("street", "House number and street", { autoComplete: "address-line1" })}
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        {input("street2", "Flat, estate or area (optional)", { autoComplete: "address-line2" })}
        {input("city", "City or town", { autoComplete: "address-level2" })}
      </div>
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        {input("region", "State or county", { autoComplete: "address-level1" })}
        {input("postcode", "Postcode (if any)", { autoComplete: "postal-code" })}
        <label className="small stack" style={{ gap: 4, flex: "1 1 200px" }}>Country
          <select className="input" value={f.country} onChange={set("country")}>{COUNTRIES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select>
        </label>
      </div>
      <label className="small stack" style={{ gap: 4 }}>{biz ? "CAC certificate or other official business registration" : "ID: international passport, national ID (NIN slip or card), driver's licence or voter's card"}
        <input type="file" accept="image/jpeg,image/png,application/pdf" onChange={(e) => setIdDoc(e.target.files?.[0] ?? null)} />
      </label>
      <label className="small stack" style={{ gap: 4 }}>Proof of address from the last 3 months: utility bill (electricity, water), bank statement or phone bill, showing {biz ? "the business name" : "your name"} and the address above
        <input type="file" accept="image/jpeg,image/png,application/pdf" onChange={(e) => setAddressDoc(e.target.files?.[0] ?? null)} />
      </label>
      <p className="muted xs" style={{ margin: 0 }}>Clear photo or PDF, up to 4 MB each. Your files are stored encrypted, sent only to the UK carrier for this check, and deleted from our side once it is done.</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn primary" disabled={busy} onClick={send}>{busy ? "Sending…" : "Send my papers"}</button>
      </div>
    </div>
  );
}

export default function Numbers() {
  const { data, error, reload } = useApi<{ numbers: Num[]; onSale: boolean; calls: { perMinute: number } | null; balance: number; voicemail: boolean }>("/api/account/numbers", 15000);
  const toast = useToast();
  const [open, setOpen] = useState<string | null>(null);
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const copy = async (s: string) => { try { await navigator.clipboard.writeText(s); toast("Copied"); } catch { toast("Select and copy it"); } };
  const renew = (n: Num, months = 1) => { cart.add({ kind: "number", renewOf: n.id, months, price: n.price * months, label: `Renew ${n.pretty || n.product} · ${months} month${months > 1 ? "s" : ""}` }); toast("Added to cart"); };
  const cancel = async (n: Num) => {
    if (!window.confirm(`Cancel this ${n.product} and put ${ngn(n.price)} back in your Royalman wallet?`)) return;
    try { const r = await api<{ refunded: number }>("POST", `/api/account/numbers/${n.id}/cancel`, {}); toast(`Cancelled — ${ngn(r.refunded)} is in your wallet`); await reload(); } catch (x: any) { toast(x.message); }
  };
  const toggleEmail = async (n: Num) => { try { await api("PATCH", `/api/account/numbers/${n.id}`, { emailSms: !n.emailSms }); await reload(); } catch (x: any) { toast(x.message); } };

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Phone numbers</h1>
        <p className="soft small">Your virtual numbers (US, Canada and UK) and the texts they receive.</p>
      </div>
      {!data.numbers.length && <div className="card">You have no numbers yet. {data.onSale ? <Link href="/numbers">Get a US, Canada or UK number</Link> : "Virtual numbers are launching soon."}</div>}
      {!data.numbers.length && data.voicemail && (
        <div className="card stack" style={{ gap: 8 }}>
          <b>🎙️ Voicemail</b>
          <span className="small soft">Callers leave a message that you play here. It comes with every US or Canada number, so get a number first. The switch then appears on this page, under your number.</span>
          {data.onSale && <Link className="btn primary" href="/numbers" style={{ alignSelf: "flex-start" }}>Get a number with voicemail</Link>}
        </div>
      )}
      {data.numbers.map((n) => {
        const [label, tone] = STATUS[n.status] ?? [n.status, ""];
        const left = daysUntil(n.paidUntil);
        return (
          <div key={n.id} className="card stack" style={{ gap: 10 }}>
            <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
              <div>
                <b style={{ fontSize: 22 }}>{n.pretty || (["needs_docs", "docs_review"].includes(n.status) ? "UK number (after approval)" : "Getting your number…")}</b> <span className={`tag ${tone}`}>{label}</span>
                <div className="muted small">{n.product} · {n.texts} text{n.texts === 1 ? "" : "s"} received</div>
              </div>
              {!["needs_docs", "docs_review"].includes(n.status) && <div style={{ textAlign: "right" }}><div className="small">Paid until <b>{date(n.paidUntil)}</b></div>{left !== null && left <= 5 && <div className="xs" style={{ color: "var(--bad)" }}>{left <= 0 ? "Payment overdue" : `${left} day${left === 1 ? "" : "s"} left`}</div>}</div>}
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              {n.number && <button className="btn sm ghost" onClick={() => copy(n.number!)}>Copy number</button>}
              {n.number && <button className="btn sm" onClick={() => setOpen(open === n.id ? null : n.id)}>{open === n.id ? "Hide texts" : "Show texts"}</button>}
              {n.number && <label className="row small" style={{ gap: 6, alignItems: "center" }}><input type="checkbox" checked={n.emailSms} onChange={() => toggleEmail(n)} /> Email me each text</label>}
            </div>
            {open === n.id && <Inbox id={n.id} />}
            {n.status === "needs_docs" && <Papers n={n} reload={reload} />}
            {n.status === "docs_review" && <div className="banner">📄 Your papers were sent{n.docs?.at ? ` on ${date(n.docs.at)}` : ""}. The UK carrier is checking them; this can take a few working days. We&apos;ll email you as soon as your number is ready, and your paid month starts then.</div>}
            {["needs_docs", "docs_review"].includes(n.status) && <button className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => cancel(n)}>Cancel and refund to my wallet</button>}
            {data.calls && n.status === "active" && <Forwarding n={n} perMinute={data.calls.perMinute} balance={data.balance} reload={reload} />}
            {(data.voicemail || n.voicemail.on) && n.status === "active" && <Voicemail n={n} reload={reload} />}
            {!["failed", "needs_docs", "docs_review"].includes(n.status) && (
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button className="btn sm primary" onClick={() => renew(n)}>Renew 1 month · {ngn(n.price)}</button>
                <button className="btn sm ghost" onClick={() => renew(n, 3)}>3 months · {ngn(n.price * 3)}</button>
              </div>
            )}
            {n.status === "suspended" && <div className="banner warn">Texts to this number are paused because it wasn&apos;t renewed. Renew within 14 days of pausing to keep it — after that the number is given up and usually can&apos;t be got back.</div>}
            {n.status === "failed" && <div className="banner warn">We couldn&apos;t set up this number. Our team has been alerted and will fix it or refund you — <Link href="/account/tickets">contact support</Link> if you need it sooner.</div>}
          </div>
        );
      })}
    </>
  );
}
