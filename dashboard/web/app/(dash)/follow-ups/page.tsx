"use client";
// Follow-ups: people worth a personal message — unpaid orders and new accounts with no order — with a ready
// WhatsApp message. "Done" hides them for 7 days.
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { Card, Loading, Tag, useToast } from "@/components/ui";

type Item = { id: string; kind: "unpaid" | "no_order" | "cart"; name: string; email: string; phone: string | null; message: string; whatsapp: string | null; mail: string; order?: string; totalKobo?: number; items?: string; at: string };
const naira = (kobo: number) => "₦" + (kobo / 100).toLocaleString("en-NG");
const ago = (iso: string) => { const h = Math.round((Date.now() - new Date(iso).getTime()) / 3600000); return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`; };

function Row({ it, done }: { it: Item; done: (it: Item) => void }) {
  return (
    <div className="row" style={{ gap: 12, padding: "12px 16px", borderTop: "1px solid rgba(255,255,255,.06)", flexWrap: "wrap", alignItems: "flex-start" }}>
      <div style={{ flex: 1, minWidth: 240 }}>
        <div><b>{it.name}</b> <span className="note">{it.email}{it.phone ? ` · ${it.phone}` : " · no phone"}</span></div>
        {it.kind === "cart" && <div className="note" style={{ marginTop: 3 }}>In the cart: {it.items}{it.totalKobo ? <> · about <b>{naira(it.totalKobo)}</b></> : null}</div>}
        {it.kind === "unpaid" && <div className="note" style={{ marginTop: 3 }}>{it.order} · {it.items} · <b>{naira(it.totalKobo ?? 0)}</b></div>}
        <div className="note" style={{ marginTop: 3 }}>{ago(it.at)}</div>
      </div>
      <div className="row" style={{ gap: 6 }}>
        {it.whatsapp ? <a className="btn sm primary" href={it.whatsapp} target="_blank" rel="noreferrer">WhatsApp</a> : <Tag kind="dim">no WhatsApp</Tag>}
        <a className="btn sm" href={it.mail}>Email</a>
        <button className="btn sm" onClick={() => done(it)}>Done ✓</button>
      </div>
    </div>
  );
}

type Lead = { id: string; domain: string; score: number; name: string; email: string; phone: string | null; at: string; first: string | null; second: string | null; stopped: string | null; report: string; whatsapp: string | null };
type Leads = { enabled: boolean; preview: { subject: string; text: string }[]; leads: Lead[] };

// Website Report leads: people who left their details on a free report, and the two automatic follow-up emails.
function ReportLeads() {
  const toast = useToast();
  const { data, reload } = useApi<Leads>("/api/followups/report-leads", { interval: 60000 });
  const [show, setShow] = useState(false);
  if (!data) return null;
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast(ok); reload(); } catch (e: any) { toast(e.message, true); } };
  const status = (l: Lead) => l.stopped ? "Emails stopped" : l.second ? "Both emails sent" : l.first ? "First email sent" : data.enabled ? "First email after a day" : "No emails (switched off)";
  return (
    <Card flush title={`Website Report leads (${data.leads.length})`} note="Left their name and email on a free Website Report · last 60 days">
      <div style={{ padding: "12px 16px" }} className="stack">
        <label className="row" style={{ gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={data.enabled} onChange={(e) => act(() => api("PUT", "/api/followups/report-leads/settings", { enabled: e.target.checked }), e.target.checked ? "Follow-up emails switched on" : "Follow-up emails switched off")} />
          <b>Send two follow-up emails automatically</b>
        </label>
        <div className="note">One a day after the report (score and what to fix first), one a week after it. Not sent if they ordered a fix for that website, and every email has a stop link. <button className="btn sm" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"} the emails</button></div>
        {show && data.preview.map((m, i) => (
          <div key={i} className="card" style={{ whiteSpace: "pre-wrap", fontSize: 13 }}><b>{i === 0 ? "After 1 day" : "After 7 days"}: {m.subject}</b>{"\n\n"}{m.text}</div>
        ))}
      </div>
      {!data.leads.length ? <div className="empty">No leads yet.</div> : data.leads.map((l) => (
        <div key={l.id} className="row" style={{ gap: 12, padding: "12px 16px", borderTop: "1px solid rgba(255,255,255,.06)", flexWrap: "wrap", alignItems: "flex-start" }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <div><b>{l.name}</b> <span className="note">{l.email}{l.phone ? ` · ${l.phone}` : ""}</span></div>
            <div className="note" style={{ marginTop: 3 }}>{l.domain} · <b>{l.score}/100</b> · {ago(l.at)} · {status(l)}</div>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <a className="btn sm" href={l.report} target="_blank" rel="noreferrer">Full report</a>
            {l.whatsapp && <a className="btn sm primary" href={l.whatsapp} target="_blank" rel="noreferrer">WhatsApp</a>}
            {!l.stopped && !l.second && <button className="btn sm" onClick={() => act(() => api("POST", `/api/followups/report-leads/${l.id}/stop`, {}), "No more emails to this lead")}>Stop emails</button>}
          </div>
        </div>
      ))}
    </Card>
  );
}

export default function FollowUps() {
  const toast = useToast();
  const { data, error, reload } = useApi<{ promo: { code: string; percent: number } | null; unpaid: Item[]; cart?: Item[]; noOrder: Item[] }>("/api/followups", { interval: 60000 });
  if (!data) return <Loading error={error} />;
  const done = async (it: Item) => {
    try { await api("POST", `/api/followups/${it.id}/done`, { kind: it.kind }); toast("Marked as contacted — hidden for 7 days"); reload(); }
    catch (e: any) { toast(e.message, true); }
  };
  return (
    <div className="screen">
      <div className="note">Tap <b>WhatsApp</b> to open a chat with the message already written — read it, change anything, and send. Then tap <b>Done</b>. {data.promo ? <>New-customer messages offer your code <b>{data.promo.code}</b> ({data.promo.percent}% off).</> : <>Tip: create a first-order code in Discount codes and it&apos;s added to the welcome message.</>}</div>
      <Card flush title={`Started an order but didn't pay (${data.unpaid.length})`} note="Last 14 days · most likely to buy — message these first">
        {!data.unpaid.length ? <div className="empty">Nobody waiting. 🎉</div> : data.unpaid.map((it) => <Row key={it.id + it.kind} it={it} done={done} />)}
      </Card>
      <Card flush title={`Left items in the cart (${data.cart?.length ?? 0})`} note="Signed in, added to the cart, never checked out · last 14 days · they also get one automatic email an hour later">
        {!data.cart?.length ? <div className="empty">No carts left behind.</div> : data.cart.map((it) => <Row key={it.id + it.kind} it={it} done={done} />)}
      </Card>
      <ReportLeads />
      <Card flush title={`Signed up but never ordered (${data.noOrder.length})`} note="Last 30 days">
        {!data.noOrder.length ? <div className="empty">Nobody to follow up.</div> : data.noOrder.map((it) => <Row key={it.id + it.kind} it={it} done={done} />)}
      </Card>
    </div>
  );
}
