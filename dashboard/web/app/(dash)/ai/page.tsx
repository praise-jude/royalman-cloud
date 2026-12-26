"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { BADGE, Bar, C, Card, Loading, Rules, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

const LV: Record<string, string> = { gold: C.gold, warn: C.warn, ok: C.ok };
const Q_C: Record<string, string> = { OK: C.ok, BUSY: C.warn, BACKFILL: C.gold, STUCK: C.bad };

export default function Ai() {
  const { data, error, reload } = useApi<any>("/api/ai", { interval: 30000 });
  const can = useCan();
  const { setModal, modalEl, toast, report } = useActions();
  if (!data) return <Loading error={error} />;

  const budget = (r: any) => setModal({
    title: `${r.app} monthly AI budget`, cta: "Save",
    body: `Spent $${r.spent} of $${r.budget}. Lowering applies immediately; raising waits for approval in the Control Center. Requests hard-stop at 100%.`,
    fields: [{ key: "usd", label: "New monthly budget (USD)", placeholder: String(r.budget) }],
    run: async (v) => { report(await api("POST", `/api/ai/routes/${encodeURIComponent(r.app)}/budget`, { budgetUsd: Number(v.usd) }), "Budget updated"); reload(); },
  });

  return (
    <div className="screen">
      <AiUsage />
      {data.stats && <div className="grid g200">
        {data.stats.map((s: any) => (
          <div key={s.label} className="card" style={{ padding: "14px 16px" }}>
            <div className="label">{s.label}</div>
            <div className="mono" style={{ fontSize: 22, fontWeight: 700, letterSpacing: "-.02em", marginTop: 6 }}>{s.value}</div>
            <div style={{ marginTop: 10 }}><Bar pct={s.pct} color={LV[s.level] ?? C.gold} /></div>
            <div className="note" style={{ marginTop: 7 }}>{s.note}</div>
          </div>
        ))}
      </div>}

      <Card title="Models" note={`Cloud providers through one AI gateway, plus models you run on your own GPU${data.source === "litellm" ? " · live from LiteLLM" : ""}`}
        action={can("ai.manage") && <button className="btn primary" style={{ height: 30, fontSize: 11.5 }} onClick={() => toast("Add models in infra/ai/litellm.yaml (cloud: key from API services · self-hosted: pull to the GPU node via Ollama/vLLM), then reload the gateway")}>+ Add model</button>}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(230px,100%),1fr))", gap: 10, marginTop: 4 }}>
          {data.models.map((m: any) => {
            const [bg, fg] = m.where === "CLOUD" ? BADGE.dim : BADGE.gold;
            const sc = m.status === "UP" ? C.ok : m.status === "DEGRADED" ? C.warn : C.bad;
            return (
              <div key={m.name} style={{ padding: 12, borderRadius: 10, border: "1px solid var(--border)", background: "rgba(255,255,255,.02)", display: "flex", flexDirection: "column", gap: 7 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}><span style={{ fontSize: 12.5, fontWeight: 700 }}>{m.name}</span><span className="tag" style={{ height: 18, fontSize: 9.5, background: bg, color: fg }}>{m.where}</span></div>
                <div style={{ fontSize: 11, color: "rgba(236,237,239,.55)", lineHeight: 1.45 }}>{m.use}</div>
                <div className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, color: C.dim }}><span>{m.lat}</span><span style={{ display: "flex", alignItems: "center", gap: 5, color: sc }}><span className="dot" style={{ width: 6, height: 6, background: sc }} />{m.status}</span></div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card flush title="Routing & budgets per product" note="If the primary model fails or is slow, the gateway retries on the fallback. Hard stop at 100% of budget.">
        {data.routes.map((r: any) => {
          const pct = Math.round((r.spent / r.budget) * 100);
          return (
            <div key={r.app} className="trow collapse" style={{ gridTemplateColumns: "minmax(120px,1fr) minmax(0,1.3fr) minmax(0,1.1fr) 150px 60px", fontSize: 12 }}>
              <span style={{ fontWeight: 600 }}>{r.app}</span>
              <span style={{ minWidth: 0 }}><span style={{ display: "block", fontSize: 11.5 }}>{r.primary}</span><span style={{ display: "block", fontSize: 10.5, color: C.dim, marginTop: 2 }}>fallback: {r.fallback}</span></span>
              <span style={{ fontSize: 11, color: "rgba(236,237,239,.55)" }}>{r.task}</span>
              <span><Bar pct={pct} color={pct > 85 ? C.warn : C.goldDim} /><span className="mono" style={{ display: "block", fontSize: 10.5, color: "rgba(236,237,239,.5)", marginTop: 4 }}>${r.spent} / ${r.budget} · {pct}%</span></span>
              {can("ai.manage") ? <button className="btn sm" onClick={() => budget(r)}>Budget</button> : <span />}
            </div>
          );
        })}
      </Card>

      <div className="grid g340">
        <Card title="AI job queues">
          {data.queues.map((q: any) => (
            <div key={q.name} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 70px 60px 70px", gap: 10, alignItems: "center", padding: "9px 0", borderTop: "1px solid var(--line)", fontSize: 12 }}>
              <span><span className="mono" style={{ display: "block", fontWeight: 600, fontSize: 11.5 }}>{q.name}</span><span style={{ display: "block", fontSize: 10.5, color: C.dim, marginTop: 2 }}>{q.app}</span></span>
              <span className="mono" style={{ fontSize: 11, color: "rgba(236,237,239,.65)" }}>{Number(q.waiting).toLocaleString()} wait</span>
              <span className="mono" style={{ fontSize: 11, color: "rgba(236,237,239,.65)" }}>{q.avg}</span>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: Q_C[q.status] ?? C.dim, textAlign: "right" }}>{q.status}</span>
            </div>
          ))}
        </Card>
        <Rules title="AI safety & privacy rules" items={data.rules} />
      </div>
      {modalEl}
    </div>
  );
}

// Royalman Cloud's own AI features (support chat, chatbots, Website Doctor, SEO engine, LeadFinder, content writer):
// tokens and cost at list price, from the API's ai_usage log.
const FEATURE: Record<string, string> = { support_chat: "Support chat (signed in)", website_chat: "Website chat (visitors)", chatbot: "Customers' chatbots", website_doctor: "AI Website Doctor",
  seo_engine: "SEO engine (blog)", leadfinder: "LeadFinder drafts", content_writer: "AI content writer", codefix: "CodeFix (code repair)" };
const usd = (n: number | null) => (n == null ? "unknown" : n < 0.01 && n > 0 ? "<$0.01" : `$${n.toFixed(2)}`);
const tok = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
function AiUsage() {
  const [days, setDays] = useState(30);
  const { data, error, reload } = useApi<any>(`/api/ai-usage?days=${days}`, { interval: 60000 });
  const can = useCan();
  const { setModal, modalEl, report } = useActions();
  if (!data) return error ? <Card title="AI usage and cost"><div className="note">{error}</div></Card> : null;
  const t = data.total;
  const setCap = (l: any) => setModal({
    title: `${l.name}: monthly limit`, cta: "Save",
    body: `Spent ${usd(l.monthUsd)} this month. At the limit this feature pauses until the 1st (its fallback is used: the Doctor's own text, a template, a person, or "try again later") and you get a Telegram message, plus one at 80%. Leave empty for no limit.`,
    fields: [{ key: "usd", label: "Monthly limit (USD)", placeholder: l.capUsd != null ? String(l.capUsd) : "No limit" }],
    run: async (v) => { report(await api("PUT", "/api/ai-usage/caps", { caps: { [l.feature]: v.usd?.trim() ? Number(v.usd) : null } }), "Limit saved"); reload(); },
  });
  return (<>
    <Card title="AI usage and cost" note={`Royalman Cloud's own AI features, last ${data.days} days, at list price${data.fx ? ` · ₦ at ${data.fx}/USD` : ""}. Groq's free plan counts as $0.`}
      action={<select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ height: 30, fontSize: 11.5 }}>{[7, 30, 90].map((d) => <option key={d} value={d}>{d} days</option>)}</select>}>
      <div className="grid g200" style={{ marginBottom: 12 }}>
        {[["Cost", usd(t.costUsd)], ["In naira", t.costNgn != null ? `₦${t.costNgn.toLocaleString("en-NG")}` : "set PRICING_FX_NGN_PER_USD"], ["AI requests", t.calls.toLocaleString("en")]].map(([k, v]) => (
          <div key={k} className="card" style={{ padding: "12px 14px" }}><div className="label">{k}</div><div className="mono" style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{v}</div></div>
        ))}
      </div>
      {t.unknownModels.length > 0 && <div className="note" style={{ marginBottom: 8 }}>No list price for {t.unknownModels.join(", ")} — their cost isn&apos;t in the total.</div>}
      {data.rows.length === 0 ? <div className="note">No AI calls logged yet.</div> : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
            <thead><tr style={{ textAlign: "left", color: C.dim }}>{["Feature", "Model", "Requests", "Input", "Output", "Cached", "Cost"].map((h) => <th key={h} style={{ padding: "6px 8px", fontWeight: 600 }}>{h}</th>)}</tr></thead>
            <tbody>
              {data.rows.map((r: any) => (
                <tr key={`${r.feature}-${r.provider}-${r.model}`} style={{ borderTop: "1px solid var(--border)" }}>
                  <td style={{ padding: "6px 8px" }}>{FEATURE[r.feature] ?? r.feature}</td>
                  <td className="mono" style={{ padding: "6px 8px" }}>{r.model}{r.provider === "groq" ? " (Groq)" : ""}</td>
                  <td className="mono" style={{ padding: "6px 8px" }}>{r.calls.toLocaleString("en")}</td>
                  <td className="mono" style={{ padding: "6px 8px" }}>{tok(r.input)}</td>
                  <td className="mono" style={{ padding: "6px 8px" }}>{tok(r.output)}</td>
                  <td className="mono" style={{ padding: "6px 8px" }}>{tok(r.cacheRead)}</td>
                  <td className="mono" style={{ padding: "6px 8px", fontWeight: 700 }}>{usd(r.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="label" style={{ margin: "16px 0 6px" }}>Monthly spending limits (this month, Lagos time)</div>
      <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
        <tbody>
          {(data.limits ?? []).map((l: any) => (
            <tr key={l.feature} style={{ borderTop: "1px solid var(--border)" }}>
              <td style={{ padding: "6px 8px" }}>{l.name}</td>
              <td className="mono" style={{ padding: "6px 8px" }}>{usd(l.monthUsd)}{l.capUsd != null ? ` of $${l.capUsd.toFixed(2)}` : ""}</td>
              <td style={{ padding: "6px 8px" }}>{l.paused ? <span style={{ color: C.bad, fontWeight: 700 }}>Paused</span> : l.capUsd != null ? <Bar pct={Math.min(100, (l.monthUsd / l.capUsd) * 100)} /> : <span style={{ color: C.dim }}>No limit</span>}</td>
              <td style={{ padding: "6px 8px", textAlign: "right" }}>{can("billing.manage") && <button className="btn sm" onClick={() => setCap(l)}>{l.capUsd != null ? "Change" : "Set limit"}</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>{modalEl}</>
  );
}
