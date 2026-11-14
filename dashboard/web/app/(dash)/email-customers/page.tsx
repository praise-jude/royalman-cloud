"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Rules, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

// Email everyone who signed up (a service notice) or only those who accept news and offers. Each customer also sees it
// under the bell in their account. Emails go out in small batches within the daily allowance of the free email plan.
type Broadcast = { id: string; subject: string; audience: "everyone" | "news"; created_by: string; recipients: number; status: string; created_at: string; finished_at: string | null;
  emailed: number; waiting: number; failed: number; inbox_only: number; opened: number };
type Data = { audience: { everyone: number; news: number; unverified: number; subscribers: number; subscribersPending: number }; dailyLimit: number; sentToday: number; emailOn: boolean; testAddress: string | null; list: Broadcast[] };

export default function EmailCustomers() {
  const can = useCan();
  const { run } = useActions();
  const { data, error, reload } = useApi<Data>("/api/billing/broadcasts", { interval: 20000 });
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<"everyone" | "news">("news");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  if (!data) return <Loading error={error} />;
  const mayEdit = can("billing.manage");
  // News also goes to confirmed newsletter subscribers (sign-up form on the website); an address on both lists gets one copy.
  const count = audience === "news" ? data.audience.news + data.audience.subscribers : data.audience[audience];
  const ready = subject.trim().length >= 3 && body.trim().length >= 10;
  const days = Math.max(1, Math.ceil((count - data.audience.unverified) / data.dailyLimit));
  const field = { height: "auto", padding: "10px 12px", fontFamily: "inherit" } as const;

  const test = async () => { setBusy(true); await run(() => api("POST", "/api/billing/broadcasts/test", { subject, body }), `Test sent to ${data.testAddress}`); setBusy(false); };
  const send = async () => {
    setBusy(true);
    const r = await run(() => api("POST", "/api/billing/broadcasts", { subject, body, audience }), "Sending — it's in their accounts now; emails go out in batches");
    setBusy(false); setConfirm(false);
    if (r) { setSubject(""); setBody(""); reload(); }
  };

  return (
    <div className="screen" style={{ gap: 14 }}>
      {!data.emailOn && <div className="card small" style={{ color: C.warn, lineHeight: 1.5 }}>Email isn't set up on the server (RESEND_API_KEY), so messages will only appear under the bell in customers' accounts.</div>}

      <Card title="New message" note={`Today: ${data.sentToday} of ${data.dailyLimit} broadcast emails sent · the free email plan allows about 100 emails a day in total`}>
        {mayEdit ? (
          <div style={{ display: "grid", gap: 10, maxWidth: 720 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {([["news", `News & offers: ${data.audience.news} customers + ${data.audience.subscribers} newsletter subscribers`], ["everyone", `Everyone who signed up (${data.audience.everyone}) — service notices only`]] as const).map(([k, l]) => (
                <button key={k} className={`btn sm ${audience === k ? "primary" : ""}`} onClick={() => setAudience(k)}>{l}</button>
              ))}
            </div>
            <div className="note" style={{ marginTop: 0 }}>
              {audience === "news" ? "For offers, new services and promotions. Includes an unsubscribe link, as the law expects for marketing emails." : "Only for things every customer must know — price changes, maintenance, policy updates. Not for adverts."}
            </div>
            <input className="input" placeholder="Subject, e.g. New: we now set up business email for you" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} />
            <textarea className="input" rows={9} placeholder={"Hello,\n\nWrite your message here…\n\nThe Royalman Cloud team"} value={body} onChange={(e) => setBody(e.target.value)} maxLength={8000} style={field} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button className="btn sm" disabled={busy || !ready || !data.testAddress} onClick={test} title={data.testAddress ? undefined : "Set STAFF_EMAIL on the server"}>Send me a test{data.testAddress ? ` (${data.testAddress})` : ""}</button>
              {!confirm
                ? <button className="btn sm primary" disabled={busy || !ready || !count} onClick={() => setConfirm(true)}>Send to {count} customer{count === 1 ? "" : "s"}…</button>
                : <>
                    <span className="small" style={{ color: C.warn }}>Send “{subject.trim()}” to {count} {audience === "news" ? "people" : "customers"}? {count - data.audience.unverified > data.dailyLimit ? `Emails will take about ${days} days to all go out.` : ""}</span>
                    <button className="btn sm primary" disabled={busy} onClick={send}>Yes, send it</button>
                    <button className="btn sm" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
                  </>}
            </div>
          </div>
        ) : <div className="note">Your role can see sent messages but not send new ones.</div>}
      </Card>

      <Card flush title="Sent messages" note="Emailed / waiting for today's allowance / failed · opened = read in their account">
        {data.list.length === 0 && <div className="empty">Nothing sent yet.</div>}
        {data.list.map((b) => (
          <div key={b.id} className="trow" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
            <span style={{ minWidth: 0 }}>
              <b style={{ fontWeight: 600 }}>{b.subject}</b>
              <span className="note" style={{ display: "block" }}>{b.audience === "news" ? "News & offers" : "Everyone"} · {b.recipients} {b.audience === "news" ? "people" : "customers"} · by {b.created_by} · {ago(b.created_at)}</span>
            </span>
            <span className="small" style={{ textAlign: "right" }}>
              <span style={{ color: b.status === "done" ? C.ok : C.gold, fontWeight: 600 }}>{b.status === "done" ? "Finished" : "Sending"}</span>
              <span className="note" style={{ display: "block" }}>{b.emailed} emailed · {b.waiting} waiting{b.failed ? ` · ${b.failed} failed` : ""}{b.inbox_only ? ` · ${b.inbox_only} account only` : ""} · {b.opened} opened</span>
            </span>
          </div>
        ))}
      </Card>

      <Rules title="How emailing customers works" items={[
        "Every message appears at once under the 🔔 bell in each customer's account (My account → Messages).",
        "Customers with a confirmed email address also get it by email. Emails go out in small batches, at most " + data.dailyLimit + " a day, so receipts and order emails always have room on the free plan.",
        "News & offers carry an unsubscribe link; customers can also switch them off in Settings. People who unsubscribed are left out automatically.",
        "To message one customer, use Business → Customers → Message, or Message customer on a service job.",
        "Always send yourself a test first and read it on your phone.",
      ]} />
    </div>
  );
}
