// Account → CodeFix (lib/codefix.js). One repair engine, three doors:
//   the website (signed-in customer), the VS Code extension (a CodeFix key: Authorization: Bearer cfx_…, which can only
//   ask for repairs) and GitHub (the customer's token reads the files they pick and opens a pull request with the fix).
// Every query is scoped to the customer. Fixes are suggestions: nothing is changed on a website, computer or main branch.
import crypto from "node:crypto";
import { z } from "zod";
import { sha256 } from "../lib/crypto.js";
import { DESIGN_KINDS, LANGUAGES, MODES, REPLY_LANGS, applyEdits, brokenImports, wrongImports, SECRET_FILE, cleanLesson, lessonWords, looksCutOff, codefixAI, codefixPlan, codefixSettings, diffHunks, lineDiff, parseAnswer, redact, requestText, restore } from "../lib/codefix.js";
import { createGithub } from "../lib/codefix-github.js";
import { codefixSearch, resultsText, safeQuery, searchAllowance } from "../lib/codefix-search.js";
import { guidesFor } from "../lib/doctor/guides.js";
import studyRoutes from "./codefix-studies.js";
import accountRoutes from "./codefix-account.js";
import browseRoutes from "./codefix-browse.js";
import computerRoutes from "./codefix-computer.js";
import { codefixResults } from "../lib/codefix-results.js";
import { lookInRepo } from "../lib/codefix-look.js";

const DAY_START = "date_trunc('day', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos'";
const WEEK_START = "date_trunc('week', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos'"; // Monday
const TOKEN_RE = /^cfx_[A-Za-z0-9]{40}$/;
// Room for big files and up to 3 pictures (the site's usual limit is 256 KB).
const BODY = 12 * 1024 * 1024;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const FILE = z.object({ path: z.string().trim().min(1).max(200).regex(/^[^\0]+$/), code: z.string().max(200_000) });
const NOTES_FILE = /(^|[\\/])CODEFIX\.md$/i;
const ASK = z.object({
  mode: z.enum(MODES).default("fix"), chatId: z.string().uuid().optional(), language: z.enum(LANGUAGES).default("auto"), reply: z.enum(REPLY_LANGS).default("auto"), kind: z.enum(Object.keys(DESIGN_KINDS)).optional(),
  question: z.string().trim().max(4000).default(""), error: z.string().trim().max(8000).default(""),
  files: z.array(FILE).max(40).default([]), project: z.string().max(8000).default(""), projectName: z.string().trim().max(120).regex(/^[^\0\r\n]*$/).default(""),
  features: z.array(z.enum(["question", "tasks", "recommend", "runs", "look", "notes", "planFirst", "checks"])).max(9).default([]),
  // CODEFIX.md, the project's notes (VS Code reads it from the project), and what CodeFix looked at in the project just now.
  notes: z.string().max(12_000).regex(/^[^\0]*$/).default(""),
  looked: z.string().max(80_000).regex(/^[^\0]*$/).default(""),
  // What is running now in the customer's terminals (an editor that runs commands itself sends it), so CodeFix doesn't
  // start the app a second time: "npm run dev (in E-commerce) at http://localhost:5174/".
  running: z.string().max(600).regex(/^[^\0]*$/).default(""),
  // The project's git state (an editor that runs commands sends it): not a repository yet, its branch, its remote.
  git: z.string().max(300).regex(/^[^\0]*$/).default(""),
  // Screenshots, designs or photos of an error: up to 3, made smaller by the editor first (about 1,600 px).
  images: z.array(z.object({ name: z.string().trim().max(120).default("picture"), type: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
    data: z.string().min(100).max(2_800_000).regex(/^[A-Za-z0-9+/]+={0,2}$/) })).max(3).default([]), siteId: z.string().uuid().optional(), domain: z.string().trim().max(253).optional(),
});

// Two names for the same file: equal once slashes and "./" are tidied, or one is the other with folders in front
// ("web/app/src/App.tsx" and "app/src/App.tsx"). Different file names are never the same file.
export function sameFile(a, b) {
  const tidy = (p) => String(p ?? "").replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+/g, "/").toLowerCase();
  const x = tidy(a), y = tidy(b);
  if (!x || !y || x === "snippet" || y === "snippet") return false;
  return x === y || x.endsWith("/" + y) || y.endsWith("/" + x);
}

export default async function codefixRoutes(app, { ctx }) {
  const { db, cfg, limiter, sealer } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  // Out of today's/this week's tokens, repairs or session minutes: 402, not 429 (which means "the AI is busy, try again"),
  // so the apps stop and show the message with an Upgrade button instead of retrying. upgrade: a bigger plan would help.
  const plansUrl = `${String(cfg.portalUrl || "https://royalmancloud.com").replace(/\/$/, "")}/account/codefix?tab=plans`;
  const limit = (reply, plan, error, kind) =>
    reply.code(402).send({ error, limit: kind, upgrade: !(plan?.plan === "pro" && !plan?.guest), plansUrl });
  const usedToday = async (id) => (await db.query(`SELECT count(*)::int AS n FROM codefix_uses WHERE customer_id = $1 AND repair AND created_at >= ${DAY_START}`, [id])).rows[0].n;
  // One use of today's allowance, inserted first so many clicks at once can't pass the limit; given back if the AI fails.
  const take = async (id, limit) => (await db.query(`INSERT INTO codefix_uses (customer_id) SELECT $1
    WHERE (SELECT count(*) FROM codefix_uses WHERE customer_id = $1 AND repair AND created_at >= ${DAY_START}) < $2 RETURNING id`, [id, Number(limit)])).rows[0]?.id ?? null;
  const giveBack = (useId) => db.query("DELETE FROM codefix_uses WHERE id = $1", [useId]).catch(() => {});
  // Asking for files isn't a repair, but the AI tokens it used still count.
  const notARepair = (useId) => db.query("UPDATE codefix_uses SET repair = false WHERE id = $1", [useId]).catch(() => {});

  // Tokens, like Claude Code's usage limit: each plan has AI tokens a day (in and out) and a week; the sign-up gift is
  // used once those run out. Days reset at midnight and weeks on Monday at midnight, Lagos time (UTC+1 all year).
  const tokensSince = async (id, since) => Number((await db.query(`SELECT coalesce(sum(tokens), 0)::bigint AS n FROM codefix_uses WHERE customer_id = $1 AND created_at >= ${since}`, [id])).rows[0].n);
  const tokensToday = (id) => tokensSince(id, DAY_START);
  const tokensWeek = (id) => tokensSince(id, WEEK_START);
  const resetsAt = () => { const h = 3600_000, d = 24 * h; return new Date(Math.floor((Date.now() + h) / d) * d + d - h).toISOString(); };
  const weekResetsAt = () => { const h = 3600_000, d = 24 * h, lagos = new Date(Date.now() + h); const day = (lagos.getUTCDay() + 6) % 7; // 0 = Monday
    return new Date(Math.floor(lagos.getTime() / d) * d + (7 - day) * d - h).toISOString(); };

  // Sessions, like Claude Code's usage windows: the window opens with the first message and lasts plan.windowHours;
  // inside it plan.session minutes of active use are allowed. Active time is the time from one message to the next,
  // up to 5 minutes each (so a tab left open costs nothing), plus a minute for the first.
  const GAP = 5 * 60_000;
  async function sessionState(id, plan) {
    if (!plan.session) return null;
    const W = plan.windowHours * 3600_000;
    const { rows: [c] } = await db.query("SELECT codefix_window_start AS ws FROM customers WHERE id = $1", [id]);
    const ws = c?.ws ? new Date(c.ws).getTime() : null;
    if (!ws || Date.now() >= ws + W) return { minutes: plan.session, used: 0, left: plan.session, open: false, resetsAt: null, windowHours: plan.windowHours, last: null };
    const { rows } = await db.query("SELECT created_at FROM codefix_uses WHERE customer_id = $1 AND created_at >= $2 ORDER BY created_at", [id, new Date(ws)]);
    let ms = rows.length ? 60_000 : 0;
    for (let i = 1; i < rows.length; i++) ms += Math.min(GAP, new Date(rows[i].created_at) - new Date(rows[i - 1].created_at));
    const used = Math.min(plan.session, Math.ceil(ms / 60_000));
    return { minutes: plan.session, used, left: plan.session - used, open: true, resetsAt: new Date(ws + W).toISOString(), windowHours: plan.windowHours,
      last: rows.length ? new Date(rows[rows.length - 1].created_at).getTime() : null };
  }
  const lagosTime = (iso) => new Date(iso).toLocaleTimeString("en-NG", { timeZone: "Africa/Lagos", hour: "numeric", minute: "2-digit" });
  // Before a message: opens a window when none is open; says no (with when it comes back) once the minutes are used.
  async function sessionGate(id, plan) {
    const st = await sessionState(id, plan);
    if (!st) return null;
    if (!st.open) {
      await db.query("UPDATE customers SET codefix_window_start = now() WHERE id = $1 AND (codefix_window_start IS NULL OR codefix_window_start <= now() - make_interval(secs => $2))", [id, plan.windowHours * 3600]);
      return null;
    }
    // The minutes so far plus the time since their last message (up to 5 minutes): this message must fit inside.
    const since = st.last ? Math.min(GAP, Math.max(0, Date.now() - st.last)) : 60_000;
    if (st.used + Math.ceil(since / 60_000) < st.minutes) return null;
    const paid = plan.plan === "student" || plan.plan === "pro";
    return `you've used this session's ${st.minutes} minutes of CodeFix. It comes back at ${lagosTime(st.resetsAt)}, Lagos time (${st.windowHours} hours after your session started)${paid ? "" : " — CodeFix Student and Pro give more"}`;
  }

  async function tokenState(id, plan, s) {
    const session = await sessionState(id, plan);
    const week = plan.weekly && plan.tokens != null ? { limit: Number(plan.weekly), used: await tokensWeek(id), resetsAt: weekResetsAt() } : null;
    if (plan.tokens == null) return { daily: null, used: await tokensToday(id), bonus: 0, left: null, resetsAt: resetsAt(), session, week };
    await db.query("UPDATE customers SET codefix_bonus = $2 WHERE id = $1 AND codefix_bonus IS NULL", [id, Math.max(0, Number(s.gift_tokens) || 0)]);
    const { rows: [c] } = await db.query("SELECT codefix_bonus FROM customers WHERE id = $1", [id]);
    const used = await tokensToday(id), bonus = Number(c?.codefix_bonus ?? 0), daily = Number(plan.tokens);
    const planLeft = Math.max(0, Math.min(daily - used, week ? week.limit - week.used : Infinity));
    return { daily, used, bonus, left: planLeft + bonus, resetsAt: resetsAt(), session, week, weekFull: !!week && week.used >= week.limit };
  }
  // After an answer: its tokens are recorded; whatever goes past the day's (or the week's) allowance comes off the gift.
  async function spend(id, useId, tokens, plan) {
    await db.query("UPDATE codefix_uses SET tokens = $2 WHERE id = $1", [useId, tokens]);
    if (plan.tokens == null) return;
    const overDay = Math.max(0, (await tokensToday(id)) - Number(plan.tokens));
    const overWeek = plan.weekly ? Math.max(0, (await tokensWeek(id)) - Number(plan.weekly)) : 0;
    const over = Math.min(tokens, Math.max(overDay, overWeek));
    if (over > 0) await db.query("UPDATE customers SET codefix_bonus = GREATEST(0, coalesce(codefix_bonus, 0) - $2) WHERE id = $1", [id, over]);
  }
  // The message when the tokens are used up: the week's or the day's.
  const outOfTokens = (tk, plan) => tk.weekFull
    ? `you've used this week's CodeFix allowance (${num(tk.week.limit)} tokens). It comes back on Monday at midnight, Lagos time${plan.plan === "pro" ? "" : " — or upgrade for more"}`
    : `you've used today's CodeFix allowance (${num(tk.daily)} tokens). It comes back at midnight, Lagos time${plan.plan === "pro" ? "" : ` — or upgrade: Student gives ${num(500_000)} tokens a day and Pro ${num(2_000_000)}`}`;
  const num = (x) => Number(x).toLocaleString("en");
  // Usability tests with real people (their own file).
  await studyRoutes(app, { ctx, bad, limit, take, tokenState, spend, sessionGate, outOfTokens, giveBack, notARepair, codefixPlan, codefixSettings, codefixAI, BODY });
  const ghOf = async (customerId) => {
    const { rows: [g] } = await db.query("SELECT * FROM codefix_github WHERE customer_id = $1", [customerId]);
    if (!g) throw Object.assign(new Error("connect GitHub first"), { statusCode: 400 });
    return createGithub(await sealer.open(g.token_sealed), ctx.githubFetch ?? fetch);
  };
  const chatList = async (id) => (await db.query("SELECT id, title, mode, source, updated_at FROM codefix_chats WHERE customer_id = $1 ORDER BY updated_at DESC LIMIT 40", [id])).rows
    .map((c) => ({ id: c.id, title: c.title, mode: c.mode, source: c.source, at: c.updated_at }));

  // What the Website Doctor knows about the website (their own list), or a fresh public scan of any other address.
  async function siteContext(customerId, b) {
    const { rows: [s] } = b.siteId ? await db.query("SELECT * FROM doctor_sites WHERE id = $1 AND customer_id = $2", [b.siteId, customerId])
      : await db.query("SELECT * FROM doctor_sites WHERE customer_id = $1 AND domain = $2", [customerId, String(b.domain ?? "").toLowerCase().replace(/^https?:\/\//, "").split("/")[0]]);
    if (s) {
      const { rows: [last] } = await db.query("SELECT summary FROM doctor_scans WHERE site_id = $1 AND kind = 'full' AND status = 'done' ORDER BY started_at DESC LIMIT 1", [s.id]);
      const f = last?.summary?.facts ?? {};
      const where = { cms: f.platform?.cms ?? null, cloudflare: !!f.platform?.cloudflare, hosted: !!s.hosting_site_id };
      const { rows: issues } = await db.query("SELECT code, severity, title, description, cause, advice, repair FROM doctor_issues WHERE site_id = $1 AND status = 'open' ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END LIMIT 12", [s.id]);
      return { domain: s.domain, context: { hostedWithRoyalman: !!s.hosting_site_id, status: s.status, health: s.health, platform: f.platform ?? null, ssl: f.ssl ?? null, home: f.home ?? null,
        serverErrors: f.server?.errorSamples ?? null, problems: issues.map((i) => ({ problem: i.title, severity: i.severity, found: i.description, cause: i.cause, advice: i.advice, oneClickRepair: !!i.repair, steps: guidesFor(i.code, where)[0]?.steps ?? null })) } };
    }
    const { normaliseDomain, scan } = await import("../lib/doctor/scan.js");
    const domain = normaliseDomain(b.domain);
    if (!domain) throw Object.assign(new Error("type your website address, like mybusiness.com.ng"), { statusCode: 400 });
    const run = ctx.codefixScan ?? ((d) => scan(d, { full: true, allowPrivate: false }));
    const r = await Promise.race([run(domain), new Promise((_, no) => setTimeout(() => no(Object.assign(new Error("your website took too long to answer our check — try again"), { statusCode: 504 })), 90_000))]);
    return { domain, context: { status: r.status, health: r.health, platform: r.facts?.platform ?? null, ssl: r.facts?.ssl ?? null, home: r.facts?.home ?? null,
      problems: r.issues.map((i) => ({ problem: i.title, severity: i.severity, found: i.description, cause: i.cause ?? null, advice: i.advice ?? null, steps: guidesFor(i.code, { cms: r.facts?.platform?.cms, cloudflare: r.facts?.platform?.cloudflare })[0]?.steps ?? null })) } };
  }

  // The repair itself, the same for the website, VS Code and GitHub.
  async function runFix(customer, b, source, reply, github = null, onWords = null) {
    const images = b.images ?? [];
    // VS Code 0.8.4 and older send CodeFix's own notes (CODEFIX.md) as "selected lines" when it's open with lines
    // selected, which turned every message ("host it on royalmancloud.com") into "edit these lines of CODEFIX.md". The
    // notes already come as PROJECT NOTES, so the request is read as typed, and the notes file isn't handed back (that
    // editor would pour a whole file into the selection).
    const picked = /^This is lines \d+–\d+ of ([^;\n]+); return only these lines, corrected\. ?/.exec(b.question ?? "");
    const notesPicked = !!picked && NOTES_FILE.test(picked[1].trim());
    if (notesPicked) { b.question = b.question.slice(picked[0].length); b.files = (b.files ?? []).filter((f) => !NOTES_FILE.test(f.path)); }
    const s = await codefixSettings(db);
    if (!s.on_sale) return bad(reply, 503, "CodeFix isn't open yet");
    if (!customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    if (customer.codefix_blocked) return bad(reply, 403, "CodeFix is switched off for this account — please contact support");
    const r = await limiter.take(`codefix:${customer.id}`, cfg.env === "test" ? 1000 : 6);
    if (!r.ok) return bad(reply, 429, "one moment — wait a minute before the next repair");
    const ai = await codefixAI(ctx);
    if (!ai.configured) return bad(reply, 503, "CodeFix is resting — try again later");
    const plan = await codefixPlan(db, customer.id, s);
    if (b.mode === "site" ? !b.question || (!b.siteId && !b.domain) : !b.files.length && !b.error && !b.question && !b.project && !images.length) return bad(reply, 400, b.mode === "site" ? "choose your website and say what's wrong" : "paste your code or the error message");
    if (b.files.length > plan.files) return bad(reply, 402, `your plan fixes up to ${plan.files} files at a time${plan.plan === "pro" ? "" : " — CodeFix Pro takes 20"}`);
    const cap = Math.min(plan.chars, ai.maxChars || plan.chars);
    const size = b.files.reduce((n, f) => n + f.code.length, 0) + b.error.length + b.question.length; // the file list is extra (names only)
    if (size > cap) return bad(reply, 413, `that's ${size.toLocaleString("en")} characters of code — up to ${cap.toLocaleString("en")} at a time${plan.plan === "pro" ? "" : " on your plan"}. Send only the files the error is about`);
    let chat = null, carried = [];
    if (b.chatId) {
      chat = (await db.query("SELECT * FROM codefix_chats WHERE id = $1 AND customer_id = $2", [b.chatId, customer.id])).rows[0];
      if (!chat) return bad(reply, 404, "conversation not found");
      // A full conversation carries on by itself in a new one that starts with its last turns (all the AI sees anyway).
      if (chat.messages.length >= 40) { carried = chat.messages.slice(-6); chat = null; }
    }
    const stop = await sessionGate(customer.id, plan);
    if (stop) return limit(reply, plan, stop, "session");
    const useId = await take(customer.id, plan.daily);
    if (!useId) return limit(reply, plan, `you've used today's ${plan.daily} repairs${plan.plan === "pro" ? "" : " — CodeFix Student gives 40 a day and Pro 150"}. More tomorrow`, "repairs");
    const tk = await tokenState(customer.id, plan, s);
    if (tk.left !== null && tk.left <= 0) {
      await giveBack(useId);
      return limit(reply, plan, outOfTokens(tk, plan), "tokens");
    }
    try {
      const secrets = new Map();
      const hide = (t) => redact(t, secrets).text;
      const site = b.mode === "site" ? await siteContext(customer.id, b) : null;
      const projectName = b.mode === "site" ? "" : b.projectName;
      // In Chrome they're on a website, not in one of their code projects: notes about their projects ("Vidora Forex AI")
      // made the AI talk about the wrong thing, so Chrome answers go without them.
      const memory = source === "chrome" ? [] : await memoryNotes(customer.id, projectName);
      const lessons = b.mode === "fix" || b.mode === "teach" ? await lessonsFor(`${b.error}\n${b.question}`, b.language) : [];
      // Secret files never reach the AI, even from an editor that didn't leave them out.
      const secretsLeft = b.files.filter((f) => SECRET_FILE.test(f.path)).map((f) => f.path);
      if (secretsLeft.length) b.files = b.files.filter((f) => !SECRET_FILE.test(f.path));
      const now = { mode: b.mode, language: b.language, question: hide(b.question), error: hide(b.error), files: b.files.map((f) => ({ path: f.path, code: hide(f.code) })), project: b.project, projectName, site, memory, lessons, reply: b.reply, kind: b.kind, pictures: images.length, runs: (b.features ?? []).includes("runs"), running: b.running ?? "", git: b.git ?? "", look: (b.features ?? []).includes("look"), keepsNotes: (b.features ?? []).includes("notes"), notes: hide(b.notes ?? ""), looked: hide(b.looked ?? ""), planFirst: (b.features ?? []).includes("planFirst"), checks: source === "vscode" && (b.features ?? []).includes("checks"), client: source === "chrome" ? ((b.features ?? []).includes("tasks") ? "chrome-agent" : "chrome-old") : source };
      // Earlier turns of this conversation (the last three), so "still not working" is understood.
      const history = [];
      for (const m of (chat?.messages ?? carried).slice(-6)) {
        if (m.role === "user") history.push({ role: "user", content: requestText({ ...m, pictures: 0, question: hide(m.question ?? "") + (m.pictures ? `\n(${m.pictures} picture${m.pictures > 1 ? "s" : ""} came with this message; you saw ${m.pictures > 1 ? "them" : "it"} then.)` : ""), error: hide(m.error ?? ""), files: (m.files ?? []).map((f) => ({ path: f.path, code: hide(f.code) })), mode: chat?.mode ?? b.mode, site: m.site ?? null }) });
        else history.push({ role: "assistant", content: hide(answerText(m.answer)) });
      }
      while (history.length && history[0].role !== "user") history.shift();
      // Live words for an editor that wants them: secrets are put back only once a placeholder is complete.
      let raw = "", sentTo = 0;
      const words = onWords && ((d) => {
        if (d === null) { if (raw) onWords({ reset: true }); raw = ""; sentTo = 0; return; }
        raw += d;
        const tail = /_[_A-Z0-9]*$/.exec(raw.slice(-40)); const cut = tail ? raw.length - tail[0].length : raw.length;
        if (cut > sentTo) { onWords({ text: restore(raw.slice(sentTo, cut), secrets) }); sentTo = cut; }
      });
      // Each AI call adds its tokens (the AI's own count, or about 4 characters a token if it gave none).
      let spent = 0;
      const ask = async (messages) => {
        let got = null;
        const t = await ai.run(b.mode, messages, words, { strong: plan.strong !== false, model: plan.model, onUsage: (x) => { got = x; } });
        spent += got ?? Math.ceil((messages.reduce((k, m) => k + m.content.length + (m.images?.length ?? 0) * 6000, 0) + t.length) / 4);
        return t;
      };
      // The pictures go with this message only (not with the earlier ones, so they aren't paid for again).
      const pics = images.map((i) => ({ type: i.type, data: i.data }));
      let text = await ask([...history, { role: "user", content: requestText(now), images: pics }]);
      let answer = parseAnswer(restore(text, secrets));
      if (secretsLeft.length) answer.problem = [`🔒 I didn't read ${secretsLeft.join(", ")}: ${secretsLeft.length > 1 ? "they hold" : "it holds"} passwords or keys, so ${secretsLeft.length > 1 ? "they stay" : "it stays"} on your computer.`, answer.problem].filter(Boolean).join("\n\n");
      // CodeFix wants to look something up: Google (once per message, within the daily allowance), then it answers with the results.
      // The search words come from the answer before secrets are put back, so a hidden password can never reach Google.
      const searched = [];
      const asked = answer.files.length ? [] : parseAnswer(text).search.map(safeQuery).filter(Boolean);
      if (asked.length) {
        const search = await codefixSearch(ctx);
        const n = search ? searchAllowance(customer.id, asked.length) : 0;
        for (const q of asked.slice(0, n)) { try { searched.push({ q, results: await search(q) }); } catch (e) { reply.log.warn({ err: e.message }, "codefix search failed"); } }
        onWords?.({ searched: searched.map((s) => ({ q: s.q, n: s.results.length })) });
        text = await ask([...history, { role: "user", content: `${requestText(now)}\n\n${resultsText(searched)}`, images: pics }]);
        answer = parseAnswer(restore(text, secrets));
      }
      answer.search = [];
      answer.searched = searched.map((s) => ({ q: s.q, n: s.results.length }));
      answer.remember = await remember(customer.id, answer.remember, memory, projectName);
      // Never a silent answer: asking for files still says what CodeFix is doing, and an empty reply says so.
      if (!answer.problem && answer.question) answer.problem = "Quick question before I start:";
      if (!answer.problem && !answer.fix && !answer.steps && !answer.files.length) {
        const names = answer.need.map((p) => p.split("/").pop());
        answer.problem = answer.look.length ? "Let me look around your project first, so my answer fits your code." : names.length ? `Let me look at ${names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names[0]} first, so my answer fits your code.`
          : "Sorry, I lost my words on that one. Please ask again, maybe in other words.";
      }
      // Asking for files isn't a repair: that use is given back (the editor sends the files and asks again).
      // A look around the project (LOOK) only counts when CodeFix asked for it; an editor that can't look never gets one.
      if (!(b.features ?? []).includes("look")) answer.look = [];
      // A check command (run:) only goes to an editor that runs checks itself (VS Code 0.8.4+), never Chrome or the website (it can only search, read and list).
      if (source !== "vscode" || !(b.features ?? []).includes("checks")) answer.look = answer.look.filter((x) => x.op !== "run");
      if ((answer.need.length || answer.look.length || answer.question) && !answer.files.length) await notARepair(useId);
      await spend(customer.id, useId, spent, plan);
      // Each corrected file next to what was sent: a before/after of only the changed lines.
      const sent = new Map(b.files.map((f) => [f.path, f.code]));
      const lone = b.files.length === 1 ? b.files[0] : null;
      // EDIT sections change part of a long file: they are applied here, to the file sent now or, failing that, the
      // latest version CodeFix wrote earlier in this conversation, and handed out as the whole file like any other.
      const earlier = new Map();
      for (const m of chat?.messages ?? carried) for (const f of m.role === "assistant" ? m.answer?.files ?? [] : m.files ?? []) earlier.set(f.path, f.code);
      const unapplied = [];
      for (const e of answer.edits ?? []) {
        if (answer.files.some((f) => f.path === e.path)) continue; // a whole file wins
        const path = sent.has(e.path) ? e.path : b.files.find((x) => sameFile(x.path, e.path))?.path ?? (earlier.has(e.path) ? e.path : [...earlier.keys()].find((k) => sameFile(k, e.path)));
        const base = path == null ? null : sent.get(path) ?? earlier.get(path);
        const r = base == null ? { error: "the file wasn't sent" } : applyEdits(base, e.blocks);
        if (r.error) { unapplied.push(e.path); reply.log.info({ path: e.path, why: r.error }, "codefix edit not applied"); continue; }
        answer.files.push({ path, code: r.code });
        if (!sent.has(path)) sent.set(path, base);
      }
      answer.edited = (answer.edits ?? []).filter((e) => !unapplied.includes(e.path)).map((e) => ({ path: e.path, changes: e.blocks.length }));
      delete answer.edits;
      if (notesPicked) { answer.files = answer.files.filter((f) => !NOTES_FILE.test(f.path)); answer.edited = answer.edited.filter((e) => !NOTES_FILE.test(e.path)); }
      answer.files = answer.files.slice(0, 40).map((f) => {
        // A file named like one that was sent is that file; for one pasted snippet, the one answer is that snippet. Any
        // other name is a new file, never poured into the open one (that overwrote schema.prisma with a React screen).
        const match = sent.has(f.path) ? f.path : b.files.find((s) => sameFile(s.path, f.path))?.path ?? (lone && (f.path === "snippet" || (lone.path === "snippet" && answer.files.length === 1)) ? lone.path : null);
        const before = match != null ? sent.get(match) : null;
        const path = match ?? f.path;
        const code = before != null && /\r?\n$/.test(before) && !/\n$/.test(f.code) ? f.code + (before.endsWith("\r\n") ? "\r\n" : "\n") : f.code; // keep their final newline
        return { path, code, before, isNew: before == null && !github?.shas?.[path], diff: diffHunks(lineDiff(before ?? "", code)) };
      });
      // A file the AI stopped writing halfway is never handed out to be written: CodeFix writes it again in full next.
      const cut = [...answer.files.filter((f) => looksCutOff(f.code, f.path, f.before)).map((f) => f.path), ...unapplied];
      answer.files = answer.files.filter((f) => !cut.includes(f.path)).map(({ before, ...f }) => f);
      if (cut.length) {
        answer.cut = cut;
        const short = cut.filter((p) => !unapplied.includes(p));
        answer.problem = [answer.problem,
          short.length && `My answer for ${short.join(", ")} was cut off before the end, so I didn't change ${short.length > 1 ? "those files" : "that file"}. I'll write ${short.length > 1 ? "them" : "it"} again in full.`,
          unapplied.length && `My changes to ${unapplied.join(", ")} didn't match the file exactly, so I left ${unapplied.length > 1 ? "those files" : "it"} as ${unapplied.length > 1 ? "they were" : "it was"}. That was my mistake: I'll write ${unapplied.length > 1 ? "them" : "it"} again in full.`].filter(Boolean).join("\n\n");
        if (!answer.next) answer.next = `Write ${cut.join(", ")} again in full as FILE sections (${unapplied.length ? "the last changes didn't match the file" : "the last answer was cut off before the end"})`.slice(0, 300);
      }
      // Honest about the work: files it planned but didn't write are named, and CodeFix carries on with them by itself.
      answer.missing = answer.plan.filter((p) => !answer.files.some((f) => sameFile(f.path, p.path) || f.path === p.path)).map((p) => p.path);
      // Like a developer before saying "done": every relative import in the files it wrote must lead to a real file (in
      // the project, sent, or written now). One that doesn't is said plainly and written next, instead of the customer
      // finding Vite's "Failed to resolve import … Does the file exist?". Only when the whole project list was sent.
      if (b.project && !/…and more\s*$/.test(b.project) && answer.files.length) {
        const known = [...b.project.split("\n"), ...b.files.map((f) => f.path), ...answer.files.map((f) => f.path), ...answer.plan.map((p) => p.path)];
        const broken = brokenImports(answer.files, known).slice(0, 8);
        if (broken.length) {
          answer.imports = broken;
          answer.problem = [answer.problem, `Before you run it: ${broken.map((x) => `${x.from} imports ${x.spec}, which isn't in your project yet`).join("; ")}. I'll write ${broken.length > 1 ? "them" : "it"} next.`].filter(Boolean).join("\n\n");
          for (const x of broken) if (!answer.missing.includes(x.target)) answer.missing.push(x.target);
        }
      }
      // …and must ask each file only for what it really exports (default or named), both in the files it wrote and in
      // the sent files that import a file it rewrote. A mismatch is a blank page in the browser ("does not provide an
      // export named 'App'"), so it is said plainly and fixed next, before the customer runs it.
      if (answer.files.length) {
        const latest = [...b.files.filter((f) => !answer.files.some((a) => sameFile(a.path, f.path) || a.path === f.path)), ...answer.files];
        const wrong = wrongImports(latest, answer.files.map((f) => f.path));
        if (wrong.length) {
          answer.exportsWrong = wrong;
          const say = (x) => x.name === "default" ? `${x.from} imports ${x.spec} as a default import, but ${x.target} has no default export${x.hint ? ` (${x.hint})` : ""}` : `${x.from} imports { ${x.name} } from ${x.spec}, but ${x.target} doesn't export ${x.name}${x.hint ? ` (${x.hint})` : ""}`;
          answer.problem = [answer.problem, `Before you run it: ${wrong.map(say).join("; ")}. The page would stay blank, so I'll fix ${wrong.length > 1 ? "these imports" : "that import"} next.`].filter(Boolean).join("\n\n");
          if (!answer.next && !answer.need.length && !answer.question)
            answer.next = `Fix these imports so each matches what the file really exports (default or named): ${wrong.map((x) => `${x.from} → ${x.target} ${x.name === "default" ? "default" : `{ ${x.name} }`}${x.hint ? ` (${x.hint})` : ""}`).join("; ")}`.slice(0, 300);
        }
      }
      // Only its own notes (CODEFIX.md) changed: that is no fix, so no "I'm confident in this fix" under it.
      if (answer.files.length && answer.files.every((f) => /(^|\/)CODEFIX\.md$/i.test(f.path)) && !answer.edits?.some?.((e) => !/(^|\/)CODEFIX\.md$/i.test(e.path))) { answer.confidence = null; answer.why = ""; }
      if (answer.missing.length && !answer.next && !answer.need.length && !answer.question && answer.files.length)
        answer.next = `Write the files still missing: ${answer.missing.slice(0, 8).join(", ")}`.slice(0, 300);
      // Editors that don't draw recommendations get them in the words.
      if (answer.recommend.length && !b.features.includes("recommend"))
        answer.problem = [answer.problem, `I'd also recommend:\n${answer.recommend.map((x) => `• ${x}`).join("\n")}`].filter(Boolean).join("\n\n");
      // Editors that don't draw the task list get it in the words.
      if (answer.tasks.length && !b.features.includes("tasks"))
        answer.problem = [answer.problem, `Progress (${answer.tasks.filter((t) => t.done).length} of ${answer.tasks.length} done):\n${answer.tasks.map((t) => `${t.done ? "✓" : "○"} ${t.text}`).join("\n")}`].filter(Boolean).join("\n\n");
      // Editors that can't show a question with answer buttons get it in the words.
      if (answer.question && !b.features.includes("question"))
        answer.problem = [answer.problem, answer.question.text, ...answer.question.options.map((o) => `- ${o}`)].filter(Boolean).join("\n");
      const turnUser = { role: "user", at: new Date().toISOString(), projectName: projectName || undefined, pictures: images.length || undefined, question: b.question, error: b.error, language: b.language, reply: b.reply, kind: b.kind, files: b.files.map((f) => ({ path: f.path, code: f.code.slice(0, 200_000) })), ...(site ? { site: { domain: site.domain, context: site.context } } : {}) };
      const turnAi = { role: "assistant", at: new Date().toISOString(), answer: { ...answer, files: answer.files.map(({ diff, ...f }) => f) }, by: ai.provider };
      const title = (site ? `${site.domain}: ${b.question}` : b.question || b.error.split("\n")[0] || b.files[0]?.path || "Code repair").slice(0, 80);
      // at: where this answer sits in the conversation (for "It worked" on it later).
      const at = (chat ? chat.messages.length : carried.length) + 1;
      if (chat) await db.query("UPDATE codefix_chats SET messages = messages || $2::jsonb, updated_at = now() WHERE id = $1", [chat.id, JSON.stringify([turnUser, turnAi])]);
      else chat = (await db.query("INSERT INTO codefix_chats (customer_id, mode, source, title, messages, github) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
        [customer.id, b.mode, source, title, JSON.stringify([...carried, turnUser, turnAi]), github ? JSON.stringify(github) : null])).rows[0];
      return { chatId: chat.id, at, ...(carried.length ? { continued: true } : {}), answer, by: ai.provider, tokens: spent, used: await usedToday(customer.id), daily: plan.daily, usage: await tokenState(customer.id, plan, s) };
    } catch (e) {
      await giveBack(useId);
      if (e.statusCode) return bad(reply, e.statusCode, e.message);
      reply.log.warn({ err: e.message }, "codefix failed");
      return bad(reply, 502, "CodeFix couldn't finish this one — please try again");
    }
  }
  // ---------- memory: short notes CodeFix keeps about each customer's project ----------
  const MEMORY_MAX = 120;
  // Notes about the customer in general, plus those about the project being worked on (by its folder name).
  const memoryNotes = async (customerId, project = "") => (await db.query(
    "SELECT note, project FROM codefix_memory WHERE customer_id = $1 AND (project IS NULL OR project = $2) ORDER BY (project IS NULL), created_at DESC LIMIT 40",
    [customerId, project || null])).rows.map((r) => ({ note: r.note, project: r.project }));
  async function remember(customerId, notes = [], known = [], project = "") {
    const have = new Set(known.map((n) => n.note.toLowerCase()));
    // "General: …" is about the customer in every project; the rest is about this project (when there is one).
    const parsed = notes.map((n) => { const g = /^general\s*:\s*/i.exec(n); return { note: g ? n.slice(g[0].length).trim() : n, project: g || !project ? null : project }; }).filter((n) => n.note.length >= 3);
    // Nothing that looks like a secret, an email or a phone number is kept.
    const fresh = parsed.filter((n) => !have.has(n.note.toLowerCase()) && redact(n.note).secrets.size === 0 && !/__SECRET_|@\S+\.|\+?\d[\d\s-]{8,}\d/.test(n.note));
    for (const n of fresh) await db.query("INSERT INTO codefix_memory (customer_id, note, project) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [customerId, n.note, n.project]).catch(() => {});
    if (fresh.length) await db.query("DELETE FROM codefix_memory WHERE customer_id = $1 AND id NOT IN (SELECT id FROM codefix_memory WHERE customer_id = $1 ORDER BY created_at DESC LIMIT $2)", [customerId, MEMORY_MAX]);
    return fresh.map((n) => n.note);
  }
  // ---------- shared lessons: what fixed other people's problems ----------
  // Up to 3 lessons whose words match the error and question (at least 2 words in common, or 1 for a short error).
  async function lessonsFor(text, language = "auto") {
    const words = lessonWords(text);
    if (!words.length) return [];
    const { rows } = await db.query(`SELECT problem, fix, worked, language FROM codefix_lessons
      WHERE NOT hidden AND to_tsvector('simple', problem || ' ' || fix) @@ to_tsquery('simple', $1)
      ORDER BY ts_rank(to_tsvector('simple', problem || ' ' || fix), to_tsquery('simple', $1)) * ln(worked + 2) DESC LIMIT 12`, [words.join(" | ")]).catch(() => ({ rows: [] }));
    const need = words.length >= 4 ? 2 : 1;
    return rows.filter((r) => { const have = new Set(lessonWords(`${r.problem} ${r.fix}`)); return words.filter((w) => have.has(w)).length >= need; })
      .filter((r) => !r.language || language === "auto" || r.language === language).slice(0, 3).map((r) => ({ problem: r.problem, fix: r.fix, worked: r.worked }));
  }
  // "It worked" on an answer: marked in the conversation, remembered for this customer (what fixed their error), and,
  // unless they switched sharing off, kept as a shared lesson. The lesson is written by the free AI from the question
  // and the answer only (never the files), then checked for anything private before it is kept.
  async function worked(customer, chatId, at) {
    const { rows: [chat] } = await db.query("SELECT * FROM codefix_chats WHERE id = $1 AND customer_id = $2", [chatId, customer.id]);
    if (!chat) throw Object.assign(new Error("conversation not found"), { statusCode: 404 });
    const i = at ?? chat.messages.findLastIndex((m) => m.role === "assistant");
    const m = chat.messages[i], asked = chat.messages[i - 1];
    if (m?.role !== "assistant" || asked?.role !== "user") throw Object.assign(new Error("choose an answer from CodeFix"), { statusCode: 400 });
    if (m.worked) return { ok: true, already: true };
    await db.query("UPDATE codefix_chats SET messages = jsonb_set(messages, $2::text[], 'true'::jsonb) WHERE id = $1", [chat.id, `{${i},worked}`]);
    const a = m.answer ?? {};
    if (!a.problem && !a.fix && !a.files?.length) return { ok: true, shared: false, remembered: [] };
    const hide = (t, n) => redact(String(t ?? "").slice(0, n)).text;
    const content = [asked.language && asked.language !== "auto" ? `LANGUAGE: ${asked.language}` : "", asked.error ? `ERROR:\n${hide(asked.error, 1500)}` : "",
      asked.question ? `QUESTION:\n${hide(asked.question, 1000)}` : "", `WHAT CODEFIX SAID WAS WRONG:\n${hide(a.problem, 1500)}`, a.fix ? `THE FIX:\n${hide(a.fix, 1500)}` : "",
      a.files?.length ? `FILES CHANGED: ${a.files.length}` : ""].filter(Boolean).join("\n\n");
    let lesson = null;
    try { lesson = cleanLesson(await (await codefixAI(ctx)).run("lesson", [{ role: "user", content }], null, { strong: false })); } catch (e) { ctx.log?.warn?.({ err: e.message }, "codefix lesson failed"); }
    if (!lesson) return { ok: true, shared: false, remembered: [] };
    const remembered = await remember(customer.id, [((n) => (n.length > 200 ? n.slice(0, 199) + "…" : n))(`Fixed before: ${lesson.problem} → ${lesson.fix}`)], await memoryNotes(customer.id, asked.projectName ?? ""), asked.projectName ?? "");
    const { rows: [c] } = await db.query("SELECT codefix_share FROM customers WHERE id = $1", [customer.id]);
    if (c?.codefix_share === false) return { ok: true, shared: false, remembered };
    const language = asked.language && asked.language !== "auto" && asked.language.length <= 40 ? asked.language : null;
    await db.query(`INSERT INTO codefix_lessons (customer_id, language, problem, fix) VALUES ($1,$2,$3,$4)
      ON CONFLICT (lower(problem)) DO UPDATE SET worked = codefix_lessons.worked + 1, updated_at = now()`, [customer.id, language, lesson.problem, lesson.fix]);
    return { ok: true, shared: true, remembered };
  }
  const WORKED = z.object({ at: z.number().int().min(1).max(200).optional() });
  const markWorked = async (req, reply) => {
    const b = WORKED.safeParse(req.body ?? {});
    if (!b.success || !/^[0-9a-f-]{36}$/i.test(String(req.params.id))) return bad(reply, 400, "choose an answer from CodeFix");
    const r = await limiter.take(`codefix-worked:${req.customer.id}`, cfg.env === "test" ? 1000 : 10);
    if (!r.ok) return bad(reply, 429, "thanks — wait a minute before the next one");
    try { return await worked(req.customer, req.params.id, b.data.at); } catch (e) { if (e.statusCode) return bad(reply, e.statusCode, e.message); throw e; }
  };

  const memoryList = async (customerId) => (await db.query("SELECT id, note, project, created_at FROM codefix_memory WHERE customer_id = $1 ORDER BY project NULLS FIRST, created_at DESC", [customerId])).rows.map((r) => ({ id: r.id, note: r.note, project: r.project, at: r.created_at }));

  const answerText = (a = {}) => [a.problem && `=== PROBLEM ===\n${a.problem}`, a.fix && `=== FIX ===\n${a.fix}`, ...(a.files ?? []).map((f) => `=== FILE: ${f.path} ===\n${f.code}`),
    a.steps && `=== STEPS ===\n${a.steps}`, a.test && `=== TEST ===\n${a.test}`, a.confidence && `=== CONFIDENCE ===\n${a.confidence} ${a.why ?? ""}`, a.lesson && `=== LESSON ===\n${a.lesson}`,
    a.recommend?.length && `=== RECOMMEND ===\n${a.recommend.join("\n")}`, a.tasks?.length && `=== TASKS ===\n${a.tasks.map((t) => `[${t.done ? "x" : " "}] ${t.text}`).join("\n")}`, a.next && `=== NEXT ===\n${a.next}`].filter(Boolean).join("\n");

  // ---------- public ----------
  app.get("/api/public/codefix", { config: { public: true } }, async () => {
    const s = await codefixSettings(db);
    const { rows } = await db.query("SELECT id, name, description, price_monthly, price_annual, limits FROM dev_products WHERE id IN ('codefix_student','codefix_pro') AND on_sale ORDER BY sort");
    return { onSale: !!s.on_sale, free: { daily: Number(s.free_daily), hostingDaily: Number(s.hosting_daily), tokens: Number(s.free_tokens), hostingTokens: Number(s.hosting_tokens), gift: Number(s.gift_tokens),
      session: Number(s.session_minutes) || null, paidSession: Number(s.paid_session_minutes) || null, windowHours: Number(s.window_hours) || 4 },
      plans: rows.map((x) => ({ id: x.id, name: x.name, description: x.description, monthly: Number(x.price_monthly), annual: Number(x.price_annual), limits: x.limits })) };
  });

  // Results across everyone, live: only counts. Worked out at most every 5 minutes, so a busy page doesn't read every chat each time.
  let results = null;
  app.get("/api/public/codefix/results", { config: { public: true } }, async (req, reply) => {
    if (!results || cfg.env === "test" || Date.now() - results.at > 300_000) results = { at: Date.now(), data: await codefixResults(db) };
    reply.header("cache-control", "public, max-age=300");
    return results.data;
  });

  // ---------- the website ----------
  app.get("/api/account/codefix", { config: { customer: true } }, async (req) => {
    const id = req.customer.id;
    const s = await codefixSettings(db);
    const plan = await codefixPlan(db, id, s);
    const ai = await codefixAI(ctx);
    const { rows: sites } = await db.query("SELECT id, domain FROM doctor_sites WHERE customer_id = $1 ORDER BY domain", [id]);
    const { rows: tokens } = await db.query("SELECT id, name, last4, created_at, last_used_at FROM codefix_tokens WHERE customer_id = $1 AND revoked_at IS NULL ORDER BY created_at", [id]);
    const { rows: [gh] } = await db.query("SELECT login FROM codefix_github WHERE customer_id = $1", [id]);
    const { rows: products } = await db.query("SELECT id, name, description, price_monthly, price_annual, limits, on_sale FROM dev_products WHERE id IN ('codefix_student','codefix_pro') ORDER BY sort");
    return { onSale: !!s.on_sale, ready: ai.configured, emailVerified: !!req.customer.email_verified_at, languages: LANGUAGES, designKinds: Object.entries(DESIGN_KINDS).map(([id, k]) => ({ id, label: k.label })),
      plan: { current: plan.plan, name: plan.name, paidUntil: plan.paidUntil, daily: plan.daily, files: plan.files, chars: Math.min(plan.chars, ai.maxChars || plan.chars) }, used: await usedToday(id), usage: await tokenState(id, plan, s),
      chats: await chatList(id), sites, github: gh ? { login: gh.login } : null, memory: await memoryList(id),
      share: (await db.query("SELECT codefix_share FROM customers WHERE id = $1", [id])).rows[0]?.codefix_share !== false,
      tokens: tokens.map((t) => ({ id: t.id, name: t.name, last4: t.last4, createdAt: t.created_at, lastUsedAt: t.last_used_at })),
      products: products.map((x) => ({ id: x.id, name: x.name, description: x.description, monthly: Number(x.price_monthly), annual: Number(x.price_annual), limits: x.limits, onSale: x.on_sale })) };
  });
  app.get("/api/account/codefix/chats/:id", { config: { customer: true } }, async (req, reply) => {
    const { rows: [c] } = await db.query("SELECT * FROM codefix_chats WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    if (!c) return bad(reply, 404, "conversation not found");
    // Diffs are worked out again for display (they aren't stored).
    const messages = c.messages.map((m, k) => {
      if (m.role !== "assistant") return m;
      const sent = new Map((c.messages[k - 1]?.files ?? []).map((f) => [f.path, f.code]));
      return { ...m, answer: { ...m.answer, files: (m.answer.files ?? []).map((f) => ({ ...f, diff: diffHunks(lineDiff(sent.get(f.path) ?? "", f.code)) })) } };
    });
    return { id: c.id, title: c.title, mode: c.mode, source: c.source, github: c.github, messages };
  });
  app.delete("/api/account/codefix/chats/:id", { config: { customer: true } }, async (req) => {
    await db.query("DELETE FROM codefix_chats WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => {});
    return { ok: true };
  });
  app.delete("/api/account/codefix/memory/:id", { config: { customer: true } }, async (req) => {
    await db.query("DELETE FROM codefix_memory WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => {});
    return { ok: true };
  });
  app.delete("/api/account/codefix/memory", { config: { customer: true } }, async (req) => {
    await db.query("DELETE FROM codefix_memory WHERE customer_id = $1", [req.customer.id]);
    return { ok: true };
  });
  app.post("/api/account/codefix/chats/:id/worked", { config: { customer: true } }, markWorked);
  // Sharing lessons with other CodeFix users (on unless switched off). Switching it off deletes the lessons they gave.
  app.put("/api/account/codefix/sharing", { config: { customer: true } }, async (req, reply) => {
    const share = req.body?.share;
    if (typeof share !== "boolean") return bad(reply, 400, "say on or off");
    await db.query("UPDATE customers SET codefix_share = $2 WHERE id = $1", [req.customer.id, share]);
    const removed = share ? 0 : (await db.query("DELETE FROM codefix_lessons WHERE customer_id = $1", [req.customer.id])).rowCount;
    return { ok: true, share, removed };
  });
  app.post("/api/account/codefix", { config: { customer: true }, bodyLimit: BODY }, async (req, reply) => {
    const b = ASK.safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "check what you sent: a file is too big or a field is too long");
    return runFix(req.customer, b.data, "web", reply);
  });

  // ---------- the CodeFix phone app ----------
  // The app lives on its own address (codefix.royalmancloud.com) so a phone that already has the Royalman Cloud app
  // can still install CodeFix as a separate app. Cookies don't cross addresses, so a signed-in customer gets a one-time
  // link (2 minutes, works once) that signs them in over there. It is kept as a session row whose hash no cookie can
  // ever match ("handoff:" prefix), and turned into a real session when used.
  app.post("/api/account/codefix/app-link", { config: { customer: true } }, async (req) => {
    if (!cfg.codefixUrl) return { url: "/account/codefix?app=codefix" };
    const code = crypto.randomBytes(24).toString("base64url");
    await db.query("INSERT INTO customer_sessions (token_hash, customer_id, ip, expires_at) VALUES ($1,$2,$3, now() + interval '2 minutes')", [`handoff:${sha256(code)}`, req.customer.id, req.ip]);
    return { url: `${cfg.codefixUrl}/api/codefix/app-open?c=${code}` };
  });
  app.get("/api/codefix/app-open", { config: { public: true } }, async (req, reply) => {
    const code = String(req.query?.c ?? "");
    const token = crypto.randomBytes(32).toString("base64url");
    const { rows: [s] } = code.length >= 20 && code.length <= 64 ? await db.query(
      "UPDATE customer_sessions SET token_hash = $2, ip = $3, expires_at = now() + interval '14 days' WHERE token_hash = $1 AND expires_at > now() RETURNING id",
      [`handoff:${sha256(code)}`, sha256(token), req.ip]) : { rows: [] };
    reply.header("cache-control", "no-store").header("referrer-policy", "no-referrer");
    if (!s) return reply.redirect("/login?next=" + encodeURIComponent("/account/codefix?app=codefix"), 302);
    reply.setCookie(cfg.portalCookieName, token, { httpOnly: true, secure: cfg.cookieSecure, sameSite: "lax", path: "/", maxAge: 14 * 86400 });
    return reply.redirect("/account/codefix?app=codefix", 302);
  });

  // ---------- CodeFix keys (VS Code) ----------
  app.post("/api/account/codefix/tokens", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ name: z.string().trim().min(1).max(40).default("VS Code") }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "give the key a short name");
    const { rows: [{ n }] } = await db.query("SELECT count(*)::int AS n FROM codefix_tokens WHERE customer_id = $1 AND revoked_at IS NULL", [req.customer.id]);
    if (n >= 10) return bad(reply, 400, "you have 10 keys — remove one first");
    const token = `cfx_${crypto.randomBytes(30).toString("base64").replace(/[^A-Za-z0-9]/g, "").padEnd(40, "x").slice(0, 40)}`;
    const { rows: [t] } = await db.query("INSERT INTO codefix_tokens (customer_id, name, token_hash, last4) VALUES ($1,$2,$3,$4) RETURNING id", [req.customer.id, b.data.name, sha256(token), token.slice(-4)]);
    return reply.code(201).send({ id: t.id, token }); // shown once
  });
  app.delete("/api/account/codefix/tokens/:id", { config: { customer: true } }, async (req) => {
    await db.query("UPDATE codefix_tokens SET revoked_at = now() WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => {});
    return { ok: true };
  });
  // Key routes are "public" to the cookie check; this hook (scoped to this plugin) signs them in with the CodeFix key.
  app.addHook("onRequest", async (req, reply) => {
    if (!req.routeOptions.config?.codefixKey) return;
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || "");
    if (!m || !TOKEN_RE.test(m[1])) return bad(reply, 401, "add your CodeFix key (royalmancloud.com/account/codefix → VS Code)");
    const { rows: [k] } = await db.query("SELECT t.id AS token_id, c.* FROM codefix_tokens t JOIN customers c ON c.id = t.customer_id WHERE t.token_hash = $1 AND t.revoked_at IS NULL", [sha256(m[1])]);
    if (!k) return bad(reply, 401, "this CodeFix key isn't valid (removed or mistyped)");
    if (k.status === "closed" || k.status === "suspended") return bad(reply, 403, "this account is not active — contact support");
    req.customer = k;
    db.query("UPDATE codefix_tokens SET last_used_at = now() WHERE id = $1", [k.token_id]).catch(() => {});
  });
  const key = { config: { public: true, codefixKey: true } };
  // CodeFix works the browser for the customer (Chrome), one step at a time.
  await browseRoutes(app, { ctx, key, bad, limit, take, tokenState, spend, sessionGate, outOfTokens, giveBack, notARepair, codefixPlan, codefixSettings, codefixAI });
  // CodeFix works the customer's computer (the Windows desktop app), Student and Pro only.
  await computerRoutes(app, { ctx, key, bad, limit, take, tokenState, spend, sessionGate, outOfTokens, giveBack, notARepair, codefixPlan, codefixSettings, codefixAI });
  // The account menu (who, plan, usage, links, feedback, guest passes), the same in every app.
  await accountRoutes(app, { ctx, key, bad, tokenState, codefixPlan, codefixSettings });
  app.get("/api/codefix/v1/me", key, async (req) => {
    const s = await codefixSettings(db);
    const plan = await codefixPlan(db, req.customer.id, s);
    const ai = await codefixAI(ctx);
    return { usage: await tokenState(req.customer.id, plan, s), replyLangs: REPLY_LANGS, designKinds: Object.entries(DESIGN_KINDS).map(([id, k]) => ({ id, label: k.label })), name: req.customer.name, plan: plan.name, computer: !!(plan.strong && plan.model && ai.has?.claude), daily: plan.daily, used: await usedToday(req.customer.id), files: plan.files, chars: Math.min(plan.chars, ai.maxChars || plan.chars), languages: LANGUAGES };
  });
  app.post("/api/codefix/v1/chats/:id/worked", key, markWorked);
  // Recent conversations for the editor's history button, and one conversation to carry on (its turns as sent and answered).
  app.get("/api/codefix/v1/chats", key, async (req) => ({ chats: await chatList(req.customer.id) }));
  app.get("/api/codefix/v1/chats/:id", key, async (req, reply) => {
    if (!/^[0-9a-f-]{36}$/i.test(String(req.params.id))) return bad(reply, 404, "conversation not found");
    const { rows: [c] } = await db.query("SELECT id, title, mode, source, messages FROM codefix_chats WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]);
    if (!c) return bad(reply, 404, "conversation not found");
    return { id: c.id, title: c.title, mode: c.mode, source: c.source, domain: c.messages.find((m) => m.site)?.site?.domain ?? null,
      messages: c.messages.map((m) => (m.role === "user" ? { role: "user", question: m.question ?? "", error: m.error ?? "", files: (m.files ?? []).map((f) => f.path), pictures: m.pictures ?? 0 }
        : { role: "assistant", answer: m.answer, worked: !!m.worked })) };
  });
  app.post("/api/codefix/v1/fix", { ...key, bodyLimit: BODY }, async (req, reply) => {
    const b = ASK.safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "check what you sent: a file is too big or a field is too long");
    const chrome = /royalman-codefix-chrome/.test(req.headers["user-agent"] ?? "") || req.headers["x-codefix-client"] === "chrome";
    // Website checks need a public address (the Chrome extension sends the website open in the tab).
    if (b.data.mode === "site" && !chrome) return bad(reply, 400, "website checks are on royalmancloud.com/account/codefix");
    if (!/ndjson/.test(req.headers.accept ?? "")) return runFix(req.customer, b.data, chrome ? "chrome" : "vscode", reply);
    // Live: one JSON line per piece ({ text } words as they're written, { reset } when another model starts again,
    // { searched }), then { done } with the same answer as the plain request, or { error }. A heartbeat keeps the line open.
    reply.hijack();
    const out = reply.raw;
    out.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" });
    const line = (o) => { if (!out.writableEnded) out.write(JSON.stringify(o) + "\n"); };
    let pending = "", flushAt = 0;
    const flush = () => { if (pending) { line({ text: pending }); pending = ""; } flushAt = Date.now(); };
    const beat = setInterval(() => { flush(); line({ beat: 1 }); }, 15_000);
    let failed = null;
    const fake = { code(c) { failed = { status: c }; return fake; }, send(body) { if (failed) failed.error = body?.error ?? "CodeFix couldn't answer"; return fake; }, header() { return fake; }, log: reply.log };
    try {
      const r = await runFix(req.customer, b.data, chrome ? "chrome" : "vscode", fake, null, (p) => {
        if (p.text) { pending += p.text; if (Date.now() - flushAt > 120) flush(); return; }
        flush(); line(p);
      });
      flush();
      line(failed || r === fake ? { error: failed?.error ?? "CodeFix couldn't answer", status: failed?.status ?? 500 } : { done: r });
    } catch (e) { reply.log.warn({ err: e.message }, "codefix stream failed"); line({ error: "CodeFix couldn't answer — please try again", status: 500 }); }
    finally { clearInterval(beat); out.end(); }
  });

  // ---------- GitHub ----------
  app.put("/api/account/codefix/github", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ token: z.string().trim().min(20).max(300).regex(/^[A-Za-z0-9_]+$/, "paste only the token") }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "paste the GitHub token (it starts with github_pat_ or ghp_)");
    let login;
    try { login = await createGithub(b.data.token, ctx.githubFetch ?? fetch).me(); } catch (e) { return bad(reply, 400, e.message); }
    await db.query(`INSERT INTO codefix_github (customer_id, token_sealed, login) VALUES ($1,$2,$3)
      ON CONFLICT (customer_id) DO UPDATE SET token_sealed = EXCLUDED.token_sealed, login = EXCLUDED.login, created_at = now()`, [req.customer.id, await sealer.seal(b.data.token), login]);
    return { login };
  });
  app.delete("/api/account/codefix/github", { config: { customer: true } }, async (req) => {
    await db.query("DELETE FROM codefix_github WHERE customer_id = $1", [req.customer.id]);
    return { ok: true };
  });
  app.get("/api/account/codefix/github/repos", { config: { customer: true } }, async (req, reply) => {
    try { return { repos: await (await ghOf(req.customer.id)).repos() }; } catch (e) { return bad(reply, e.statusCode ?? 400, e.message); }
  });
  app.get("/api/account/codefix/github/files", { config: { customer: true } }, async (req, reply) => {
    const q = z.object({ repo: z.string().regex(REPO_RE), branch: z.string().trim().min(1).max(200) }).safeParse(req.query ?? {});
    if (!q.success) return bad(reply, 400, "choose a repository");
    try { return { files: await (await ghOf(req.customer.id)).files(q.data.repo, q.data.branch) }; } catch (e) { return bad(reply, e.statusCode ?? 400, e.message); }
  });
  // CodeFix looks around the repository of a GitHub chat (search, read, list), like VS Code does in the open folder.
  // Read-only; the website sends the result back with the next message as `looked`.
  app.post("/api/account/codefix/chats/:id/look", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ look: z.array(z.object({ op: z.enum(["search", "read", "list"]), arg: z.string().trim().min(1).max(200) })).min(1).max(6) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "nothing to look at");
    const r = await limiter.take(`codefix-look:${req.customer.id}`, cfg.env === "test" ? 1000 : 20);
    if (!r.ok) return bad(reply, 429, "one moment — CodeFix is looking too fast");
    const { rows: [chat] } = await db.query("SELECT github FROM codefix_chats WHERE id = $1 AND customer_id = $2", [String(req.params.id), req.customer.id]).catch(() => ({ rows: [] }));
    if (!chat) return bad(reply, 404, "conversation not found");
    if (!chat.github?.repo) return bad(reply, 400, "CodeFix can look around only in a GitHub repository");
    try { return await lookInRepo(await ghOf(req.customer.id), chat.github.repo, chat.github.branch || "main", b.data.look); }
    catch (e) { return bad(reply, e.statusCode ?? 400, e.message); }
  });
  app.post("/api/account/codefix/github/fix",{ config: { customer: true } }, async (req, reply) => {
    const b = z.object({ repo: z.string().regex(REPO_RE), branch: z.string().trim().min(1).max(200), paths: z.array(z.string().trim().min(1).max(300)).min(1).max(40),
      mode: z.enum(["fix", "teach", "design"]).default("fix"), question: z.string().trim().max(4000).default(""), error: z.string().trim().max(8000).default(""), language: z.enum(LANGUAGES).default("auto"),
      features: ASK.shape.features, reply: ASK.shape.reply }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "choose the repository and the files");
    let files;
    try { const gh = await ghOf(req.customer.id); files = await Promise.all([...new Set(b.data.paths)].map((p) => gh.read(b.data.repo, b.data.branch, p))); }
    catch (e) { return bad(reply, e.statusCode ?? 400, e.message); }
    return runFix(req.customer, { mode: b.data.mode, language: b.data.language, question: b.data.question, error: b.data.error, features: b.data.features, reply: b.data.reply, files: files.map((f) => ({ path: f.path, code: f.code })) }, "github", reply,
      { repo: b.data.repo, branch: b.data.branch, shas: Object.fromEntries(files.map((f) => [f.path, f.sha])) });
  });
  // Build a whole website and put it online: CodeFix designs it (Design mode, one repair), then a NEW public repository
  // gets the files and GitHub Pages is switched on. Plain HTML/CSS/JS, so it runs on Pages without a build step.
  app.post("/api/account/codefix/github/build", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ name: z.string().trim().regex(/^[A-Za-z0-9_.-]{1,100}$/, "use letters, numbers, - _ or . for the name"), brief: z.string().trim().min(10).max(3500) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, b.error.issues[0]?.message?.startsWith("use") ? b.error.issues[0].message : "give the website a name and describe it (at least a sentence)");
    let gh;
    try { gh = await ghOf(req.customer.id); } catch (e) { return bad(reply, e.statusCode ?? 400, e.message); }
    const question = `Build a complete new website: ${b.data.brief}
It will be published on GitHub Pages, so: plain HTML, CSS and JavaScript only (no build step, no server code, nothing to install); index.html at the top and any other pages next to it (about.html, services.html, contact.html…); styles in css/style.css and script in js/main.js only if needed; every link relative; real content, no lorem ipsum; pictures as CSS or inline SVG (never link to image files that don't exist); contact through WhatsApp (https://wa.me/…), phone (tel:) and email (mailto:) links, since there is no form backend; and a README.md saying what the site is. Write every file in full.`;
    const out = await runFix(req.customer, { mode: "design", language: "HTML/CSS", question, error: "", files: [], project: "" }, "github", reply, { repo: "", branch: "main", shas: {}, build: { name: b.data.name, brief: b.data.brief.slice(0, 300) } });
    if (!out?.chatId) return out; // the error reply was already sent
    if (!out.answer.files.length) return out; // CodeFix asked something instead of building: shown in the chat
    try { return { ...out, published: await publishSite(req.customer.id, out.chatId, gh) }; }
    catch (e) {
      // The design is kept in the chat (copy, download, or "Publish to GitHub" again) even when GitHub said no.
      return reply.code(e.statusCode === 401 ? 401 : 400).send({ error: `${e.message}. Your website's files are saved in the conversation`, chatId: out.chatId });
    }
  });
  app.post("/api/account/codefix/chats/:id/publish", { config: { customer: true } }, async (req, reply) => {
    const r = await limiter.take(`codefix-pr:${req.customer.id}`, cfg.env === "test" ? 1000 : 5);
    if (!r.ok) return bad(reply, 429, "one moment — wait a minute");
    try { return { published: await publishSite(req.customer.id, req.params.id, await ghOf(req.customer.id)) }; } catch (e) { return bad(reply, e.statusCode ?? 400, e.message); }
  });
  // The website a "build" conversation made → a new repository with GitHub Pages on.
  async function publishSite(customerId, chatId, gh) {
    const { rows: [c] } = await db.query("SELECT * FROM codefix_chats WHERE id = $1 AND customer_id = $2", [chatId, customerId]).catch(() => ({ rows: [] }));
    const want = c?.github?.build;
    if (!want) throw Object.assign(new Error("this conversation isn't a new website"), { statusCode: 404 });
    const k = c.messages.map((m, i) => [m, i]).filter(([m]) => m.role === "assistant" && m.answer?.files?.length).at(-1)?.[1];
    if (k === undefined) throw Object.assign(new Error("there are no website files yet"), { statusCode: 400 });
    if (c.messages[k].published) return c.messages[k].published;
    // A retry after the repository was made but the files didn't all go in uses that same repository.
    const made = c.github.repo ? { repo: c.github.repo, branch: c.github.branch, url: `https://github.com/${c.github.repo}`, owner: c.github.repo.split("/")[0] }
      : await gh.createRepo(want.name, `Website built with Royalman CodeFix: ${want.brief}`);
    if (!c.github.repo) await db.query("UPDATE codefix_chats SET github = $2 WHERE id = $1", [c.id, JSON.stringify({ ...c.github, repo: made.repo, branch: made.branch })]);
    await gh.putFiles(made.repo, made.branch, c.messages[k].answer.files.filter((f) => !/(^|\/)\.\.(\/|$)/.test(f.path)).map((f) => ({ path: f.path.replace(/^\/+/, ""), code: f.code })), "Built with Royalman CodeFix");
    const pages = await gh.enablePages(made.repo, made.branch);
    const published = { repo: made.repo, url: made.url, pages: pages ?? `https://${made.owner}.github.io/${want.name}/`, pagesOn: !!pages };
    c.messages[k] = { ...c.messages[k], published };
    await db.query("UPDATE codefix_chats SET messages = $2, github = $3, title = $4, updated_at = now() WHERE id = $1",
      [c.id, JSON.stringify(c.messages), JSON.stringify({ ...c.github, repo: made.repo, branch: made.branch }), `New website: ${want.name}`]);
    return published;
  }
  // The fix from a GitHub conversation as a pull request (a new branch; their main branch is never touched).
  app.post("/api/account/codefix/chats/:id/pull-request", { config: { customer: true } }, async (req, reply) => {
    const { rows: [c] } = await db.query("SELECT * FROM codefix_chats WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    if (!c?.github) return bad(reply, 404, "this conversation isn't about a GitHub repository");
    const k = c.messages.map((m, i) => [m, i]).filter(([m]) => m.role === "assistant" && m.answer?.files?.length).at(-1)?.[1];
    if (k === undefined) return bad(reply, 400, "there's no fixed file to send yet");
    const a = c.messages[k];
    if (a.pr) return { url: a.pr.url, number: a.pr.number };
    if (a.published) return bad(reply, 400, "this website is already on GitHub");
    const r = await limiter.take(`codefix-pr:${req.customer.id}`, cfg.env === "test" ? 1000 : 5);
    if (!r.ok) return bad(reply, 429, "one moment — wait a minute");
    try {
      const pr = await (await ghOf(req.customer.id)).pullRequest(c.github.repo, c.github.branch, a.answer.files, {
        title: `CodeFix: ${c.title}`.slice(0, 120), shas: c.github.shas ?? {},
        body: `${a.answer.problem ?? ""}\n\n**What changed**\n${a.answer.fix ?? ""}\n\n**How to test**\n${a.answer.test ?? ""}\n\n_Made by Royalman CodeFix. Please review before merging._`.slice(0, 60_000) });
      c.messages[k] = { ...a, pr };
      await db.query("UPDATE codefix_chats SET messages = $2, updated_at = now() WHERE id = $1", [c.id, JSON.stringify(c.messages)]);
      return { url: pr.url, number: pr.number };
    } catch (e) { return bad(reply, e.statusCode ?? 400, e.message); }
  });
}
