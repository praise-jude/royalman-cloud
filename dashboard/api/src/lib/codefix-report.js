// CodeFix weekly report for the team: every Monday from 8 am Lagos time, one message about last week (Monday to Sunday):
// repairs, AI tokens, people (and how many were new), which door they came through, plans sold, AI cost against that
// income, and who used it most. It goes out as a staff alert (email and Telegram, by alert-sender.js), once per week.

const ngn = (kobo) => "₦" + Math.round(Number(kobo) / 100).toLocaleString("en-NG");
const tk = (n) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const DOOR = { web: "Website", vscode: "VS Code", chrome: "Chrome", github: "GitHub" };
// Telegram is less private than the admin pages: emails are shortened (ng***@example.ng).
export const maskEmail = (e) => String(e ?? "").replace(/^([^@]{1,2})[^@]*@/, "$1***@");
const n = (x, word) => `${x} ${word}${x === 1 ? "" : "s"}`;
const pct = (a, b) => (b ? `${a >= b ? "+" : "−"}${Math.abs(Math.round(((a - b) / b) * 100))}%` : a ? "new" : "—");

/** Last week in Lagos (Mon 00:00 to Mon 00:00, as UTC instants) and the week before it. Lagos is UTC+1 all year. */
export function weekOf(now = Date.now()) {
  const lagos = new Date(now + 3600_000);
  const day = (lagos.getUTCDay() + 6) % 7; // Monday = 0
  const thisMon = Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate() - day) - 3600_000;
  const from = thisMon - 7 * 86400_000;
  return { from: new Date(from), to: new Date(thisMon), before: new Date(from - 7 * 86400_000), key: new Date(from + 3600_000).toISOString().slice(0, 10) };
}

export async function codefixWeekly(db, cfg = {}, now = Date.now()) {
  const w = weekOf(now);
  const use = async (a, b) => (await db.query(`SELECT count(*) FILTER (WHERE repair)::int AS repairs, coalesce(sum(tokens), 0)::bigint AS tokens,
      count(DISTINCT customer_id)::int AS people FROM codefix_uses WHERE created_at >= $1 AND created_at < $2`, [a, b])).rows[0];
  const [last, prev] = [await use(w.from, w.to), await use(w.before, w.from)];
  const { rows: [fresh] } = await db.query(`SELECT count(*)::int AS n FROM (SELECT customer_id, min(created_at) AS first FROM codefix_uses GROUP BY customer_id) x
    WHERE first >= $1 AND first < $2`, [w.from, w.to]);
  const { rows: doors } = await db.query(`SELECT source, count(*)::int AS chats FROM codefix_chats WHERE updated_at >= $1 AND updated_at < $2 GROUP BY source ORDER BY 2 DESC`, [w.from, w.to]);
  const { rows: [inc] } = await db.query(`SELECT coalesce(sum(oi.amount), 0)::bigint AS kobo, count(*)::int AS sales FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE oi.kind = 'dev_plan' AND oi.ref->>'productId' IN ('codefix_student', 'codefix_pro') AND oi.status = 'done' AND o.paid_at >= $1 AND o.paid_at < $2`, [w.from, w.to]);
  const { rows: [cost] } = await db.query(`SELECT coalesce(sum(cost_usd), 0)::float AS usd, coalesce(sum(calls), 0)::int AS calls
    FROM ai_usage WHERE feature = 'codefix' AND day >= $1::date AND day < $2::date`, [w.key, new Date(w.to.getTime() + 3600_000).toISOString().slice(0, 10)]);
  const { rows: active } = await db.query(`SELECT p.name, (SELECT count(*)::int FROM dev_subscriptions d WHERE d.product_id = p.id AND d.paid_until > now()) AS n
    FROM dev_products p WHERE p.id IN ('codefix_student', 'codefix_pro') ORDER BY p.sort`);
  const { rows: top } = await db.query(`SELECT c.email, count(*) FILTER (WHERE u.repair)::int AS repairs, coalesce(sum(u.tokens), 0)::bigint AS tokens
    FROM codefix_uses u JOIN customers c ON c.id = u.customer_id WHERE u.created_at >= $1 AND u.created_at < $2
    GROUP BY c.id ORDER BY sum(u.tokens) DESC NULLS LAST LIMIT 3`, [w.from, w.to]);
  const fx = Number(cfg.pricing?.fx) || 0;
  const aiNgnKobo = fx ? Math.round(cost.usd * fx * 100) : null;
  const income = Number(inc.kobo);
  const end = new Date(w.to.getTime() - 86400_000 + 3600_000).toISOString().slice(0, 10);
  const lines = [
    `Week ${w.key} to ${end} (Lagos)`,
    "",
    `Repairs: ${last.repairs} (${pct(last.repairs, prev.repairs)} on the week before)`,
    `AI tokens: ${tk(Number(last.tokens))} (${pct(Number(last.tokens), Number(prev.tokens))})`,
    `People: ${last.people}, of them ${fresh.n} new (${pct(last.people, prev.people)})`,
    `Doors: ${doors.length ? doors.map((d) => `${DOOR[d.source] ?? d.source} ${d.chats}`).join(" · ") : "no chats"}`,
    "",
    `Plans sold: ${ngn(income)} from ${inc.sales} payment${inc.sales === 1 ? "" : "s"} · active now: ${active.map((a) => `${a.name.replace(/^CodeFix\s*/i, "")} ${a.n}`).join(", ") || "none"}`,
    `AI cost: $${cost.usd.toFixed(2)}${aiNgnKobo != null ? ` (≈ ${ngn(aiNgnKobo)})` : ""} for ${cost.calls} AI calls`,
    aiNgnKobo != null ? `Income after AI cost: ${income - aiNgnKobo < 0 ? "−" : ""}${ngn(Math.abs(income - aiNgnKobo))}` : "Income after AI cost: set the dollar rate in Pricing to see it",
    "",
    top.length ? `Most use: ${top.map((t, i) => `${i + 1}. ${maskEmail(t.email)} — ${n(t.repairs, "repair")}, ${tk(Number(t.tokens))} tokens`).join("; ")}` : "Nobody used CodeFix last week.",
    "",
    "Details and controls: Admin → CodeFix.",
  ];
  const subject = `CodeFix last week: ${n(last.repairs, "repair")}, ${last.people} ${last.people === 1 ? "person" : "people"}, ${ngn(income)} in`;
  return { key: w.key, subject, body: lines.join("\n") };
}

/** On Mondays from 8 am Lagos time: last week's report as a staff alert, once (the week is the dedupe key). */
export async function sendCodefixWeekly(ctx, now = Date.now()) {
  const lagos = new Date(now + 3600_000);
  if (lagos.getUTCDay() !== 1 || lagos.getUTCHours() < 8) return false;
  const key = `codefix_weekly:${weekOf(now).key}`;
  const { rows: [had] } = await ctx.db.query("SELECT 1 FROM notifications WHERE dedupe_key = $1", [key]);
  if (had) return false;
  const r = await codefixWeekly(ctx.db, ctx.cfg, now);
  const { rowCount } = await ctx.db.query("INSERT INTO notifications (kind, subject, body, channel, dedupe_key) VALUES ('codefix_weekly', $1, $2, 'staff', $3) ON CONFLICT (dedupe_key) DO NOTHING",
    [r.subject, r.body, key]);
  return rowCount > 0;
}

export function startCodefixReport(ctx) {
  if (!ctx.automation?.addCheck) return;
  let last = 0;
  ctx.automation.addCheck(async () => {
    if (Date.now() - last < 15 * 60_000) return [];
    last = Date.now();
    await sendCodefixWeekly(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "codefix weekly report"));
    return [];
  });
}
