"use client";
import { useState } from "react";
import { ago, useApi } from "@/lib/api";
import { C, Card } from "@/components/ui";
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

export function OutreachHistory({ emails, reload }: { emails: Sent[]; reload: () => void }) {
  const [open, setOpen] = useState<{ id: string; what: "follow" | "read" } | null>(null);
  // One line for each person and website, newest first (the list arrives newest first).
  const people = new Map<string, Sent[]>();
  for (const e of emails) {
    const k = `${e.to} ${e.domain}`;
    people.set(k, [...(people.get(k) ?? []), e]);
  }
  const toggle = (id: string, what: "follow" | "read") => setOpen(open?.id === id && open.what === what ? null : { id, what });
  return (
    <Card title={`Sent emails · ${people.size}`} note="Everyone you've emailed about their website. Press 'Follow up' if they haven't replied.">
      {!people.size && <div className="small" style={{ color: C.dim }}>No emails sent yet.</div>}
      <div style={{ display: "grid", gap: 10, maxHeight: 620, overflow: "auto" }}>
        {[...people.entries()].map(([k, list]) => {
          const last = list[0];
          return (
            <div key={k} style={{ display: "grid", gap: 6, borderTop: "1px solid rgba(255,255,255,.06)", paddingTop: 8 }}>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
                <span><b>{last.to}</b>{last.domain && <> · {last.domain}</>} <span className="small" style={{ color: C.dim }}>· sent {list.length === 1 ? "once" : `${list.length} times`} · last {ago(last.at)}</span></span>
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
                <EmailClient key={last.id} defaultTo={last.to} domain={last.domain} defaultSubject={/^Following up/i.test(last.subject) ? last.subject : `Following up: ${last.subject}`.slice(0, 150)} defaultBody={followUp(last)} onSent={reload} />
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
