"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Tag, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";
import { EmailedTag, OutreachHistory, useOutreach } from "@/components/outreach";
import { FixWriter } from "@/components/fix-writer";

type Via = "whatsapp" | "email" | "text";
const WAYS: [Via, string][] = [["whatsapp", "WhatsApp"], ["email", "Email"], ["text", "Text"]];
type Lead = { id: string; name: string; kind: string | null; address: string | null; phone: string | null; whatsapp: string | null; email: string | null; website: string | null; domain: string | null;
  rating: number | null; reviews: number; mapsUrl: string | null; search: string; status: "none" | "waiting" | "done" | "failed"; score: number | null;
  counts: { critical: number; important: number; minor: number } | null; areas: Record<string, number> | null; down: boolean; report: string | null; contactedAt: string | null; foundAt: string; stage: "new" | "contacted" | "replied" | "paid" | "no"; due: boolean; lastContactAt: string | null; followUps: number; sample: string | null; sent: Record<Via, string | null> };
type Data = { ready: boolean; used: number; limit: number; seoPrice: number | null; websitePrice: number | null; servicesLink: string; leads: Lead[] };

const naira = (k: number) => `₦${(k / 100).toLocaleString("en-NG")}`;
const PLAIN: Record<string, string> = { Google: "showing up on Google", Speed: "how fast it opens", Security: "security", Mobile: "how it works on phones", Website: "pages that don't work properly" };
const problems = (l: Lead) => (l.counts ? l.counts.critical + l.counts.important + l.counts.minor : 0);

function followUp(l: Lead) {
  return [`Hello ${l.name}, it's Royalman Cloud again.`,
    !l.domain ? "I sent you a message about a website for your business." : `I sent you a message about your website ${l.domain}.`,
    !l.domain && l.sample ? `The sample I made for you is still here: ${l.sample}` : l.report ? `Your score is here: ${l.report}` : "",
    "Would you like us to do it for you? A simple yes or no is fine."].filter(Boolean).join("\n\n");
}

// Businesses that sell things off a shelf can also have a shop customers order and pay in (Royal Inventra).
const SELLS = /shop|store|market|boutique|pharmac|fashion|cloth|shoe|phone|electronic|furniture|cosmetic|beauty|supply|restaurant|bakery|food|provision|jewel|perfume|gadget|hardware/i;
const shopLine = (l: Lead) => (SELLS.test(`${l.kind ?? ""} ${l.name}`) ? "If you sell products, we can also set up an online shop where customers order and pay, and your stock updates by itself." : "");

// Only what we actually found about this business.
function message(l: Lead, d: Data) {
  const hello = `Hello ${l.name}, I'm from Royalman Cloud.`;
  if (!l.domain) return [hello,
    "I found your business on Google Maps and didn't see a website for it. A website helps new customers find you, see what you offer and message you.",
    l.sample ? `I made a sample to show you what yours could look like: ${l.sample}` : "",
    `We can build you a one-page website with your services, photos, location and a WhatsApp button${d.websitePrice ? ` for ${naira(d.websitePrice)}, paid once` : ""}.`,
    shopLine(l), l.sample ? "" : `Details: ${d.servicesLink}`, "Should I go ahead?"].filter(Boolean).join("\n\n");
  if (l.down) return [hello, `I tried to open your website ${l.domain} and it didn't load. Customers who try may think you've closed.`, "We can get it working again for you. Should I take a look?"].join("\n\n");
  const n = problems(l);
  const weak = Object.entries(l.areas ?? {}).filter(([, v]) => v < 100).sort((a, b) => a[1] - b[1]).slice(0, 3).map(([a]) => PLAIN[a] ?? a);
  return [hello,
    `I checked your website ${l.domain} and it scored ${l.score} out of 100.`,
    `I found ${n} problem${n === 1 ? "" : "s"}${l.counts?.critical ? `, ${l.counts.critical} of them serious` : ""}${weak.length ? `, affecting ${weak.join(", ")}` : ""}. Problems like ${n === 1 ? "this" : "these"} can cost you customers.`,
    `See your score here: ${l.report}`,
    `I can fix ${n === 1 ? "it" : "them all"} for you${d.seoPrice ? ` for ${naira(d.seoPrice)}, paid once` : ""}, and show you your score before and after.`,
    "Should I go ahead?"].join("\n\n");
}

// Nigerian numbers as 234…; only mobiles can get a text.
const intl = (p: string) => p.replace(/\D/g, "").replace(/^0/, "234");
const isMobile = (p: string) => /^234[789]\d{9}$/.test(intl(p));
// A text costs money per page, so it is much shorter than the WhatsApp message.
const textMessage = (l: Lead) => [`Hello ${l.name}, I'm from Royalman Cloud.`,
  l.stage === "contacted" ? "I'm following up on my message about your website." : "",
  !l.domain ? (l.sample ? `I made a sample website for you: ${l.sample}` : "I can make a website for your business.") : l.report ? `I checked your website: ${l.report}` : "I can help with your website.",
  "Reply with your WhatsApp number if you'd like to know more."].filter(Boolean).join(" ");

// Follow-ups due and replies first; then the best chances: website down, no website, the weakest websites.
const rank = (l: Lead) => (l.due ? -2000 : l.stage === "replied" ? -1000 : l.stage === "contacted" ? 1000 : l.stage === "paid" ? 2000 : l.stage === "no" ? 3000 : 0)
  + (l.down ? -2 : !l.domain ? -1 : l.status === "done" ? l.score ?? 100 : 500);

const FILTERS: [string, string, (l: Lead) => boolean][] = [
  ["all", "All", () => true],
  ["nosite", "No website", (l) => !l.domain],
  ["weak", "Weak website", (l) => !!l.domain && (l.down || (l.score != null && l.score < 80))],
  ["todo", "Not contacted yet", (l) => l.stage === "new"],
  ["due", "Follow up today", (l) => l.due],
  ["waiting", "Waiting for reply", (l) => l.stage === "contacted"],
  ["replied", "Replied", (l) => l.stage === "replied"],
  ["paid", "Paid", (l) => l.stage === "paid"],
];

export default function FindClients() {
  const { data, error, reload } = useApi<Data>("/api/leads", { interval: 8000 });
  const can = useCan();
  const { modalEl, toast, run } = useActions();
  const outreach = useOutreach();
  const [what, setWhat] = useState("");
  const [town, setTown] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("all");
  const [fixing, setFixing] = useState<string | null>(null);
  const [pitch, setPitch] = useState<{ id: string; text: string; phone: string; email: string; sms: boolean } | null>(null);
  if (!can("billing.manage")) return <Card title="Find clients">Only the owner&apos;s account can use this.</Card>;
  if (!data) return <Loading error={error} />;

  const search = async () => {
    if (what.trim().length < 3 || busy) return;
    setBusy(true);
    try {
      const r = await api<{ found: number }>("POST", "/api/leads/search", { query: town.trim() ? `${what.trim()} in ${town.trim()}` : what.trim() });
      setFilter("all");
      toast(r.found ? `Found ${r.found}. Their websites are being checked now.` : "Google found nothing. Try other words.");
    } catch (e: any) { toast(e.message, true); }
    setBusy(false); reload();
  };
  const mark = async (l: Lead, on: boolean, via?: Via) => { await run(() => api("POST", `/api/leads/${encodeURIComponent(l.id)}/contacted`, { on, via }), on ? "Marked as contacted" : "Marked as not contacted"); reload(); };
  const tick = async (l: Lead, via: Via, on: boolean) => { await run(() => api("POST", `/api/leads/${encodeURIComponent(l.id)}/sent`, { via, on }), on ? "Ticked" : "Tick removed"); reload(); };
  const setStage = async (l: Lead, stage: string, done: string) => { await run(() => api("POST", `/api/leads/${encodeURIComponent(l.id)}/stage`, { stage }), done); reload(); };
  const openMessage = async (l: Lead, sms = false) => {
    let lead = l;
    // A business with no website gets a sample to look at.
    if (!l.domain && !l.sample) {
      try { lead = { ...l, sample: (await api<{ link: string }>("POST", `/api/leads/${encodeURIComponent(l.id)}/sample`, {})).link }; reload(); } catch (e: any) { toast(e.message, true); }
    }
    setPitch({ id: l.id, text: sms ? textMessage(lead) : l.stage === "contacted" ? followUp(lead) : message(lead, data), phone: l.phone ?? "", email: l.email ?? "", sms });
  };
  const due = data.leads.filter((l) => l.due).length;
  const waiting = data.leads.filter((l) => l.status === "waiting").length;
  const shown = data.leads.filter(FILTERS.find((f) => f[0] === filter)![2]).sort((a, b) => rank(a) - rank(b));

  return (
    <div className="screen">
      {modalEl}
      <Card title="Search for businesses" note={`${data.limit - data.used} of ${data.limit} searches left today. Each search brings up to 20 businesses.`}>
        {!data.ready ? <span className="small">The Google key isn&apos;t set on the server.</span> : (
          <form style={{ display: "flex", gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); search(); }}>
            <input className="input" placeholder="What kind? e.g. hotels, schools, clinics" value={what} onChange={(e) => setWhat(e.target.value)} style={{ flex: "2 1 220px" }} aria-label="Kind of business" />
            <input className="input" placeholder="Which town? e.g. Wuse, Abuja" value={town} onChange={(e) => setTown(e.target.value)} style={{ flex: "1 1 180px" }} aria-label="Town" />
            <button className="btn primary" disabled={busy || what.trim().length < 3 || data.used >= data.limit}>{busy ? "Searching…" : "Find clients"}</button>
          </form>
        )}
      </Card>

      {due > 0 && (
        <Card title={`Follow up today · ${due}`} note="You messaged them 3 or more days ago and they haven't replied. The message is ready.">
          <button className="btn primary sm" onClick={() => setFilter("due")}>Show them</button>
        </Card>
      )}

      <Card title={`Businesses (${shown.length})`} note={waiting ? `Checking ${waiting} website${waiting === 1 ? "" : "s"}… this page updates by itself.` : "Best chances are at the top. Ones you haven't contacted are removed after 30 days."}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
          {FILTERS.map(([key, label, test]) => <button key={key} className={`btn sm${filter === key ? " primary" : ""}`} onClick={() => setFilter(key)}>{label} · {data.leads.filter(test).length}</button>)}
        </div>
        {shown.length === 0 ? <span className="small">{data.leads.length ? "None in this group." : "Nothing yet. Search for a kind of business in your town."}</span> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {shown.map((l) => {
              const open = pitch?.id === l.id;
              const canMessage = l.stage === "contacted" || !l.domain || l.down || (l.status === "done" && problems(l) > 0);
              return (
                <div key={l.id} style={{ display: "flex", flexDirection: "column", gap: 6, paddingBottom: 12, borderBottom: "1px solid rgba(255,255,255,.06)", opacity: l.stage === "no" || (l.stage === "contacted" && !l.due) ? 0.65 : 1 }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <b>{l.name}</b>
                    {!l.domain ? <Tag kind="bad">no website</Tag> : l.down ? <Tag kind="bad">website not opening</Tag> : l.status === "waiting" ? <Tag>checking…</Tag> : l.status === "failed" ? <Tag>couldn&apos;t check</Tag>
                      : <Tag kind={l.score! >= 80 ? "ok" : l.score! >= 50 ? "warn" : "bad"}>website {l.score}/100</Tag>}
                    {l.stage === "paid" ? <Tag kind="ok">paid 🎉</Tag> : l.stage === "replied" ? <Tag kind="ok">replied</Tag> : l.stage === "no" ? <Tag>not interested</Tag>
                      : l.due ? <Tag kind="warn">follow up today</Tag> : l.lastContactAt ? <Tag kind="ok">messaged {ago(l.lastContactAt)}</Tag> : null}
                    {l.domain && <EmailedTag emails={outreach.emails} domain={l.domain} />}
                  </div>
                  <span className="small" style={{ color: C.dim }}>
                    {[l.phone ?? "no phone", l.email, l.rating ? `★ ${l.rating} (${l.reviews})` : null, l.address].filter(Boolean).join(" · ")}
                  </span>
                  <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
                    <span className="small" style={{ color: C.dim }}>Sent:</span>
                    {WAYS.map(([via, label]) => (
                      <label key={via} className="small" style={{ display: "flex", gap: 5, alignItems: "center", cursor: "pointer" }} title={l.sent[via] ? `Sent ${ago(l.sent[via]!)}` : "Not sent yet"}>
                        <input type="checkbox" checked={!!l.sent[via]} onChange={(e) => tick(l, via, e.target.checked)} />
                        {label}
                      </label>
                    ))}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    {canMessage && <button className="btn sm primary" onClick={() => (open && !pitch!.sms ? setPitch(null) : openMessage(l))}>{open && !pitch!.sms ? "Close" : l.stage === "contacted" ? "Follow up" : "Message"}</button>}
                    {l.phone && <a className="btn sm" href={`tel:+${intl(l.phone)}`}>📞 Call</a>}
                    {l.phone && isMobile(l.phone) && <button className="btn sm" onClick={() => (open && pitch!.sms ? setPitch(null) : openMessage(l, true))}>{open && pitch!.sms ? "Close text" : "💬 Text message"}</button>}
                    {l.domain && !l.down && can("ai.manage") && <button className="btn sm" onClick={() => setFixing(fixing === l.id ? null : l.id)}>{fixing === l.id ? "Close fixes" : "AI fixes"}</button>}
                    {!l.domain && l.sample && <a className="btn sm" href={l.sample} target="_blank" rel="noreferrer">See sample ↗</a>}
                    {l.website && <a className="btn sm" href={l.website} target="_blank" rel="noreferrer">{l.domain ? "Website" : "Their page"} ↗</a>}
                    {l.mapsUrl && <a className="btn sm" href={l.mapsUrl} target="_blank" rel="noreferrer">Google Maps ↗</a>}
                    {l.stage === "new" ? <button className="btn sm" onClick={() => mark(l, true)}>Mark contacted</button> : <>
                      {l.stage === "contacted" && <button className="btn sm" onClick={() => setStage(l, "replied", "Marked as replied")}>They replied</button>}
                      {l.stage !== "paid" && <button className="btn sm" onClick={() => setStage(l, "paid", "Well done! Marked as paid")}>They paid</button>}
                      {(l.stage === "contacted" || l.stage === "replied") && <button className="btn sm" onClick={() => setStage(l, "no", "Marked as not interested")}>Not interested</button>}
                      <button className="btn sm" onClick={() => mark(l, false)}>Undo</button>
                    </>}
                    <button className="btn sm" onClick={async () => { await run(() => api("POST", `/api/leads/${encodeURIComponent(l.id)}/hide`, {}), "Removed"); reload(); }}>Remove</button>
                  </div>
                  {fixing === l.id && l.domain && <FixWriter website={l.domain} />}
                  {open && pitch!.sms && (
                    <div style={{ display: "grid", gap: 6 }}>
                      <textarea className="input" rows={5} value={pitch!.text} onChange={(e) => setPitch({ ...pitch!, text: e.target.value })} aria-label="Text message to the business" style={{ width: "100%", height: "auto" }} />
                      <span className="small" style={{ color: C.dim }}>Opens the messages app on your phone, from your own line. {pitch!.text.length} letters.</span>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <a className="btn sm primary" href={`sms:+${intl(pitch!.phone)}?body=${encodeURIComponent(pitch!.text)}`} onClick={() => mark(l, true, "text")}>Open in Messages</a>
                        <button className="btn sm" onClick={() => navigator.clipboard.writeText(pitch!.text).then(() => toast("Copied"))}>Copy</button>
                      </div>
                    </div>
                  )}
                  {open && !pitch!.sms && (() => {
                    const digits = intl(pitch!.phone);
                    return (
                      <div style={{ display: "grid", gap: 6 }}>
                        <textarea className="input" rows={11} value={pitch!.text} onChange={(e) => setPitch({ ...pitch!, text: e.target.value })} aria-label="Message to the business" style={{ width: "100%", height: "auto" }} />
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <input className="input" inputMode="tel" placeholder="WhatsApp number" value={pitch!.phone} onChange={(e) => setPitch({ ...pitch!, phone: e.target.value })} style={{ flex: "1 1 180px" }} />
                          <a className="btn sm primary" target="_blank" rel="noreferrer" href={`https://wa.me/${digits}?text=${encodeURIComponent(pitch!.text)}`} onClick={() => mark(l, true, "whatsapp")}>Send on WhatsApp</a>
                          <button className="btn sm" onClick={() => navigator.clipboard.writeText(pitch!.text).then(() => toast("Copied"))}>Copy</button>
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <input className="input" type="email" placeholder="Email address" value={pitch!.email} onChange={(e) => setPitch({ ...pitch!, email: e.target.value })} style={{ flex: "1 1 180px" }} />
                          <button className="btn sm primary" disabled={!pitch!.email.includes("@")} onClick={async () => {
                            if (await run(() => api("POST", "/api/outreach/email", { to: pitch!.email.trim(), subject: l.domain ? `Your website ${l.domain}` : `A website for ${l.name}`.slice(0, 150), body: pitch!.text, domain: l.domain ?? "" }), `Emailed to ${pitch!.email.trim()}`)) { outreach.reload(); mark(l, true, "email"); }
                          }}>Send email</button>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <OutreachHistory {...outreach} />
    </div>
  );
}
