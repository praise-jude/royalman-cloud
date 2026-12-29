// Live CodeFix numbers for the public results page (royalmancloud.com/codefix/results): counts only, never code,
// names or chats. A rate is shown only once there are enough answers for it to mean something.

const EXT = {
  js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", ts: "TypeScript", tsx: "TypeScript", py: "Python", php: "PHP",
  html: "HTML/CSS", htm: "HTML/CSS", css: "HTML/CSS", scss: "HTML/CSS", sql: "SQL", java: "Java", kt: "Kotlin", swift: "Swift", dart: "Dart/Flutter",
  go: "Go", rs: "Rust", cs: "C#", rb: "Ruby", c: "C/C++", cpp: "C/C++", h: "C/C++", vue: "Vue", svelte: "Svelte", svg: "Design (SVG)",
};
export const RATE_MIN = 20;

// The files of an assistant message's answer, as a JSON array (older messages may have none).
const FILES = "CASE WHEN jsonb_typeof(e->'answer'->'files') = 'array' THEN e->'answer'->'files' ELSE '[]'::jsonb END";

export async function codefixResults(db) {
  const { rows: [u] } = await db.query(`SELECT count(*) FILTER (WHERE repair)::int AS repairs,
      count(*) FILTER (WHERE repair AND created_at > now() - interval '30 days')::int AS repairs30,
      count(DISTINCT customer_id)::int AS people,
      count(DISTINCT customer_id) FILTER (WHERE created_at > now() - interval '30 days')::int AS people30,
      COALESCE(sum(tokens), 0)::bigint AS tokens
    FROM codefix_uses`);
  const { rows: [a] } = await db.query(`SELECT count(*)::int AS answers,
      count(*) FILTER (WHERE (e->>'worked')::boolean IS TRUE)::int AS worked,
      COALESCE(sum(jsonb_array_length(${FILES})), 0)::int AS files
    FROM codefix_chats c, jsonb_array_elements(c.messages) e WHERE e->>'role' = 'assistant'`);
  const { rows: apps } = await db.query("SELECT source, count(*)::int AS n FROM codefix_chats GROUP BY source");
  const { rows: modes } = await db.query("SELECT mode, count(*)::int AS n FROM codefix_chats GROUP BY mode");
  const { rows: exts } = await db.query(`SELECT lower(substring(f->>'path' from '[.]([A-Za-z0-9]+)$')) AS ext, count(*)::int AS n
    FROM codefix_chats c, jsonb_array_elements(c.messages) e, jsonb_array_elements(${FILES}) f
    WHERE e->>'role' = 'assistant' GROUP BY 1`);
  const langs = {};
  for (const r of exts) { const l = EXT[r.ext]; if (l) langs[l] = (langs[l] ?? 0) + r.n; }
  const by = (rows, key) => Object.fromEntries(rows.map((r) => [r[key], r.n]));
  return {
    repairs: u.repairs, repairs30: u.repairs30, people: u.people, people30: u.people30, tokens: Number(u.tokens),
    answers: a.answers, worked: a.worked, workedRate: a.answers >= RATE_MIN ? Math.round((a.worked / a.answers) * 100) : null, files: a.files,
    apps: by(apps, "source"), modes: by(modes, "mode"),
    languages: Object.entries(langs).sort((x, y) => y[1] - x[1]).slice(0, 10).map(([name, files]) => ({ name, files })),
    updatedAt: new Date().toISOString(),
  };
}
