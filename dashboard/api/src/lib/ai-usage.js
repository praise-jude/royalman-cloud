// AI usage and cost log (migration 110). Every place that calls an AI reports the tokens here: one row per day (Lagos
// time), feature and model. It never slows or breaks the AI call itself: errors are swallowed, and before the database
// is set (setAiUsageDb, from context.js) nothing is recorded.
//
// List prices in US dollars per million tokens (Anthropic first-party, December 2026). Cache reads cost a tenth of the
// input price, cache writes 1.25×. A model missing here is still counted, with its cost left unknown (null).
export const PRICES = {
  "claude-fable-5-2": [8, 40], "claude-fable-5-1": [10, 50], "claude-fable-5": [10, 50],
  "claude-opus-5-6": [4, 20], "claude-opus-5-5": [4, 20], "claude-opus-5": [5, 25], "claude-opus-4-8": [5, 25], "claude-opus-4-7": [5, 25], "claude-opus-4-6": [5, 25],
  "claude-sonnet-5-6": [2, 10], "claude-sonnet-5-5": [2, 10], "claude-sonnet-5": [2, 10], "claude-sonnet-4-6": [3, 15],
  "claude-haiku-5-5": [0.1, 0.5], "claude-haiku-4-5": [1, 5],
};

let db = null;
export const setAiUsageDb = (d) => { db = d; };

// Anthropic usage ({input_tokens, output_tokens, cache_*}) or OpenAI-style (Groq: {prompt_tokens, completion_tokens}).
export function tokensOf(u = {}) {
  return {
    input: Number(u.input_tokens ?? u.prompt_tokens ?? 0) || 0,
    output: Number(u.output_tokens ?? u.completion_tokens ?? 0) || 0,
    cacheRead: Number(u.cache_read_input_tokens ?? 0) || 0,
    cacheWrite: Number(u.cache_creation_input_tokens ?? 0) || 0,
  };
}
export function costUsd(provider, model, t) {
  if (provider === "groq") return 0; // free plan
  const p = PRICES[model];
  if (!p) return null;
  const [inp, out] = p;
  return (t.input * inp + t.output * out + t.cacheRead * inp * 0.1 + t.cacheWrite * inp * 1.25) / 1_000_000;
}
export const addUsage = (a, u) => { const t = tokensOf(u); a.input += t.input; a.output += t.output; a.cacheRead += t.cacheRead; a.cacheWrite += t.cacheWrite; return a; };
export const emptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

// usage: one API usage object, or an already-summed {input, output, cacheRead, cacheWrite}. calls: requests made.
export async function trackAi(feature, provider, model, usage, { calls = 1, now = Date.now() } = {}) {
  if (!db || !provider) return;
  const t = usage && "input" in usage ? usage : tokensOf(usage ?? {});
  const cost = costUsd(provider, model, t);
  const day = new Date(now + 3600_000).toISOString().slice(0, 10);
  try {
    await db.query(`INSERT INTO ai_usage (day, feature, provider, model, calls, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (day, feature, provider, model) DO UPDATE SET calls = ai_usage.calls + EXCLUDED.calls,
        input_tokens = ai_usage.input_tokens + EXCLUDED.input_tokens, output_tokens = ai_usage.output_tokens + EXCLUDED.output_tokens,
        cache_read_tokens = ai_usage.cache_read_tokens + EXCLUDED.cache_read_tokens, cache_write_tokens = ai_usage.cache_write_tokens + EXCLUDED.cache_write_tokens,
        cost_usd = CASE WHEN ai_usage.cost_usd IS NULL OR EXCLUDED.cost_usd IS NULL THEN NULL ELSE ai_usage.cost_usd + EXCLUDED.cost_usd END`,
      [day, feature, provider, model || "unknown", calls, t.input, t.output, t.cacheRead, t.cacheWrite, cost]);
  } catch { /* never break the AI call over the log */ }
}

// Admin view: the last `days` days, by feature and model, with totals per day.
export async function aiUsageReport(d, days = 30, fx = 0) {
  const n = Math.max(1, Math.min(366, Math.floor(days)));
  const { rows: byFeature } = await d.query(`SELECT feature, provider, model, sum(calls)::int AS calls, sum(input_tokens)::bigint AS input, sum(output_tokens)::bigint AS output,
      sum(cache_read_tokens)::bigint AS cache_read, sum(cache_write_tokens)::bigint AS cache_write, sum(cost_usd)::float AS cost, bool_or(cost_usd IS NULL) AS unknown
    FROM ai_usage WHERE day > current_date - $1::int GROUP BY feature, provider, model ORDER BY sum(cost_usd) DESC NULLS FIRST, sum(calls) DESC`, [n]);
  const { rows: byDay } = await d.query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, sum(calls)::int AS calls, sum(cost_usd)::float AS cost
    FROM ai_usage WHERE day > current_date - $1::int GROUP BY day ORDER BY day`, [n]);
  const num = (x) => Number(x ?? 0);
  const rows = byFeature.map((r) => ({ feature: r.feature, provider: r.provider, model: r.model, calls: r.calls, input: num(r.input), output: num(r.output),
    cacheRead: num(r.cache_read), cacheWrite: num(r.cache_write), costUsd: r.unknown ? null : num(r.cost) }));
  const totalUsd = rows.reduce((s, r) => s + (r.costUsd ?? 0), 0);
  return { days: n, fx, rows, byDay: byDay.map((r) => ({ day: r.day, calls: r.calls, costUsd: num(r.cost) })),
    total: { calls: rows.reduce((s, r) => s + r.calls, 0), costUsd: totalUsd, costNgn: fx ? Math.round(totalUsd * fx) : null, unknownModels: rows.filter((r) => r.costUsd == null).map((r) => r.model) } };
}
