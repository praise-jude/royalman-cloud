"use client";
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
