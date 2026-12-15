"use client";
import { useState } from "react";
import { ago, api, useApi } from "@/lib/api";
import { C, Card, useActions } from "@/components/ui";
import { EmailClient } from "@/components/email-client";

// The emails sent to clients (from the SEO engine and the Website Doctor alike), with a ready-written follow-up.
export type Sent = { id: string; to: string; domain: string; subject: string; body: string; at: string };
const bare = (d: string) => d.toLowerCase().replace(/^www\./, "");

export function useOutreach() {
  const { data, reload } = useApi<Sent[]>("/api/outreach/history", { interval: 30000 });
  return { emails: data ?? [], reload };
}

// "✓ emailed 2d ago" beside a website that has been written to.
export function EmailedTag({ emails, domain }: { emails: Sent[]; domain: string }) {
  const last = emails.find((e) => e.domain === bare(domain));
  return last ? <span className="xs" style={{ color: C.ok, fontWeight: 700 }}>✓ emailed {ago(last.at)}</span> : null;
}

const followUp = (e: Sent) => [
  "Hello,", "",
  `I'm following up on my email of ${new Date(e.at).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}${e.domain ? ` about your website ${e.domain}` : ""}.`, "",
  "Would you like us to fix it for you? Just reply to this email and we'll get started.", "",
  "Royalman Cloud", "info@royalmancloud.com",
].join("\n");

type FollowUps = { due: number; waiting: number; finished: number; stopped: number; perPress: number; minDays: number; maxEmails: number; run: { running: boolean; queued: number; sent: number; failed: number; error: string | null } | null };

// One press sends the follow-up to everyone who is due. The server decides who (see lib/outreach-followup.js).
function FollowUpAll({ reload, picked, clearPicked }: { reload: () => void; picked: { email: string; domain: string }[]; clearPicked: () => void }) {
  const { data, reload: refresh } = useApi<FollowUps>("/api/outreach/followups", { interval: 8000 });
  const { run, setModal, modalEl } = useActions();
  if (!data) return null;
  const running = !!data.run?.running;
  const go = () => setModal({
    title: `Follow up ${picked.length ? picked.length : Math.min(data.due, data.perPress)} people?`, cta: "Send the follow-ups",
    body: <>The ready-written follow-up goes to <b>{Math.min(data.due, data.perPress)}</b> {data.due === 1 ? "person" : "people"} who haven&apos;t replied. One email every 2 seconds, in the background, so you can leave this page.{data.due > data.perPress && <> The other {data.due - data.perPress} are sent next time you press.</>}</>,
    run: async () => { await run(() => api("POST", "/api/outreach/follow-up-all", picked.length ? { people: picked } : {}), "Sending the follow-ups"); clearPicked(); refresh(); reload(); },
  });
  return (
    <div style={{ display: "grid", gap: 6, marginBottom: 14, padding: 12, border: `1px solid ${C.goldDim}`, borderRadius: 10 }}>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
        <b>{running ? `Sending… ${data.run!.sent} of ${data.run!.queued} done` : `${data.due} due for a follow-up`}</b>
        <button className="btn primary" disabled={running || (!picked.length && data.due === 0)} onClick={go}>{running ? "Sending…" : picked.length ? `Follow up selected · ${picked.length}` : `Follow up all · ${data.due}`}</button>
      </div>
      <div className="small" style={{ color: C.dim }}>
        {data.waiting} emailed in the last {data.minDays} days (not yet) · {data.finished} already had {data.maxEmails} emails · {data.stopped} replied, said no or are customers.
        {!running && data.run && <> Last press: {data.run.sent} sent{data.run.failed ? `, ${data.run.failed} failed${data.run.error ? ` (${data.run.error})` : ""}` : ""}.</>}
      </div>
      {modalEl}
    </div>
  );
}

export function OutreachHistory({ emails, reload }: { emails: Sent[]; reload: () => void }) {
  const [open, setOpen] = useState<{ id: string; what: "follow" | "read" } | null>(null);
  // One line for each person and website, newest first (the list arrives newest first).
  const people = new Map<string, Sent[]>();
  for (const e of emails) {
    const k = `${e.to} ${e.domain}`;
    people.set(k, [...(people.get(k) ?? []), e]);
  }
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const tick = (k: string) => setTicked((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const pickedList = [...people.entries()].filter(([k]) => ticked.has(k)).map(([, l]) => ({ email: l[0].to, domain: l[0].domain ?? "" }));
  const toggle = (id: string, what: "follow" | "read") => setOpen(open?.id === id && open.what === what ? null : { id, what });
  return (
    <Card title={`Sent emails · ${people.size}`} note="Everyone you've emailed about their website. Press 'Follow up' if they haven't replied.">
      {!!people.size && <FollowUpAll reload={reload} picked={pickedList} clearPicked={() => setTicked(new Set())} />}
      {!!people.size && <label className="small" style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}><input type="checkbox" checked={ticked.size === people.size} onChange={(e) => setTicked(e.target.checked ? new Set(people.keys()) : new Set())} /> Select all ({people.size}) · or tick the people you want, then press the gold button</label>}
      {!people.size && <div className="small" style={{ color: C.dim }}>No emails sent yet.</div>}
      <div style={{ display: "grid", gap: 10, maxHeight: 620, overflow: "auto" }}>
        {[...people.entries()].map(([k, list]) => {
          const last = list[0];
          return (
            <div key={k} style={{ display: "grid", gap: 6, borderTop: "1px solid rgba(255,255,255,.06)", paddingTop: 8 }}>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><input type="checkbox" checked={ticked.has(k)} onChange={() => tick(k)} aria-label={`Select ${last.to}`} /><b>{last.to}</b>{last.domain && <> · {last.domain}</>} <span className="small" style={{ color: C.dim }}>· sent {list.length === 1 ? "once" : `${list.length} times`} · last {ago(last.at)}</span></span>
                <span style={{ display: "flex", gap: 6 }}>
                  <button className="btn sm" onClick={() => toggle(k, "read")}>See emails</button>
                  <button className="btn sm primary" onClick={() => toggle(k, "follow")}>Follow up</button>
                </span>
              </div>
              {open?.id === k && open.what === "read" && list.map((e) => (
                <div key={e.id} className="small" style={{ borderLeft: `2px solid ${C.goldDim}`, paddingLeft: 10 }}>
                  <b>{e.subject}</b> <span style={{ color: C.dim }}>· {new Date(e.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
                  {e.body && <div style={{ whiteSpace: "pre-wrap", color: "rgba(236,237,239,.75)" }}>{e.body}</div>}
                </div>
              ))}
              {open?.id === k && open.what === "follow" && (
                <EmailClient key={last.id} defaultTo={last.to} domain={last.domain} defaultSubject={/^Following up/i.test(last.subject) ? last.subject : `Following up: ${last.subject}`.slice(0, 150)} defaultBody={followUp(last)} onSent={() => { reload(); setTimeout(() => setOpen(null), 1200); }} />
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
