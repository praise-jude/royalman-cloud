"use client";
// Admin → CodeFix: the control centre. Use today and this month (repairs and AI tokens), money in against AI cost,
// who uses it most, and per-account controls: extra tokens, Unlimited, or CodeFix switched off for one account.
// Allowances are edited in API services, prices in Pricing, the AI spending cap in AI services (linked below).
import Link from "next/link";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { Bar, C, Card, Loading, Tag, Toggle, useToast } from "@/components/ui";

type Use = { repairs: number; tokens: number; people: number };
type Top = { id: string; email: string; name: string | null; plan: string; blocked: boolean; bonus: number | null; repairs: number; tokens: number; last: string };
type Plan = { id: string; name: string; monthly: number; annual: number; limits: { daily?: number; tokens?: number; files?: number }; onSale: boolean; active: number };
type Data = {
  settings: Record<string, any>; today: Use; month: Use; byDay: ({ day: string } & Use)[]; doors: { source: string; chats: number }[]; top: Top[]; plans: Plan[];
  money: { incomeKobo: number; sales: number; aiUsd: number; aiNgn: number | null; aiCalls: number; unknownPrices: boolean; fx: number | null; capUsd: number | null }; days: number;
  ai?: { choice: Record<AiPlan, AiLevel>; has: { claude: boolean; gemini: boolean; groq: boolean } | null; claudeKey?: "server" | "saved" | null };
};
type AiPlan = "free" | "hosting" | "student" | "pro" | "unlimited";
type AiLevel = "fable" | "opus" | "haiku" | "free";
const AI_LEVEL_NAMES: [AiLevel, string][] = [["fable", "Claude Fable 5.2 (strongest)"], ["opus", "Claude Opus 5.6"], ["haiku", "Claude Haiku 5.5 (cheapest Claude)"], ["free", "Free AIs only"]];
const AI_PLAN_NAMES: [AiPlan, string][] = [["free", "Free"], ["hosting", "Free with hosting"], ["student", "Student"], ["pro", "Pro"], ["unlimited", "Unlimited accounts"]];
type Customer = { id: string; email: string; name: string | null; status: string; verified: boolean; unlimited: boolean; blocked: boolean; bonus: number | null;
  plan: { name: string; daily: number; tokens: number | null; paidUntil: string | null }; today: { repairs: number; tokens: number }; month: { repairs: number; tokens: number } };

const naira = (kobo: number) => "₦" + Math.round(Number(kobo) / 100).toLocaleString("en-NG");
const tk = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const when = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
const DOOR: Record<string, string> = { web: "Website", vscode: "VS Code", chrome: "Chrome", github: "GitHub" };

function Tile({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div className="tile">
      <span className="note">{label}</span>
      <b style={{ fontSize: 22, color: color ?? "var(--text)" }}>{value}</b>
      {sub && <span className="note" style={{ fontSize: 11.5 }}>{sub}</span>}
    </div>
  );
}

function CustomerRow({ c, reload }: { c: Customer; reload: () => void }) {
  const toast = useToast();
  const [add, setAdd] = useState("");
  const change = async (body: Record<string, unknown>, done: string) => {
    try { await api("POST", `/api/codefix-admin/customers/${c.id}`, body); toast(done); setAdd(""); reload(); } catch (e: any) { toast(e.message, true); }
  };
  const pct = c.plan.tokens ? Math.min(100, Math.round((c.today.tokens / c.plan.tokens) * 100)) : 0;
  return (
    <div className="tile" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <span><b>{c.email}</b>{c.name ? <span className="note"> · {c.name}</span> : null}</span>
        <span className="row" style={{ gap: 6 }}>
          <Tag kind={c.unlimited ? "gold" : "dim"}>{c.plan.name}</Tag>
          {c.blocked && <Tag kind="bad">CodeFix off</Tag>}
          {!c.verified && <Tag kind="warn">email not confirmed</Tag>}
          {c.status !== "active" && <Tag kind="warn">{c.status}</Tag>}
        </span>
      </div>
      <span className="note">
        Today: {c.today.repairs} of {c.plan.daily} repairs · {tk(c.today.tokens)}{c.plan.tokens ? ` of ${tk(c.plan.tokens)}` : ""} tokens{c.plan.tokens ? ` (${pct}%)` : " (no limit)"}
        {" · "}This month: {c.month.repairs} repairs, {tk(c.month.tokens)} tokens · Extra tokens: {c.bonus == null ? "gift not given yet" : tk(c.bonus)}
        {c.plan.paidUntil ? ` · Paid until ${when(c.plan.paidUntil)}` : ""}
      </span>
      {c.plan.tokens ? <Bar pct={pct} color={pct >= 100 ? C.bad : pct >= 80 ? C.warn : C.ok} /> : null}
      <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <span className="row" style={{ gap: 6 }}>
          <input className="input" inputMode="numeric" placeholder="e.g. 10000" value={add} onChange={(e) => setAdd(e.target.value.replace(/\D/g, ""))} style={{ height: 30, width: 120 }} aria-label="Number of extra tokens" />
          <button className="btn sm" disabled={!Number(add)} onClick={() => change({ addTokens: Number(add) }, `Gave ${tk(Number(add))} tokens`)}>Give extra tokens</button>
          <button className="btn sm" disabled={!Number(add) || !c.bonus}
            title={c.bonus ? `Takes up to ${tk(c.bonus)} (what they have left); never below 0` : "They have no extra tokens left to take"}
            onClick={() => {
              const n = Math.min(Number(add), c.bonus ?? 0);
              if (confirm(`Take ${tk(n)} extra tokens away from ${c.email}?`)) change({ addTokens: -n }, `Took ${tk(n)} tokens away`);
            }}>Take tokens away</button>
        </span>
        <span className="row" style={{ gap: 6 }}>
          <Toggle on={c.unlimited} label="Unlimited" onClick={() => change({ unlimited: !c.unlimited }, c.unlimited ? "Back on their plan" : "Now Unlimited")} />
          <span className="note">Unlimited <span style={{ fontSize: 11 }}>(CodeFix and Website Doctor)</span></span>
        </span>
        <span className="row" style={{ gap: 6 }}>
          <Toggle on={c.blocked} label="Switch CodeFix off" onClick={() => change({ blocked: !c.blocked }, c.blocked ? "CodeFix back on" : "CodeFix switched off for this account")} />
          <span className="note">Switch CodeFix off <span style={{ fontSize: 11 }}>(abuse)</span></span>
        </span>
      </div>
    </div>
  );
}

// Which AI each plan uses: Claude Fable 5.2, Claude Opus 5.6 (each first, the free AIs stepping in when it's busy) or the
// free AIs only (Gemini, Groq — costs almost nothing). Plus the Claude key, pasted here and never shown again.
function AiChoice({ ai, reload }: { ai: NonNullable<Data["ai"]>; reload: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState("");
  const set = async (k: AiPlan, v: AiLevel) => {
    setBusy(true);
    try { await api("POST", "/api/codefix-admin/ai", { ...ai.choice, [k]: v }); toast("Saved — the next answers use it"); reload(); } catch (e: any) { toast(e.message, true); }
    setBusy(false);
  };
  const saveKey = async (body: { key: string } | { clear: true }, done: string) => {
    setBusy(true);
    try { await api("POST", "/api/codefix-admin/claude-key", body); setKey(""); toast(done); reload(); } catch (e: any) { toast(e.message, true); }
    setBusy(false);
  };
  const h = ai.has;
  const set_up = h ? [h.claude && "Claude", h.gemini && "Gemini (free)", h.groq && "Groq (free)"].filter(Boolean).join(", ") || "none" : "unknown";
  return (
    <Card title="Which AI each plan uses" note="Fable 5.2 is Claude's strongest model (about $0.30 an answer); Opus 5.6 is very strong at half that. Haiku 5.5 is the cheapest Claude (about 1/40 of Opus, around a cent an answer) and can still work computers in the Windows app. Either answers first, and the free AIs step in when it's busy. Free AIs only: Gemini and Groq (almost no cost). Claude is used only once a Claude key is set up below; until then every plan uses the free AIs.">
      <p className="note" style={{ marginTop: 0 }}>Set up now: <b>{set_up}</b></p>
      <div className="grid" style={{ gap: 6 }}>
        {AI_PLAN_NAMES.map(([k, name]) => (
          <div key={k} className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ minWidth: 170 }}>{name}</span>
            {AI_LEVEL_NAMES.map(([v, label]) => (
              <button key={v} disabled={busy} className={`btn sm ${ai.choice[k] === v ? "primary" : "ghost"}`} aria-pressed={ai.choice[k] === v} onClick={() => ai.choice[k] !== v && set(k, v)}>
                {label}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="tile" style={{ marginTop: 12, gap: 8 }}>
        <b>Claude key</b>
        {ai.claudeKey === "server" ? <span className="note">Set on the server (ANTHROPIC_API_KEY). Claude is on for the plans above that use it.</span>
          : ai.claudeKey === "saved" ? <span className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <Tag kind="ok">Saved</Tag><span className="note">Kept locked; it is never shown again. Paste a new one below to replace it.</span>
              <button className="btn sm ghost" disabled={busy} onClick={() => confirm("Remove the Claude key? Every plan goes back to the free AIs.") && saveKey({ clear: true }, "Claude key removed — the free AIs answer now")}>Remove key</button>
            </span>
          : <span className="note">No key yet, so every plan uses the free AIs. When you're ready: console.anthropic.com → add some credit (start with $5–10) → API keys → Create key, then paste it here.</span>}
        <form className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); if (key.trim()) saveKey({ key: key.trim() }, "Claude key checked and saved — paying plans use Claude now"); }}>
          <input className="input" type="password" autoComplete="off" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} style={{ height: 32, flex: 1, maxWidth: 360 }} aria-label="Claude API key" />
          <button className="btn sm primary" type="submit" disabled={busy || !key.trim()}>Check and save</button>
        </form>
      </div>
    </Card>
  );
}

// What CodeFix learned from fixes customers said worked. Who gave a lesson is never shown; a wrong or unhelpful one can be deleted.
type Lesson = { id: string; language: string | null; problem: string; fix: string; worked: number; at: string };
function Lessons() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [typed, setTyped] = useState("");
  const { data, error, reload } = useApi<{ total: number; worked: number; lessons: Lesson[] }>(`/api/codefix-admin/lessons${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  const del = async (l: Lesson) => {
    if (!confirm(`Delete this lesson?\n\n${l.problem}`)) return;
    try { await api("DELETE", `/api/codefix-admin/lessons/${l.id}`); toast("Lesson deleted"); reload(); } catch (e: any) { toast(e.message, true); }
  };
  return (
    <Card title="What CodeFix has learned" note="When a customer presses It worked, CodeFix keeps a short lesson in general words (never their code, names or contacts) and gives it as a hint to the next person with the same problem. Customers can switch sharing off. Delete any lesson that is wrong.">
      {error && <div className="banner">{error}</div>}
      {data && <p className="note" style={{ marginTop: 0 }}><b>{data.total}</b> lesson{data.total === 1 ? "" : "s"}, marked as worked <b>{data.worked}</b> time{data.worked === 1 ? "" : "s"}.</p>}
      <form className="row" style={{ gap: 8, marginBottom: 10 }} onSubmit={(e) => { e.preventDefault(); setQ(typed.trim()); }}>
        <input className="input" placeholder="search lessons" value={typed} onChange={(e) => setTyped(e.target.value)} style={{ height: 32, flex: 1, maxWidth: 360 }} aria-label="Search lessons" />
        <button className="btn sm" type="submit">Search</button>
      </form>
      {!data ? <Loading /> : !data.lessons.length ? <p className="note">{q ? "No lesson matches." : "None yet. Lessons appear when customers press It worked on an answer."}</p> : (
        <div className="grid" style={{ gap: 8 }}>
          {data.lessons.map((l) => (
            <div key={l.id} className="tile" style={{ gap: 4 }}>
              <span><b>{l.problem}</b></span>
              <span className="note">{l.fix}</span>
              <span className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                {l.language && <Tag>{l.language}</Tag>}
                <span className="note" style={{ fontSize: 11.5 }}>Worked {l.worked} time{l.worked === 1 ? "" : "s"} · {when(l.at)}</span>
                <button className="btn sm ghost" onClick={() => del(l)}>Delete</button>
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

type Feedback = { id: string; source: string; version: string | null; kind: "idea" | "problem" | "praise"; message: string; at: string; read: boolean; name: string | null; email: string | null };
const FB_KIND = { idea: "💡 Idea", problem: "🐞 Problem", praise: "🎉 Praise" };
const FB_SOURCE: Record<string, string> = { web: "Website", vscode: "VS Code", chrome: "Chrome", windows: "Windows app" };
// What customers sent with Send feedback in the CodeFix account menu (every app), and how guest passes are going.
function FeedbackCard() {
  const toast = useToast();
  const { data, error, reload } = useApi<{ unread: number; total: number; guestPasses: { made: number; used: number }; feedback: Feedback[] }>("/api/codefix-admin/feedback");
  const read = async (f: Feedback) => { try { await api("POST", `/api/codefix-admin/feedback/${f.id}/read`); reload(); } catch (e: any) { toast(e.message, true); } };
  return (
    <Card title={`Feedback${data?.unread ? ` (${data.unread} new)` : ""}`} note="From Send feedback in the CodeFix account menu — website, VS Code, Chrome and the Windows app. Each one is also sent to you as a message.">
      {error && <div className="banner">{error}</div>}
      {data && <p className="note" style={{ marginTop: 0 }}><b>{data.total}</b> message{data.total === 1 ? "" : "s"} · guest passes shared <b>{data.guestPasses.made}</b>, used <b>{data.guestPasses.used}</b>.</p>}
      {!data ? <Loading /> : !data.feedback.length ? <p className="note">None yet.</p> : (
        <div className="grid" style={{ gap: 8 }}>
          {data.feedback.map((f) => (
            <div key={f.id} className="tile" style={{ gap: 4, opacity: f.read ? 0.7 : 1 }}>
              <span style={{ whiteSpace: "pre-wrap" }}>{f.message}</span>
              <span className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <Tag>{FB_KIND[f.kind] ?? f.kind}</Tag>
                <span className="note" style={{ fontSize: 11.5 }}>{FB_SOURCE[f.source] ?? f.source}{f.version ? ` ${f.version}` : ""} · {f.name || "deleted account"}{f.email ? ` (${f.email})` : ""} · {when(f.at)}</span>
                {!f.read && <button className="btn sm ghost" onClick={() => read(f)}>Mark read</button>}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function Customers({ q, setQ }: { q: string; setQ: (s: string) => void }) {
  const [typed, setTyped] = useState(q);
  const { data, error, reload } = useApi<{ customers: Customer[] }>(q.trim().length >= 2 ? `/api/codefix-admin/customers?q=${encodeURIComponent(q.trim())}` : null);
  return (
    <Card title="Find an account" note="Search by email or name. Give extra tokens, make an account Unlimited, or switch CodeFix off for it. Every change is in the audit log.">
      <form className="row" style={{ gap: 8, marginBottom: 10 }} onSubmit={(e) => { e.preventDefault(); setQ(typed); }}>
        <input className="input" placeholder="email or name" value={typed} onChange={(e) => setTyped(e.target.value)} style={{ height: 32, flex: 1, maxWidth: 360 }} aria-label="Email or name" />
        <button className="btn sm primary" type="submit">Find</button>
      </form>
      {error && <div className="banner">{error}</div>}
      {q.trim().length >= 2 && data && (data.customers.length
        ? <div className="grid" style={{ gap: 8 }}>{data.customers.map((c) => <CustomerRow key={c.id} c={c} reload={reload} />)}</div>
        : <p className="note">No account matches “{q}”.</p>)}
    </Card>
  );
}

export default function CodeFixAdmin() {
  const { data: d, error, reload } = useApi<Data>("/api/codefix-admin", { interval: 60_000 });
  const [q, setQ] = useState("");
  if (!d) return <Loading error={error} />;
  const s = d.settings, m = d.money;
  const income = m.incomeKobo / 100, cost = m.aiNgn;
  const maxDay = Math.max(1, ...d.byDay.map((x) => x.tokens));
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <Tag kind={s.on_sale ? "ok" : "dim"}>{s.on_sale ? "● ON SALE" : "○ OFF"}</Tag>
        <span className="note">
          Free: {s.free_daily} repairs and {tk(Number(s.free_tokens))} tokens a day · Hosting customers: {s.hosting_daily} repairs and {tk(Number(s.hosting_tokens))} tokens · Sign-up gift {tk(Number(s.gift_tokens))} tokens
          {" · "}<Link href="/api-services" style={{ color: C.gold }}>Change allowances</Link> · <Link href="/pricing" style={{ color: C.gold }}>Change prices</Link> · <Link href="/ai" style={{ color: C.gold }}>AI spending cap</Link>
        </span>
      </div>

      <div className="grid g200">
        <Tile label="Today" value={`${d.today.repairs} repairs`} sub={`${tk(d.today.tokens)} tokens · ${d.today.people} ${d.today.people === 1 ? "person" : "people"}`} />
        <Tile label="This month" value={`${d.month.repairs} repairs`} sub={`${tk(d.month.tokens)} tokens · ${d.month.people} ${d.month.people === 1 ? "person" : "people"}`} />
        <Tile label="Plans sold this month" value={naira(m.incomeKobo)} sub={`${m.sales} payment${m.sales === 1 ? "" : "s"} · ${d.plans.map((p) => `${p.name.replace(/^CodeFix\s*/i, "")}: ${p.active} active`).join(" · ")}`} color={C.ok} />
        <Tile label="AI cost this month" value={`$${m.aiUsd.toFixed(2)}`} color={m.capUsd && m.aiUsd >= m.capUsd * 0.8 ? C.warn : undefined}
          sub={`${cost != null ? `≈ ${naira(cost * 100)} · ` : ""}${m.aiCalls} AI calls${m.capUsd ? ` · cap $${m.capUsd}` : " · no cap set"}${m.unknownPrices ? " · some prices unknown" : ""}`} />
        <Tile label="Income after AI cost" value={cost != null ? naira((income - cost) * 100) : "—"} color={cost != null && income - cost < 0 ? C.bad : C.ok}
          sub={cost != null ? "plans sold minus AI cost, this month" : "set the dollar rate in Pricing to see this"} />
      </div>

      {d.ai && <AiChoice ai={d.ai} reload={reload} />}
      <FeedbackCard />
      <Lessons />

      <Customers q={q} setQ={setQ} />

      <Card title="Who uses CodeFix most" note="This month, by AI tokens. Click an account to open its controls.">
        {d.top.length ? (
          <table className="table" style={{ width: "100%", fontSize: 12.5 }}>
            <thead><tr><th>Account</th><th>Plan</th><th style={{ textAlign: "right" }}>Repairs</th><th style={{ textAlign: "right" }}>Tokens</th><th style={{ textAlign: "right" }}>Extra tokens</th><th>Last used</th></tr></thead>
            <tbody>{d.top.map((t) => (
              <tr key={t.id} onClick={() => { setQ(t.email); setTimeout(() => window.scrollTo({ top: 0, behavior: "smooth" }), 50); }} style={{ cursor: "pointer" }}>
                <td>{t.email}{t.blocked ? <> <Tag kind="bad">off</Tag></> : null}</td><td>{t.plan}</td>
                <td className="mono" style={{ textAlign: "right" }}>{t.repairs}</td><td className="mono" style={{ textAlign: "right" }}>{tk(t.tokens)}</td>
                <td className="mono" style={{ textAlign: "right" }}>{t.bonus == null ? "—" : tk(t.bonus)}</td><td className="note">{when(t.last)}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="note">Nobody has used CodeFix this month yet.</p>}
      </Card>

      <div className="grid g200" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(340px, 100%), 1fr))" }}>
        <Card title={`Last ${d.days} days`} note="Repairs, AI tokens and people each day (Lagos time).">
          {d.byDay.length ? (
            <table className="table" style={{ width: "100%", fontSize: 12.5 }}>
              <thead><tr><th>Day</th><th style={{ textAlign: "right" }}>Repairs</th><th style={{ width: "45%" }}>Tokens</th><th style={{ textAlign: "right" }}>People</th></tr></thead>
              <tbody>{[...d.byDay].reverse().map((x) => (
                <tr key={x.day} title={`${x.day}: ${x.repairs} repairs, ${x.tokens.toLocaleString("en")} tokens, ${x.people} people`}>
                  <td className="mono">{x.day.slice(5)}</td><td className="mono" style={{ textAlign: "right" }}>{x.repairs}</td>
                  <td><div className="row" style={{ gap: 6 }}><div style={{ flex: 1 }}><Bar pct={(x.tokens / maxDay) * 100} /></div><span className="mono" style={{ minWidth: 40, textAlign: "right" }}>{tk(x.tokens)}</span></div></td>
                  <td className="mono" style={{ textAlign: "right" }}>{x.people}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : <p className="note">No use yet.</p>}
        </Card>
        <Card title="Where people use it" note="Conversations this month, by door.">
          {d.doors.length ? (
            <table className="table" style={{ width: "100%", fontSize: 12.5 }}><tbody>{d.doors.map((x) => (
              <tr key={x.source}><td>{DOOR[x.source] ?? x.source}</td><td style={{ width: "50%" }}><Bar pct={(x.chats / Math.max(...d.doors.map((y) => y.chats))) * 100} /></td><td className="mono" style={{ textAlign: "right" }}>{x.chats}</td></tr>
            ))}</tbody></table>
          ) : <p className="note">No conversations this month yet.</p>}
          <div style={{ marginTop: 14 }}>
            <b style={{ fontSize: 13 }}>Plans</b>
            <table className="table" style={{ width: "100%", fontSize: 12.5, marginTop: 6 }}><tbody>{d.plans.map((p) => (
              <tr key={p.id}><td>{p.name} {p.onSale ? null : <Tag kind="dim">not on sale</Tag>}</td>
                <td className="note">{naira(p.monthly)}/month · {p.limits.daily ?? "—"} repairs · {p.limits.tokens ? tk(p.limits.tokens) : "—"} tokens a day</td>
                <td className="mono" style={{ textAlign: "right" }}>{p.active} active</td></tr>
            ))}</tbody></table>
          </div>
        </Card>
      </div>
    </div>
  );
}
