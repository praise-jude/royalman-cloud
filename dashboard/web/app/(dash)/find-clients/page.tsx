"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Tag, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";
import { EmailedTag, OutreachHistory, useOutreach } from "@/components/outreach";

type Lead = { id: string; name: string; kind: string | null; address: string | null; phone: string | null; whatsapp: string | null; email: string | null; website: string | null; domain: string | null;
  rating: number | null; reviews: number; mapsUrl: string | null; search: string; status: "none" | "waiting" | "done" | "failed"; score: number | null;
  counts: { critical: number; important: number; minor: number } | null; areas: Record<string, number> | null; down: boolean; report: string | null; contactedAt: string | null; foundAt: string };
type Data = { ready: boolean; used: number; limit: number; seoPrice: number | null; websitePrice: number | null; servicesLink: string; leads: Lead[] };

const naira = (k: number) => `₦${(k / 100).toLocaleString("en-NG")}`;
const PLAIN: Record<string, string> = { Google: "showing up on Google", Speed: "how fast it opens", Security: "security", Mobile: "how it works on phones", Website: "pages that don't work properly" };
const problems = (l: Lead) => (l.counts ? l.counts.critical + l.counts.important + l.counts.minor : 0);

// Only what we actually found about this business.
function message(l: Lead, d: Data) {
  const hello = `Hello ${l.name}, I'm from Royalman Cloud.`;
  if (!l.domain) return [hello,
    "I found your business on Google Maps and didn't see a website for it. A website helps new customers find you, see what you offer and message you.",
    `We can build you a one-page website with your services, photos, location and a WhatsApp button${d.websitePrice ? ` for ${naira(d.websitePrice)}, paid once` : ""}.`,
    `Details: ${d.servicesLink}`, "Should I go ahead?"].join("\n\n");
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

// Best chances first: website down, then no website, then the weakest websites. Contacted ones go to the bottom.
const rank = (l: Lead) => (l.contactedAt ? 1000 : 0) + (l.down ? -2 : !l.domain ? -1 : l.status === "done" ? l.score ?? 100 : 500);

const FILTERS: [string, string, (l: Lead) => boolean][] = [
  ["all", "All", () => true],
  ["nosite", "No website", (l) => !l.domain],
  ["weak", "Weak website", (l) => !!l.domain && (l.down || (l.score != null && l.score < 80))],
  ["todo", "Not contacted yet", (l) => !l.contactedAt],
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
  const [pitch, setPitch] = useState<{ id: string; text: string; phone: string; email: string } | null>(null);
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
  const mark = async (l: Lead, on: boolean) => { await run(() => api("POST", `/api/leads/${encodeURIComponent(l.id)}/contacted`, { on }), on ? "Marked as contacted" : "Marked as not contacted"); reload(); };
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

      <Card title={`Businesses (${shown.length})`} note={waiting ? `Checking ${waiting} website${waiting === 1 ? "" : "s"}… this page updates by itself.` : "Best chances are at the top. Ones you haven't contacted are removed after 30 days."}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
          {FILTERS.map(([key, label, test]) => <button key={key} className={`btn sm${filter === key ? " primary" : ""}`} onClick={() => setFilter(key)}>{label} · {data.leads.filter(test).length}</button>)}
        </div>
        {shown.length === 0 ? <span className="small">{data.leads.length ? "None in this group." : "Nothing yet. Search for a kind of business in your town."}</span> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {shown.map((l) => {
              const open = pitch?.id === l.id;
              const canMessage = !l.domain || l.down || (l.status === "done" && problems(l) > 0);
              return (
                <div key={l.id} style={{ display: "flex", flexDirection: "column", gap: 6, paddingBottom: 12, borderBottom: "1px solid rgba(255,255,255,.06)", opacity: l.contactedAt ? 0.65 : 1 }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <b>{l.name}</b>
                    {!l.domain ? <Tag kind="bad">no website</Tag> : l.down ? <Tag kind="bad">website not opening</Tag> : l.status === "waiting" ? <Tag>checking…</Tag> : l.status === "failed" ? <Tag>couldn&apos;t check</Tag>
                      : <Tag kind={l.score! >= 80 ? "ok" : l.score! >= 50 ? "warn" : "bad"}>website {l.score}/100</Tag>}
                    {l.contactedAt && <Tag kind="ok">contacted {ago(l.contactedAt)}</Tag>}
                    {l.domain && <EmailedTag emails={outreach.emails} domain={l.domain} />}
                  </div>
                  <span className="small" style={{ color: C.dim }}>
                    {[l.phone ?? "no phone", l.email, l.rating ? `★ ${l.rating} (${l.reviews})` : null, l.address].filter(Boolean).join(" · ")}
                  </span>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    {canMessage && <button className="btn sm primary" onClick={() => setPitch(open ? null : { id: l.id, text: message(l, data), phone: l.phone ?? "", email: l.email ?? "" })}>{open ? "Close" : "Message"}</button>}
                    {l.website && <a className="btn sm" href={l.website} target="_blank" rel="noreferrer">{l.domain ? "Website" : "Their page"} ↗</a>}
                    {l.mapsUrl && <a className="btn sm" href={l.mapsUrl} target="_blank" rel="noreferrer">Google Maps ↗</a>}
                    <button className="btn sm" onClick={() => mark(l, !l.contactedAt)}>{l.contactedAt ? "Not contacted" : "Mark contacted"}</button>
                    <button className="btn sm" onClick={async () => { await run(() => api("POST", `/api/leads/${encodeURIComponent(l.id)}/hide`, {}), "Removed"); reload(); }}>Remove</button>
                  </div>
                  {open && (() => {
                    const digits = pitch!.phone.replace(/\D/g, "").replace(/^0/, "234");
                    return (
                      <div style={{ display: "grid", gap: 6 }}>
                        <textarea className="input" rows={11} value={pitch!.text} onChange={(e) => setPitch({ ...pitch!, text: e.target.value })} aria-label="Message to the business" style={{ width: "100%", height: "auto" }} />
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <input className="input" inputMode="tel" placeholder="WhatsApp number" value={pitch!.phone} onChange={(e) => setPitch({ ...pitch!, phone: e.target.value })} style={{ flex: "1 1 180px" }} />
                          <a className="btn sm primary" target="_blank" rel="noreferrer" href={`https://wa.me/${digits}?text=${encodeURIComponent(pitch!.text)}`} onClick={() => mark(l, true)}>Send on WhatsApp</a>
                          <button className="btn sm" onClick={() => navigator.clipboard.writeText(pitch!.text).then(() => toast("Copied"))}>Copy</button>
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <input className="input" type="email" placeholder="Email address" value={pitch!.email} onChange={(e) => setPitch({ ...pitch!, email: e.target.value })} style={{ flex: "1 1 180px" }} />
                          <button className="btn sm primary" disabled={!pitch!.email.includes("@")} onClick={async () => {
                            if (await run(() => api("POST", "/api/outreach/email", { to: pitch!.email.trim(), subject: l.domain ? `Your website ${l.domain}` : `A website for ${l.name}`.slice(0, 150), body: pitch!.text, domain: l.domain ?? "" }), `Emailed to ${pitch!.email.trim()}`)) { outreach.reload(); mark(l, true); }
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
