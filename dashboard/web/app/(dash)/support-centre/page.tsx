"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Tag, Toggle, useActions } from "@/components/ui";

type Problem = { level: string; area: string; title: string; advice: string | null };
type Kind = "email" | "api" | "security" | "speed";
type Check = { hosted: boolean; id: string; kind: Kind; target: string; score: number; mine: boolean; name: string | null; email: string | null; phone: string | null; leadAt: string | null; at: string;
  counts: { critical: number; important: number; minor: number }; problems: Problem[]; report: string; fullReport: string };
type Pkg = { id: string; name: string; price: number; active: boolean; kind: Kind };
type Data = { stats: { week: number; leads: number; avg: number | null }; packages: Pkg[]; checks: Check[] };

const KIND: Record<Kind, string> = { email: "Email Doctor", api: "API Doctor", security: "WebGuard", speed: "Speed Booster" };
// How each check is described to the client, what goes wrong if they leave it, and the box hint.
const WORDS: Record<Kind, { what: (t: string) => string; risk: string; subject: string; hint: string }> = {
  email: { what: (t) => `business email for ${t}`, risk: "Problems like this send your emails to spam or let others fake your address.", subject: "business email", hint: "clientbusiness.com.ng" },
  api: { what: (t) => `API at ${t}`, risk: "Problems like this make apps and websites using it fail or run slowly.", subject: "API", hint: "https://api.client.com/v1/products" },
  security: { what: (t) => `website security for ${t}`, risk: "Problems like this let attackers break in, or make browsers warn your customers away.", subject: "website security", hint: "clientbusiness.com.ng" },
  speed: { what: (t) => `website speed for ${t}`, risk: "A slow website loses customers before it opens.", subject: "website speed", hint: "clientbusiness.com.ng" },
};
const naira = (k: number) => `₦${(k / 100).toLocaleString("en-NG")}`;
const colour = (n: number) => (n >= 80 ? C.ok : n >= 50 ? C.warn : C.bad);
const total = (c: Check) => c.counts.critical + c.counts.important + c.counts.minor;

// Only what the check found; the link opens the locked report, so paying is what shows them the problems.
function message(c: Check, price: number | null) {
  const what = WORDS[c.kind].what(c.target);
  const n = total(c);
  return [`Hello${c.name ? ` ${c.name.split(" ")[0]}` : ""}, I'm from Royalman Cloud.`,
    `I checked your ${what} and it scored ${c.score} out of 100.`,
    n ? `I found ${n} problem${n === 1 ? "" : "s"}${c.counts.critical ? `, ${c.counts.critical} of them serious` : ""}. ${WORDS[c.kind].risk}` : "I found no problems, well done.",
    `See your result here: ${c.report}`,
    n ? `I can fix ${n === 1 ? "it" : "them all"} for you${price ? ` for ${naira(price)}, paid once` : ""}. Should I go ahead?` : ""].filter(Boolean).join("\n\n");
}

export default function SupportCentre() {
  const { data, error, reload } = useApi<Data>("/api/support-centre", { interval: 20000 });
  const { toast, run } = useActions();
  const [kind, setKind] = useState<Kind>("email");
  const [target, setTarget] = useState(""), [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<"all" | "leads" | Kind>("all");
  const [open, setOpen] = useState<{ id: string; what: "problems" | "send" } | null>(null);
  const [draft, setDraft] = useState("");
  const [to, setTo] = useState({ phone: "", email: "" });
  const [repairing, setRepairing] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;

  const price = (k: Kind) => data.packages.find((p) => p.kind === k)?.price ?? null;
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api("POST", "/api/support-centre/run", { kind, target }); setTarget(""); toast("Done: the result is in the list below"); reload(); }
    catch (x: any) { toast(x.message, true); } finally { setBusy(false); }
  };
  const repair = async (c: Check) => {
    if (!confirm(`Repair ${c.target} now?\n\nThis changes the live website. Safe repairs only${c.kind === "speed" ? ", plus smaller pictures (a backup is taken first)" : ""}.`)) return;
    setRepairing(c.id);
    try {
      const r = await api<{ started: string[] }>("POST", `/api/support-centre/repair/${c.id}`, {});
      toast(r.started.length ? `Repairing: ${r.started.join(", ")}. Watch it in AI Website Doctor.` : "Nothing here can be repaired automatically. Open Problems and fix them by hand.");
    } catch (x: any) { toast(x.message, true); } finally { setRepairing(null); }
  };
  const shown = data.checks.filter((c) => filter === "all" || (filter === "leads" ? c.leadAt : c.kind === filter));
  const digits = (p: string) => p.replace(/\D/g, "").replace(/^0/, "234");

  return (
    <div className="screen">
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12 }}>
        {[["Checks this week", data.stats.week], ["Leads this week", data.stats.leads], ["Average score", data.stats.avg ?? "–"]].map(([l, v]) => (
          <Card key={String(l)}><div className="small" style={{ color: C.dim }}>{l}</div><div style={{ fontSize: 28, fontWeight: 800 }}>{v}</div></Card>
        ))}
      </div>

      <Card title="Check any client's website, email or API" note="No limit. Send them the result link: they see the score, and pay to see what is wrong.">
        <form onSubmit={go} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as Kind)} aria-label="Which doctor">{(Object.keys(KIND) as Kind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select>
          <input className="input" required value={target} onChange={(e) => setTarget(e.target.value)} placeholder={WORDS[kind].hint} style={{ flex: "1 1 260px" }} aria-label="Website, domain or API address" />
          <button className="btn primary" disabled={busy || target.trim().length < 3}>{busy ? "Checking…" : "Run check"}</button>
        </form>
      </Card>

      <Card title="Fixes for sale" note="Switch a fix on and visitors get a Pay button on their result. Change the price in Client services.">
        <div style={{ display: "grid", gap: 8 }}>
          {data.packages.map((p) => (
            <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <Toggle on={p.active} label={p.name} onClick={() => run(() => api("POST", `/api/support-centre/packages/${p.id}`, { on: !p.active }), p.active ? "Switched off" : "Switched on").then(reload)} />
              <b>{p.name}</b><Tag kind={p.active ? "ok" : "dim"}>{p.active ? "On sale" : "Off"}</Tag><span className="small" style={{ color: C.dim }}>{naira(p.price)}</span>
            </div>
          ))}
        </div>
      </Card>

      <Card title="Checks and leads" note="People who asked for help come first.">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
          {([["all", "All"], ["leads", "Asked for help"], ["email", "Email"], ["security", "Security"], ["speed", "Speed"], ["api", "API"]] as const).map(([k, l]) => <button key={k} className={`btn sm${filter === k ? " primary" : ""}`} onClick={() => setFilter(k)}>{l}</button>)}
        </div>
        {shown.length === 0 && <div className="small" style={{ color: C.dim }}>Nothing yet. Run a check above, or share royalmancloud.com/support-centre.</div>}
        <div style={{ display: "grid", gap: 8 }}>
          {shown.map((c) => (
            <div key={c.id} style={{ border: "1px solid rgba(255,255,255,.08)", borderRadius: 10, padding: 10, display: "grid", gap: 6 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <Tag kind="gold">{KIND[c.kind]}</Tag>
                <b style={{ overflowWrap: "anywhere" }}>{c.target}</b>
                <b style={{ color: colour(c.score) }}>{c.score}/100</b>
                <span className="small" style={{ color: C.dim }}>{c.counts.critical} critical · {c.counts.important} important · {c.counts.minor} minor</span>
                {c.leadAt && <Tag kind="ok">Asked for help</Tag>}
                {c.mine && <Tag kind="dim">Yours</Tag>}
                <span className="small" style={{ color: C.dim, marginLeft: "auto" }}>{ago(c.at)}</span>
              </div>
              {c.leadAt && <div className="small">{c.name} · {c.email}{c.phone ? ` · ${c.phone}` : ""}</div>}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button className="btn sm" onClick={() => setOpen(open?.id === c.id && open.what === "problems" ? null : { id: c.id, what: "problems" })}>Problems</button>
                <button className="btn sm" onClick={() => { setOpen({ id: c.id, what: "send" }); setDraft(message(c, price(c.kind))); setTo({ phone: c.phone ?? "", email: c.email ?? "" }); }}>Message</button>
                <a className="btn sm" href={c.fullReport} target="_blank" rel="noreferrer">Open full report ↗</a>
                {c.hosted && total(c) > 0 && <button className="btn sm primary" disabled={repairing !== null} onClick={() => repair(c)}>{repairing === c.id ? "Scanning…" : "🔧 Repair now"}</button>}
                {!c.hosted && (c.kind === "security" || c.kind === "speed") && total(c) > 0 && <span className="small" style={{ color: C.dim }}>Hosted elsewhere: no automatic repair</span>}
              </div>
              {open?.id === c.id && open.what === "problems" && (
                <div style={{ display: "grid", gap: 6 }}>
                  {c.problems.length === 0 && <span className="small">No problems found.</span>}
                  {c.problems.map((p, i) => <div key={i} className="small"><Tag kind={p.level === "critical" ? "bad" : p.level === "important" ? "warn" : "dim"}>{p.level}</Tag> <b>{p.title}</b>{p.advice ? <span style={{ color: C.dim }}> — {p.advice}</span> : null}</div>)}
                </div>
              )}
              {open?.id === c.id && open.what === "send" && (
                <div style={{ display: "grid", gap: 6 }}>
                  <textarea className="input" rows={9} value={draft} onChange={(e) => setDraft(e.target.value)} style={{ width: "100%", height: "auto" }} aria-label="Message to the client" />
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <input className="input" inputMode="tel" placeholder="WhatsApp number" value={to.phone} onChange={(e) => setTo({ ...to, phone: e.target.value })} style={{ flex: "1 1 180px" }} aria-label="WhatsApp number" />
                    <a className="btn sm primary" href={`https://wa.me/${digits(to.phone)}?text=${encodeURIComponent(draft)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
                    <button className="btn sm" onClick={() => navigator.clipboard.writeText(draft).then(() => toast("Copied"))}>Copy</button>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <input className="input" type="email" placeholder="Email address" value={to.email} onChange={(e) => setTo({ ...to, email: e.target.value })} style={{ flex: "1 1 180px" }} aria-label="Email address" />
                    <button className="btn sm primary" disabled={!to.email.includes("@")} onClick={() => run(() => api("POST", "/api/outreach/email", { to: to.email.trim(), subject: `Your ${WORDS[c.kind].subject} check: ${c.target}`, body: draft, domain: c.target.split("/")[0] }), `Emailed to ${to.email.trim()}`)}>Send email</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
