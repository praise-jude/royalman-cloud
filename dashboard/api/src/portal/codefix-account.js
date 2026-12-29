// The CodeFix account menu, the same in every place CodeFix runs (the website, VS Code, Chrome and the Windows app):
// who is signed in, the plan, usage and when it resets, the links (help, plans, apps, keys), Send feedback and
// guest passes. A guest pass: a customer on a paid plan shares a link; a friend who opens it gets CodeFix Pro for a
// few days, once per person (their email must be confirmed). Unused passes can be cancelled.
import crypto from "node:crypto";
import { z } from "zod";

export const GUEST = { perMonth: 3, days: 7 };
const FEEDBACK = z.object({
  message: z.string().trim().min(3, "write a few words").max(2000),
  kind: z.enum(["idea", "problem", "praise"]).default("idea"),
  source: z.enum(["web", "vscode", "chrome", "windows"]).default("web"),
  version: z.string().trim().max(20).regex(/^[\w.+-]*$/).optional().default(""),
});
const CODE = /^[A-Za-z0-9_-]{6,16}$/;

export default async function accountRoutes(app, { ctx, key, bad, tokenState, codefixPlan, codefixSettings }) {
  const { db, cfg, limiter } = ctx;
  const base = String(cfg.portalUrl).replace(/\/$/, "");
  const links = {
    help: `${base}/codefix`, support: `${base}/support-centre`, plans: `${base}/account/codefix?tab=plans`, keys: `${base}/account/codefix?tab=vscode`,
    account: `${base}/account/codefix`, guestPasses: `${base}/account/codefix?tab=guests`,
    apps: {
      web: `${base}/account/codefix`,
      vscode: "https://marketplace.visualstudio.com/items?itemName=royalmancloud.royalman-codefix",
      chrome: "https://chromewebstore.google.com/detail/royalman-codefix/bomhjlgchmmhhnegglglohmijgepoaih",
      windows: "https://github.com/praise-jude/royalman-cloud/releases/download/codefix-desktop-v0.2.1/Royalman-CodeFix-Setup-0.2.1.exe",
    },
  };
  const paying = (plan) => (plan.plan === "pro" || plan.plan === "student") && !plan.guest;
  const sinceMonth = "now() - interval '30 days'";

  async function passes(customerId) {
    const { rows } = await db.query(`SELECT code, created_at, redeemed_at, trial_until FROM codefix_guest_passes WHERE owner_id = $1 ORDER BY created_at DESC LIMIT 30`, [customerId]);
    const { rows: [n] } = await db.query(`SELECT count(*)::int AS n FROM codefix_guest_passes WHERE owner_id = $1 AND created_at > ${sinceMonth}`, [customerId]);
    return { rows, made: n.n };
  }
  async function account(customer) {
    const s = await codefixSettings(db);
    const plan = await codefixPlan(db, customer.id, s);
    const p = await passes(customer.id), can = paying(plan);
    return {
      email: customer.email, name: customer.name, plan: { id: plan.plan, name: plan.name, paidUntil: plan.paidUntil, guest: !!plan.guest, daily: plan.daily },
      usage: await tokenState(customer.id, plan, s), links,
      guestPasses: { canShare: can, perMonth: GUEST.perMonth, days: GUEST.days, left: can ? Math.max(0, GUEST.perMonth - p.made) : 0,
        why: can ? "" : "Guest passes come with CodeFix Student and Pro.",
        passes: p.rows.map((r) => ({ code: r.code, url: `${base}/codefix/guest/${r.code}`, createdAt: r.created_at, used: !!r.redeemed_at, usedAt: r.redeemed_at })) },
    };
  }
  async function feedback(req, reply, customer) {
    const b = FEEDBACK.safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, b.error.issues[0]?.message ?? "check what you wrote");
    const r = await limiter.take(`codefix-feedback:${customer.id}`, cfg.env === "test" ? 1000 : 5);
    if (!r.ok) return bad(reply, 429, "thanks — that's a lot of feedback in a short time; please try again later");
    await db.query("INSERT INTO codefix_feedback (customer_id, source, version, kind, message) VALUES ($1,$2,$3,$4,$5)", [customer.id, b.data.source, b.data.version || null, b.data.kind, b.data.message]);
    const icon = { idea: "💡", problem: "🐞", praise: "🎉" }[b.data.kind];
    ctx.automation?.notify?.(`${icon} CodeFix feedback (${b.data.source}${b.data.version ? " " + b.data.version : ""}) from ${customer.name || "a customer"}: ${b.data.message.slice(0, 400)}\nAdmin → CodeFix → Feedback`)?.catch?.(() => {});
    return { ok: true };
  }
  async function makePass(reply, customer) {
    const plan = await codefixPlan(db, customer.id);
    if (!paying(plan)) return bad(reply, 403, "guest passes come with CodeFix Student and Pro");
    const { made } = await passes(customer.id);
    if (made >= GUEST.perMonth) return bad(reply, 409, `you've shared ${GUEST.perMonth} guest passes in the last 30 days — more open up as the days pass`);
    const code = crypto.randomBytes(6).toString("base64url");
    await db.query("INSERT INTO codefix_guest_passes (code, owner_id) VALUES ($1, $2)", [code, customer.id]);
    return { code, url: `${base}/codefix/guest/${code}`, days: GUEST.days };
  }
  async function cancelPass(req, reply, customer) {
    if (!CODE.test(String(req.params.code))) return bad(reply, 404, "guest pass not found");
    const { rowCount } = await db.query("DELETE FROM codefix_guest_passes WHERE code = $1 AND owner_id = $2 AND redeemed_by IS NULL", [req.params.code, customer.id]);
    if (!rowCount) return bad(reply, 404, "that pass was already used or isn't yours");
    return { ok: true };
  }

  // The editors and the Windows app (CodeFix key).
  app.get("/api/codefix/v1/account", key, async (req) => account(req.customer));
  app.post("/api/codefix/v1/feedback", key, async (req, reply) => feedback(req, reply, req.customer));
  app.post("/api/codefix/v1/guest-passes", key, async (req, reply) => makePass(reply, req.customer));
  app.delete("/api/codefix/v1/guest-passes/:code", key, async (req, reply) => cancelPass(req, reply, req.customer));
  // The website (signed in).
  const web = { config: { customer: true } };
  app.get("/api/account/codefix/account", web, async (req) => account(req.customer));
  app.post("/api/account/codefix/feedback", web, async (req, reply) => feedback(req, reply, req.customer));
  app.post("/api/account/codefix/guest-passes", web, async (req, reply) => makePass(reply, req.customer));
  app.delete("/api/account/codefix/guest-passes/:code", web, async (req, reply) => cancelPass(req, reply, req.customer));

  // A guest pass link: who shared it and for how long (no account needed to look), then taking it (signed in).
  app.get("/api/public/codefix/guest/:code", { config: { public: true } }, async (req, reply) => {
    if (!CODE.test(String(req.params.code))) return bad(reply, 404, "this guest pass link isn't right");
    const { rows: [g] } = await db.query("SELECT g.redeemed_at, c.name FROM codefix_guest_passes g JOIN customers c ON c.id = g.owner_id WHERE g.code = $1", [req.params.code]);
    if (!g) return bad(reply, 404, "this guest pass doesn't exist or was cancelled");
    return { from: String(g.name ?? "").trim().split(/\s+/)[0] || "A CodeFix user", days: GUEST.days, used: !!g.redeemed_at };
  });
  app.post("/api/account/codefix/guest/:code", web, async (req, reply) => {
    const c = req.customer;
    if (!CODE.test(String(req.params.code))) return bad(reply, 404, "this guest pass link isn't right");
    if (!c.email_verified_at) return bad(reply, 403, "confirm your account email first (check your inbox), then open the link again");
    const { rows: [g] } = await db.query("SELECT owner_id, redeemed_by FROM codefix_guest_passes WHERE code = $1", [req.params.code]);
    if (!g) return bad(reply, 404, "this guest pass doesn't exist or was cancelled");
    if (g.owner_id === c.id) return bad(reply, 409, "this is your own guest pass — send the link to a friend");
    if (g.redeemed_by) return bad(reply, 409, g.redeemed_by === c.id ? "you already have this guest pass" : "someone has already used this guest pass");
    const { rows: [had] } = await db.query("SELECT 1 FROM codefix_guest_passes WHERE redeemed_by = $1 LIMIT 1", [c.id]);
    if (had) return bad(reply, 409, "a guest pass can be used once per person, and you've had one");
    const plan = await codefixPlan(db, c.id);
    if (paying(plan)) return bad(reply, 409, `you're already on ${plan.name}`);
    const { rows: [ok] } = await db.query(`UPDATE codefix_guest_passes SET redeemed_by = $2, redeemed_at = now(), trial_until = now() + make_interval(days => $3)
      WHERE code = $1 AND redeemed_by IS NULL RETURNING trial_until`, [req.params.code, c.id, GUEST.days]);
    if (!ok) return bad(reply, 409, "someone has already used this guest pass");
    return { ok: true, plan: "CodeFix Pro · guest pass", until: ok.trial_until };
  });
}
