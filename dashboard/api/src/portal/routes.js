// Public portal API: catalogue + domain search (public), customer accounts, orders, invoices, payments,
// domains, hosting services, support tickets. Every /api/account/* query is scoped to req.customer.id.
import { z } from "zod";
import { attachReferrer } from "../lib/referrals.js";
import { findDiscount } from "../lib/discounts.js";
import { burnPasswordCheck, hashPassword, newTotpSecret, otpauthUrl, randomToken, sha256, verifyPassword, verifyTotp } from "../lib/crypto.js";
import { isDomainItem, parseDomain, promoActive } from "../lib/billing.js";
import { receiptData, receiptPdf } from "../lib/receipts.js";
import { sendWelcome } from "../lib/customer-emails.js";
import { welcomeOffer } from "../lib/welcome-offer.js";
import { sendConfirmationLink } from "../lib/confirm-email.js";
import { balance as walletBalance, payOrderFromWallet } from "../lib/wallet.js";

const email = z.string().email().max(200).transform((s) => s.toLowerCase());
const password = z.string().min(10, "at least 10 characters").max(200);
const LOCK_AFTER = 8;

function publicCustomer(c) {
  return { id: c.id, email: c.email, name: c.name, phone: c.phone, company: c.company, country: c.country, emailVerified: !!c.email_verified_at, totpEnabled: c.totp_enabled, status: c.status, emailNews: c.email_news !== false, ownerFree: c.owner_free === true };
}

export default async function portalRoutes(app, { ctx }) {
  const { db, cfg, billing, limiter, sealer } = ctx;
  const failures = new Map();

  // "Keep me signed in" off: the cookie ends with the browser session and the server session after 12 hours.
  const setCookie = (reply, token, remember = true) => reply.setCookie(cfg.portalCookieName, token, { httpOnly: true, secure: cfg.cookieSecure, sameSite: "lax", path: "/", ...(remember ? { maxAge: 14 * 86400 } : {}) });
  const limit = async (req, reply, key, perMin) => {
    const r = await limiter.take(`${key}:${req.ip}`, cfg.env === "test" ? perMin * 100 : perMin);
    if (!r.ok) { reply.code(429).header("retry-after", String(r.retryAfterSec)).send({ error: "too many requests, slow down" }); return false; }
    return true;
  };
  async function startSession(reply, c, ip, mfaPending = false, remember = true) {
    const token = randomToken();
    await db.query(`INSERT INTO customer_sessions (token_hash, customer_id, ip, expires_at) VALUES ($1,$2,$3, now() + interval '${remember ? "14 days" : "12 hours"}')`, [sha256((mfaPending ? "mfa:" : "") + token), c.id, ip]);
    setCookie(reply, (mfaPending ? "mfa:" : "") + token, remember);
  }
  async function issueToken(customerId, kind, hours) {
    const t = randomToken();
    await db.query("INSERT INTO customer_tokens (customer_id, kind, token_hash, expires_at) VALUES ($1,$2,$3, now() + make_interval(hours => $4))", [customerId, kind, sha256(t), hours]);
    return t;
  }

  // ---------------- public ----------------
  app.get("/api/public/catalog", { config: { public: true } }, async () => {
    const { rows: tlds } = await db.query(
      `SELECT e.tld, e.min_years, e.max_years, e.transfer_supported, e.requirements, p.retail_register, p.retail_renew, p.retail_transfer, p.promo_register, p.promo_ends_at, p.tax_pct
       FROM domain_extensions e JOIN domain_prices p ON p.tld = e.tld WHERE e.enabled ORDER BY e.sort, e.tld`);
    const { rows: plans } = await db.query("SELECT id, name, description, sites, storage_gb, ram_mb, cpu, bandwidth_gb, backups, features, price_monthly, price_annual FROM hosting_plans WHERE active ORDER BY sort");
    return {
      tlds: tlds.map((t) => ({ tld: t.tld, register: Number(t.retail_register), renew: Number(t.retail_renew), transfer: Number(t.retail_transfer), promo: promoActive(t) ? Number(t.promo_register) : null, promoEndsAt: promoActive(t) ? t.promo_ends_at : null, taxPct: Number(t.tax_pct), years: [t.min_years, t.max_years], transfer_supported: t.transfer_supported, requirements: t.requirements })),
      plans: plans.map((p) => ({ ...p, price_monthly: Number(p.price_monthly), price_annual: Number(p.price_annual) })),
      currency: "NGN",
      testMode: ctx.payments ? ctx.payments.testMode : null,
      // Ordering is open only with live payments AND a live registrar; until then the site says "launching soon".
      preLaunch: !ctx.payments || ctx.payments.testMode || cfg.registrar.mode !== "live" || cfg.registrar.purchasesOff,
      // Hosting is sold only after provisioning is verified on a real server (settings.hosting_sales_open).
      hostingOpen: (await db.query("SELECT value FROM settings WHERE key = 'hosting_sales_open'")).rows[0]?.value === true,
    };
  });

  // Availability always comes from the registrar; nothing is shown as available without a provider check.
  // Business-in-a-box (lib/business-box.js): the parts and today's prices for the bundle page.
  app.get("/api/public/business-box", { config: { public: true } }, async () => (await import("../lib/business-box.js")).boxSummary(db));

  app.get("/api/public/domains/search", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "search", 30))) return;
    const q = String(req.query.q || "").trim().toLowerCase();
    const { rows: tlds } = await db.query("SELECT e.tld, p.* FROM domain_extensions e JOIN domain_prices p ON p.tld = e.tld WHERE e.enabled ORDER BY e.sort");
    if (!tlds.length) return reply.code(503).send({ error: "domain sales are not open yet" });
    const parsed = parseDomain(q);
    const label = parsed ? parsed.label : q.replace(/[^a-z0-9-]/g, "").replace(/^-+|-+$/g, "");
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return reply.code(400).send({ error: "use letters, numbers and hyphens (not at the start or end)" });
    const wanted = parsed && tlds.some((t) => t.tld === parsed.tld) ? [parsed.tld, ...tlds.map((t) => t.tld).filter((t) => t !== parsed.tld)] : tlds.map((t) => t.tld);
    if (parsed && !tlds.some((t) => t.tld === parsed.tld)) reply.header("x-note", `.${parsed.tld} is not offered`);
    if (!ctx.registrar) return reply.code(503).send({ error: "domain search is temporarily unavailable" });
    let results;
    try { results = await ctx.registrar.check(label, wanted.slice(0, 8)); }
    catch { return reply.code(503).send({ error: "the registrar didn't answer — please try again in a minute" }); }
    const price = Object.fromEntries(tlds.map((t) => [t.tld, t]));
    return {
      query: q, unsupported: parsed && !price[parsed.tld] ? parsed.tld : null,
      results: results.map((r) => {
        const p = price[r.domain.slice(label.length + 1)];
        return { domain: r.domain, available: r.available, status: r.available ? "available" : r.status === "unknown" ? "unknown" : "taken",
          register: promoActive(p) ? Number(p.promo_register) : Number(p.retail_register), regularRegister: Number(p.retail_register), renew: Number(p.retail_renew), promo: promoActive(p) };
      }),
      checkedAt: new Date().toISOString(),
    };
  });

  app.get("/api/public/status", { config: { public: true } }, async () => {
    const dbOk = await db.query("SELECT 1").then(() => true, () => false);
    const { rows: [jobs] } = await db.query("SELECT count(*) FILTER (WHERE status = 'uncertain')::int AS uncertain, count(*) FILTER (WHERE status = 'queued' AND next_run_at < now() - interval '15 minutes')::int AS stuck FROM provisioning_jobs WHERE kind <> 'hosting'");
    const notice = (await db.query("SELECT value FROM settings WHERE key = 'status_notice'")).rows[0]?.value ?? null;
    return {
      updatedAt: new Date().toISOString(), notice,
      components: [
        { name: "Website & customer panel", status: dbOk ? "operational" : "outage" },
        { name: "Domain registration", status: !ctx.registrar ? "unavailable" : jobs.uncertain || jobs.stuck ? "degraded" : "operational" },
        { name: "Payments (Korapay)", status: ctx.payments ? "operational" : "unavailable" },
        { name: "Hosting", status: "operational" },
      ],
    };
  });

  app.post("/api/public/contact", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "contact", 3))) return;
    const b = z.object({ name: z.string().min(2).max(100), email, topic: z.enum(["sales", "support", "billing", "abuse", "other"]), message: z.string().min(10).max(5000) }).parse(req.body);
    await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('contact', $1, $2, 'staff')", [`[${b.topic}] ${b.name} <${b.email}>`, b.message]);
    gotYourMessage(b.email, b.name, "your message");
    return { ok: true };
  });

  // ---------------- account: auth ----------------
  app.post("/api/account/register", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "register", 5))) return;
    const b = z.object({ email, password, name: z.string().min(2).max(100), phone: z.string().max(30).optional(), acceptTerms: z.literal(true, { message: "you must accept the terms" }), agency: z.string().max(40).optional(), ref: z.string().max(12).optional() }).parse(req.body);
    const { rows: [ex] } = await db.query("SELECT * FROM customers WHERE email = $1", [b.email]);
    if (ex?.password_hash) return reply.code(409).send({ error: "an account with this email exists — sign in or reset your password" });
    const hash = await hashPassword(b.password);
    const { rows: [c] } = ex
      ? await db.query("UPDATE customers SET password_hash = $2, name = $3, phone = COALESCE($4, phone) WHERE id = $1 RETURNING *", [ex.id, hash, b.name, b.phone ?? null])
      : await db.query("INSERT INTO customers (email, name, password_hash, phone) VALUES ($1,$2,$3,$4) RETURNING *", [b.email, b.name, hash, b.phone ?? null]);
    // Signed up through an agency's page (royalmancloud.com/a/<slug>): the client is the agency's (new accounts only).
    if (b.agency && !ex) {
      const { rows: [ag] } = await db.query("SELECT id FROM agencies WHERE slug = $1 AND status = 'active' AND customer_id <> $2", [b.agency.toLowerCase(), c.id]);
      if (ag) await db.query("UPDATE customers SET agency_id = $2 WHERE id = $1", [c.id, ag.id]);
    }
    // Came through a friend's referral link (lib/referrals.js): remembered for the reward on their first order.
    if (b.ref && !ex) await attachReferrer(db, c.id, b.ref).catch(() => false);
    // Without an email provider (local development only) the address is treated as verified so testing works.
    if (!ctx.mailer.configured && cfg.env !== "production") await db.query("UPDATE customers SET email_verified_at = now() WHERE id = $1", [c.id]);
    else {
      const t = await issueToken(c.id, "verify_email", 48);
      await billing.notify(c.id, "verify_email", "Confirm your email for Royalman Cloud", `Welcome, ${c.name}! Confirm your email: ${cfg.portalUrl}/verify-email?token=${t}`, `verify:${c.id}:${Date.now()}`);
    }
    await billing.notify(c.id, "welcome", "Welcome to Royalman Cloud", "Your account is ready. You can search and register domains, buy hosting and manage everything from your account.", `welcome:${c.id}`);
    await startSession(reply, c, req.ip);
    return reply.code(201).send({ customer: publicCustomer({ ...c, email_verified_at: !ctx.mailer.configured && cfg.env !== "production" ? new Date() : null }) });
  });

  app.post("/api/account/verify-email", { config: { public: true } }, async (req, reply) => {
    const { token } = z.object({ token: z.string().min(20).max(100) }).parse(req.body);
    const { rows: [t] } = await db.query("UPDATE customer_tokens SET used_at = now() WHERE token_hash = $1 AND kind = 'verify_email' AND used_at IS NULL AND expires_at > now() RETURNING customer_id", [sha256(token)]);
    if (!t) return reply.code(400).send({ error: "link expired or already used" });
    await db.query("UPDATE customers SET email_verified_at = now() WHERE id = $1", [t.customer_id]);
    await sendWelcome(ctx, t.customer_id).catch(() => {});
    return { ok: true };
  });

  // "Send me a new link" on My account, for a customer whose email isn't confirmed yet.
  app.post("/api/account/resend-confirmation", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "resend-confirm", 5))) return;
    const r = await sendConfirmationLink(ctx, req.customer.id);
    if (r === "confirmed") return reply.code(400).send({ error: "your email is already confirmed" });
    if (r === "recent") return reply.code(429).send({ error: "we sent a link less than an hour ago. Check your inbox and spam folder" });
    if (r !== "sent") return reply.code(400).send({ error: "couldn't send a link for this account. Please contact support" });
    return { ok: true };
  });

  app.post("/api/account/login", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "login", 10))) return;
    const b = z.object({ email, password: z.string().min(1).max(200), remember: z.boolean().default(true) }).parse(req.body);
    const key = `${req.ip}|${b.email}`;
    const f = failures.get(key);
    if (f && f.n >= LOCK_AFTER && Date.now() - f.first < 15 * 60000) return reply.code(429).send({ error: "too many attempts — try again in 15 minutes or reset your password" });
    const { rows: [c] } = await db.query("SELECT * FROM customers WHERE email = $1", [b.email]);
    const ok = c?.password_hash && c.status !== "closed" ? await verifyPassword(c.password_hash, b.password) : (await burnPasswordCheck(b.password), false);
    if (!ok) { const cur = f && Date.now() - f.first < 15 * 60000 ? f : { n: 0, first: Date.now() }; cur.n++; failures.set(key, cur); return reply.code(401).send({ error: "wrong email or password" }); }
    failures.delete(key);
    await db.query("UPDATE customers SET last_login_at = now() WHERE id = $1", [c.id]);
    await startSession(reply, c, req.ip, c.totp_enabled, b.remember);
    return { customer: publicCustomer(c), mfa: c.totp_enabled ? "required" : "ok" };
  });

  app.post("/api/account/login/totp", { config: { public: true } }, async (req, reply) => {
    const raw = req.cookies[cfg.portalCookieName] || "";
    const { code, remember } = z.object({ code: z.string().regex(/^\d{6}$/), remember: z.boolean().default(true) }).parse(req.body);
    if (!raw.startsWith("mfa:")) return reply.code(400).send({ error: "no pending sign-in" });
    const { rows: [s] } = await db.query("SELECT s.id, c.* FROM customer_sessions s JOIN customers c ON c.id = s.customer_id WHERE s.token_hash = $1 AND s.expires_at > now()", [sha256(raw)]);
    if (!s || verifyTotp(await sealer.open(s.totp_secret_enc), code) === null) return reply.code(401).send({ error: "invalid code" });
    await db.query("DELETE FROM customer_sessions WHERE token_hash = $1", [sha256(raw)]);
    await startSession(reply, s, req.ip, false, remember);
    return { ok: true };
  });

  app.post("/api/account/password/forgot", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "forgot", 3))) return;
    const { email: e } = z.object({ email }).parse(req.body);
    const { rows: [c] } = await db.query("SELECT id FROM customers WHERE email = $1 AND password_hash IS NOT NULL", [e]);
    if (c) {
      const t = await issueToken(c.id, "reset_password", 1);
      await billing.notify(c.id, "reset_password", "Reset your Royalman Cloud password", `Reset link (valid 1 hour): ${cfg.portalUrl}/reset-password?token=${t}\nIf you didn't ask for this, ignore this email.`, null);
    }
    return { ok: true, note: "If that email has an account, a reset link is on its way." }; // same answer either way
  });

  app.post("/api/account/password/reset", { config: { public: true } }, async (req, reply) => {
    const b = z.object({ token: z.string().min(20).max(100), password }).parse(req.body);
    const { rows: [t] } = await db.query("UPDATE customer_tokens SET used_at = now() WHERE token_hash = $1 AND kind = 'reset_password' AND used_at IS NULL AND expires_at > now() RETURNING customer_id", [sha256(b.token)]);
    if (!t) return reply.code(400).send({ error: "link expired or already used" });
    await db.query("UPDATE customers SET password_hash = $2 WHERE id = $1", [t.customer_id, await hashPassword(b.password)]);
    await db.query("DELETE FROM customer_sessions WHERE customer_id = $1", [t.customer_id]);
    return { ok: true };
  });

  app.post("/api/account/logout", { config: { customer: true } }, async (req, reply) => {
    await db.query("DELETE FROM customer_sessions WHERE id = $1", [req.sessionId]);
    reply.clearCookie(cfg.portalCookieName, { path: "/" });
    return { ok: true };
  });

  app.get("/api/account/me", { config: { customer: true } }, async (req) => ({ customer: publicCustomer(req.customer) }));

  app.patch("/api/account/profile", { config: { customer: true } }, async (req) => {
    const b = z.object({ name: z.string().min(2).max(100).optional(), phone: z.string().max(30).optional(), company: z.string().max(120).optional(),
      address: z.object({ line1: z.string().max(200), city: z.string().max(80), state: z.string().max(80), zip: z.string().max(20).optional() }).optional() }).parse(req.body);
    const { rows: [c] } = await db.query("UPDATE customers SET name = COALESCE($2,name), phone = COALESCE($3,phone), company = COALESCE($4,company), address = COALESCE($5,address) WHERE id = $1 RETURNING *",
      [req.customer.id, b.name ?? null, b.phone ?? null, b.company ?? null, b.address ? JSON.stringify(b.address) : null]);
    return { customer: publicCustomer(c) };
  });

  app.post("/api/account/password", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ current: z.string(), next: password }).parse(req.body);
    if (!(await verifyPassword(req.customer.password_hash, b.current))) return reply.code(401).send({ error: "current password is wrong" });
    await db.query("UPDATE customers SET password_hash = $2 WHERE id = $1", [req.customer.id, await hashPassword(b.next)]);
    await db.query("DELETE FROM customer_sessions WHERE customer_id = $1 AND id <> $2", [req.customer.id, req.sessionId]);
    return { ok: true };
  });

  app.post("/api/account/totp/setup", { config: { customer: true } }, async (req, reply) => {
    if (req.customer.totp_enabled) return reply.code(409).send({ error: "already on" });
    const secret = newTotpSecret();
    await db.query("UPDATE customers SET totp_secret_enc = $2 WHERE id = $1", [req.customer.id, await sealer.seal(secret)]);
    return { secret, otpauthUrl: otpauthUrl(secret, req.customer.email, "Royalman Cloud (customer)") };
  });
  app.post("/api/account/totp/enable", { config: { customer: true } }, async (req, reply) => {
    const { code } = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    if (!req.customer.totp_secret_enc || verifyTotp(await sealer.open(req.customer.totp_secret_enc), code) === null) return reply.code(401).send({ error: "invalid code" });
    await db.query("UPDATE customers SET totp_enabled = true WHERE id = $1", [req.customer.id]);
    return { ok: true };
  });
  app.post("/api/account/totp/disable", { config: { customer: true } }, async (req, reply) => {
    const { code } = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    if (!req.customer.totp_enabled || verifyTotp(await sealer.open(req.customer.totp_secret_enc), code) === null) return reply.code(401).send({ error: "invalid code" });
    await db.query("UPDATE customers SET totp_enabled = false, totp_secret_enc = NULL WHERE id = $1", [req.customer.id]);
    return { ok: true };
  });

  // ---------------- account: data (always scoped to req.customer.id) ----------------
  app.get("/api/account/overview", { config: { customer: true } }, async (req) => {
    const id = req.customer.id;
    const { rows: [k] } = await db.query(`SELECT
      (SELECT count(*) FROM customer_domains WHERE customer_id = $1 AND status IN ('active','renewal_due'))::int AS domains,
      (SELECT count(*) FROM hosting_services WHERE customer_id = $1 AND status NOT IN ('terminated'))::int AS hosting,
      (SELECT count(*) FROM invoices WHERE customer_id = $1 AND status = 'pending' AND order_id IS NOT NULL)::int AS unpaid,
      (SELECT count(*) FROM support_tickets WHERE customer_id = $1 AND status <> 'closed')::int AS tickets`, [id]);
    const { rows: renewals } = await db.query("SELECT name, expires_at, status FROM customer_domains WHERE customer_id = $1 AND expires_at < now() + interval '60 days' AND status IN ('active','renewal_due','expired') ORDER BY expires_at LIMIT 5", [id]);
    const { rows: recent } = await db.query("SELECT id, number, status, total, created_at FROM orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 5", [id]);
    const { rows: [contact] } = await db.query("SELECT id FROM domain_contacts WHERE customer_id = $1 LIMIT 1", [id]);
    return { ...k, renewals, recentOrders: recent, hasContact: !!contact, emailVerified: !!req.customer.email_verified_at };
  });

  app.get("/api/account/contacts", { config: { customer: true } }, async (req) =>
    (await db.query("SELECT id, name, email, phone, company, address, is_default FROM domain_contacts WHERE customer_id = $1 ORDER BY is_default DESC, created_at", [req.customer.id])).rows);

  // Registrant contact. Registries require accurate details (NiRA for .ng); they're shared with the registrar only.
  app.post("/api/account/contacts", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ name: z.string().min(2).max(100), email, phone: z.string().regex(/^\+?[\d\s()-]{7,20}$/, "phone number"), company: z.string().max(120).optional(),
      address: z.object({ line1: z.string().min(3).max(200), city: z.string().min(2).max(80), state: z.string().min(2).max(80), zip: z.string().max(20).optional(), country: z.string().length(2).default("NG") }) }).parse(req.body);
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM domain_contacts WHERE customer_id = $1", [req.customer.id]);
    if (n.n >= 10) return reply.code(400).send({ error: "contact limit reached" });
    const { rows: [c] } = await db.query("INSERT INTO domain_contacts (customer_id, name, email, phone, company, address, is_default) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [req.customer.id, b.name, b.email, b.phone, b.company ?? null, JSON.stringify(b.address), n.n === 0]);
    return reply.code(201).send({ id: c.id });
  });

  app.get("/api/account/domains", { config: { customer: true } }, async (req) =>
    (await db.query("SELECT id, name, status, registered_at, expires_at, auto_renew, locked, nameservers FROM customer_domains WHERE customer_id = $1 ORDER BY name", [req.customer.id])).rows);

  app.get("/api/account/domains/:name", { config: { customer: true } }, async (req, reply) => {
    const { rows: [d] } = await db.query("SELECT d.id, d.name, d.tld, d.status, d.registered_at, d.expires_at, d.auto_renew, d.locked, d.nameservers, p.retail_renew FROM customer_domains d LEFT JOIN domain_prices p ON p.tld = d.tld WHERE d.name = $1 AND d.customer_id = $2", [req.params.name, req.customer.id]);
    if (!d) return reply.code(404).send({ error: "not found" });
    return { ...d, retail_renew: d.retail_renew ? Number(d.retail_renew) : null };
  });

  const registrarFor = (customerId) => {
    if (!ctx.registrar?.forCustomer) throw Object.assign(new Error("domain management is temporarily unavailable"), { statusCode: 503 });
    return ctx.registrar.forCustomer(customerId);
  };
  app.put("/api/account/domains/:name/nameservers", { config: { customer: true } }, async (req) => {
    const { nameservers } = z.object({ nameservers: z.array(z.string().trim().toLowerCase()).min(2).max(4) }).parse(req.body);
    return registrarFor(req.customer.id).setNameservers(req.params.name, nameservers);
  });
  app.post("/api/account/domains/:name/lock", { config: { customer: true } }, async (req) => {
    const { locked } = z.object({ locked: z.boolean() }).parse(req.body);
    return registrarFor(req.customer.id).lock(req.params.name, locked);
  });
  // Transfer-out code: emailed to the account owner, never shown to someone who only has the session.
  app.post("/api/account/domains/:name/auth-code", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "authcode", 3))) return;
    const r = await registrarFor(req.customer.id).authCode(req.params.name);
    await billing.notify(req.customer.id, "auth_code", `Transfer code for ${req.params.name}`, `Your transfer (EPP) code for ${req.params.name} is: ${r.authCode}\nIf you didn't request this, lock the domain in your account and contact support.`, null);
    return { ok: true, note: "The transfer code was sent to your account email." };
  });

  app.get("/api/account/services", { config: { customer: true } }, async (req) =>
    (await db.query("SELECT s.id, s.status, s.domain_name, s.billing_cycle, s.created_at, p.name AS plan, p.storage_gb, p.sites FROM hosting_services s JOIN hosting_plans p ON p.id = s.plan_id WHERE s.customer_id = $1 ORDER BY s.created_at DESC", [req.customer.id])).rows);

  // Done-for-you services (email setup, websites, Google listing, care plan). The team does the work after payment.
  app.get("/api/public/services", { config: { public: true } }, async () => {
    const { rows } = await db.query("SELECT id, name, tagline, description, features, price, billing, needs_domain, delivery_days, category FROM service_packages WHERE active ORDER BY sort, name");
    const links = (await db.query("SELECT value FROM settings WHERE key = 'partner_links'")).rows[0]?.value ?? [];
    return { packages: rows.map((p) => ({ ...p, price: Number(p.price) })), partners: Array.isArray(links) ? links : [] };
  });

  app.get("/api/account/service-requests", { config: { customer: true } }, async (req) =>
    (await db.query(`SELECT r.id, r.package_id, p.name, p.billing, p.price, p.active AS renewable, r.domain_name, r.status, r.customer_note, r.renews_at, r.created_at, r.completed_at
      FROM service_requests r JOIN service_packages p ON p.id = r.package_id WHERE r.customer_id = $1 ORDER BY r.created_at DESC`, [req.customer.id])).rows.map((r) => ({ ...r, price: Number(r.price) })));

  // Inbox under the bell: receipts, service updates and messages from the team. Emails that carry a code or a
  // sign-in link (transfer codes, password resets, email confirmation) stay in email only.
  const INBOX = "customer_id = $1 AND kind NOT IN ('auth_code', 'reset_password', 'verify_email')";
  app.get("/api/account/notifications", { config: { customer: true } }, async (req) => {
    const { rows } = await db.query(`SELECT id, kind, subject, body, sender, created_at, read_at FROM notifications WHERE ${INBOX} ORDER BY created_at DESC LIMIT 50`, [req.customer.id]);
    const { rows: [u] } = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE ${INBOX} AND read_at IS NULL`, [req.customer.id]);
    return { unread: u.n, items: rows };
  });
  app.post("/api/account/notifications/read", { config: { customer: true } }, async (req) => {
    await db.query(`UPDATE notifications SET read_at = now() WHERE ${INBOX} AND read_at IS NULL`, [req.customer.id]);
    return { ok: true };
  });

  // News and offers emails: the customer's own switch, and the one-click unsubscribe link in those emails.
  app.post("/api/account/email-preferences", { config: { customer: true } }, async (req) => {
    const { news } = z.object({ news: z.boolean() }).parse(req.body ?? {});
    await db.query("UPDATE customers SET email_news = $2 WHERE id = $1", [req.customer.id, news]);
    return { ok: true, news };
  });
  app.post("/api/public/unsubscribe", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "unsubscribe", 20))) return;
    const { token } = z.object({ token: z.string().uuid() }).parse(req.body ?? {});
    const { rowCount } = await db.query("UPDATE customers SET email_news = false WHERE unsubscribe_token = $1", [token]);
    if (rowCount) return { ok: true, kind: "customer" };
    const { rowCount: sub } = await db.query("UPDATE subscribers SET status = 'unsubscribed', unsubscribed_at = COALESCE(unsubscribed_at, now()) WHERE unsubscribe_token = $1", [token]);
    if (!sub) return reply.code(404).send({ error: "this unsubscribe link isn't valid" });
    return { ok: true, kind: "subscriber" };
  });

  // Newsletter sign-up for anyone (009_newsletter.sql). The answer is the same whatever the address's state, so the form
  // can't be used to find out who is subscribed. Confirmation emails share the small daily email allowance (Resend's
  // free plan), so they are capped per day and resent at most every 10 minutes per address.
  const confirmDaily = Number(process.env.NEWSLETTER_CONFIRM_DAILY) || 30;
  const SIGNED_UP = { ok: true, message: "Check your inbox: click the link in our email to confirm. Nothing is sent until you do." };
  app.post("/api/public/newsletter", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "newsletter", 5))) return;
    const b = z.object({ email, source: z.string().max(40).optional() }).parse(req.body ?? {});
    const { rows: [s] } = await db.query(
      `INSERT INTO subscribers (email, source, ip) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE SET
         status = CASE WHEN subscribers.status = 'unsubscribed' THEN 'pending' ELSE subscribers.status END,
         confirm_token = CASE WHEN subscribers.status = 'unsubscribed' THEN gen_random_uuid() ELSE subscribers.confirm_token END,
         confirm_sent_at = CASE WHEN subscribers.status = 'unsubscribed' THEN NULL ELSE subscribers.confirm_sent_at END
       RETURNING *`, [b.email, b.source ?? null, req.ip]);
    if (s.status !== "pending") return SIGNED_UP;
    if (s.confirm_sent_at && Date.now() - new Date(s.confirm_sent_at).getTime() < 10 * 60_000) return SIGNED_UP;
    const { rows: [today] } = await db.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'newsletter_confirm' AND created_at > now() - interval '1 day'");
    if (today.n >= confirmDaily) { req.log.warn("newsletter: daily confirmation limit reached"); return SIGNED_UP; }
    const portal = (cfg.portalUrl || "https://royalmancloud.com").replace(/\/$/, "");
    const { rows: [n] } = await db.query(
      "INSERT INTO notifications (subscriber_id, kind, subject, body, channel) VALUES ($1, 'newsletter_confirm', $2, $3, 'email') RETURNING id",
      [s.id, "Confirm your Royalman Cloud newsletter sign-up",
        `Someone (hopefully you) asked to get news and offers from Royalman Cloud at this address.\n\nConfirm here: ${portal}/newsletter/confirm?t=${s.confirm_token}\n\nDidn't ask for this? Ignore this email — you won't hear from us again.`]);
    await db.query("UPDATE subscribers SET confirm_sent_at = now() WHERE id = $1", [s.id]);
    await ctx.mailer?.deliver(n.id).catch(() => {});
    return SIGNED_UP;
  });
  app.post("/api/public/newsletter/confirm", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "newsletter-confirm", 20))) return;
    const { token } = z.object({ token: z.string().uuid() }).parse(req.body ?? {});
    const { rows: [s] } = await db.query(
      "UPDATE subscribers SET status = 'active', confirmed_at = COALESCE(confirmed_at, now()) WHERE confirm_token = $1 AND status <> 'unsubscribed' RETURNING email",
      [token]);
    if (!s) return reply.code(404).send({ error: "this confirmation link isn't valid any more — sign up again at the bottom of any page" });
    return { ok: true, email: s.email };
  });

  // ---------------- orders, invoices, payments ----------------
  app.post("/api/account/orders", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "order", 10))) return;
    const b = z.object({ idempotencyKey: z.string().regex(/^[\w-]{8,80}$/), discountCode: z.string().max(30).optional(), items: z.array(z.object({ kind: z.enum(["domain_register", "domain_renew", "domain_transfer", "hosting", "service", "site_pro", "dev_plan", "wallet_topup", "vps", "number", "result_pins"]), productId: z.string().max(40).optional(), amount: z.number().int().optional(), siteId: z.string().uuid().optional(), domain: z.string().max(253).optional(), years: z.number().int().optional(), planId: z.string().optional(), cycle: z.enum(["monthly", "annual"]).optional(), authCode: z.string().max(64).optional(),
      os: z.string().max(40).optional(), location: z.string().max(10).optional(), sshKey: z.string().max(1000).optional(), months: z.number().int().optional(), areaCode: z.string().max(5).optional(), schoolId: z.string().uuid().optional(), quantity: z.number().int().optional(),
      packageId: z.string().max(60).optional(), renewOf: z.string().uuid().optional(), details: z.object({ business: z.string().max(200).optional(), whatsapp: z.string().max(40).optional(), notes: z.string().max(2000).optional(), cac: z.string().max(60).optional(), address: z.string().max(400).optional(), csr: z.string().max(8000).optional(), competitors: z.array(z.string().max(200)).max(5).optional() }).optional() })).min(1).max(20) }).parse(req.body);
    if (!req.customer.email_verified_at) return reply.code(403).send({ error: "confirm your email address before ordering" });
    if (b.items.some((i) => i.kind === "hosting" && !i.renewOf) && (await db.query("SELECT value FROM settings WHERE key = 'hosting_sales_open'")).rows[0]?.value !== true) {
      return reply.code(400).send({ error: "hosting isn't on sale yet — join the waitlist from the hosting page" });
    }
    if (b.items.some(isDomainItem)) {
      const { rows: [c] } = await db.query("SELECT 1 FROM domain_contacts WHERE customer_id = $1", [req.customer.id]);
      if (!c) return reply.code(400).send({ error: "add a registrant contact before ordering domains", code: "contact_required" });
    }
    const order = await billing.createOrder(req.customer, b.items, `${req.customer.id.slice(0, 8)}-${b.idempotencyKey}`, { discountCode: b.discountCode || undefined });
    await db.query("DELETE FROM saved_carts WHERE customer_id = $1", [req.customer.id]).catch(() => {}); // checked out: no cart reminder
    return reply.code(201).send(order);
  });

  // Cart: is this discount code usable by this customer? (The order itself re-checks everything.)
  app.post("/api/account/discount", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "discount", 20))) return;
    try {
      const d = await findDiscount(db, req.customer.id, req.body?.code);
      return { code: d.code, percent: d.percent, firstOrderOnly: d.first_order_only, maxOff: d.max_off ?? null };
    } catch (e) { return reply.code(e.statusCode ?? 400).send({ error: e.message }); }
  });

  // The welcome offer (lib/welcome-offer.js), for the bar shown to visitors who came from a tracked post link.
  app.get("/api/public/welcome-offer", { config: { public: true } }, async (req, reply) => {
    const o = await welcomeOffer(db);
    reply.header("cache-control", "public, max-age=300");
    return o.enabled ? { enabled: true, code: o.code, percent: o.percent, maxOff: o.maxKobo > 0 ? o.maxKobo : null } : { enabled: false };
  });

  app.get("/api/account/orders", { config: { customer: true } }, async (req) =>
    (await db.query("SELECT o.id, o.number, o.status, o.total, o.created_at, o.paid_at, i.status AS invoice_status, i.id AS invoice_id FROM orders o LEFT JOIN invoices i ON i.order_id = o.id WHERE o.customer_id = $1 ORDER BY o.created_at DESC", [req.customer.id])).rows);

  app.get("/api/account/orders/:id", { config: { customer: true } }, async (req) => billing.getOrder(req.customer.id, req.params.id));

  app.get("/api/account/invoices", { config: { customer: true } }, async (req) =>
    (await db.query("SELECT id, number, amount_kobo, tax_kobo, status, due_at, paid_at, created_at, order_id FROM invoices WHERE customer_id = $1 AND order_id IS NOT NULL ORDER BY created_at DESC", [req.customer.id])).rows);

  const ownInvoice = async (customerId, id) => {
    const { rows: [inv] } = await db.query("SELECT * FROM invoices WHERE id = $1 AND customer_id = $2", [id, customerId]).catch(() => ({ rows: [] }));
    if (!inv) throw Object.assign(new Error("invoice not found"), { statusCode: 404 });
    return inv;
  };

  // Receipt (once paid) or invoice: as data for the printable page, and as a PDF (?inline=1 opens it in the browser).
  app.get("/api/account/invoices/:id", { config: { customer: true } }, async (req, reply) => {
    const d = await receiptData(db, req.params.id, req.customer.id);
    return d ?? reply.code(404).send({ error: "invoice not found" });
  });
  app.get("/api/account/invoices/:id/pdf", { config: { customer: true } }, async (req, reply) => {
    const d = await receiptData(db, req.params.id, req.customer.id);
    if (!d) return reply.code(404).send({ error: "invoice not found" });
    const name = `${d.invoice.status === "paid" ? "Receipt" : "Invoice"}-${d.invoice.number}.pdf`;
    return reply.header("content-type", "application/pdf").header("content-disposition", `${req.query.inline ? "inline" : "attachment"}; filename="${name}"`).send(receiptPdf(d, cfg.mail.contactAddress));
  });

  // Starts checkout. The amount comes from the invoice in our database, never from the browser.
  app.post("/api/account/invoices/:id/pay", { config: { customer: true } }, async (req, reply) => {
    const inv = await ownInvoice(req.customer.id, req.params.id);
    if (inv.status !== "pending") return reply.code(409).send({ error: `invoice is ${inv.status}` });
    if (!ctx.payments) return reply.code(503).send({ error: "payments are temporarily unavailable" });
    const r = await ctx.payments.initialize({ email: req.customer.email, amount: Number(inv.amount_kobo), reference: inv.reference, callbackUrl: `${cfg.portalUrl}/account/payment-return`, metadata: { invoice: inv.number } });
    return { authorizationUrl: r.authorizationUrl, testMode: ctx.payments.testMode };
  });

  // Pays the invoice from the customer's wallet balance (same path as the Domain API: the wallet is charged, then the
  // payment is confirmed like a Korapay one, so the order is delivered the same way; refunded at once if that fails).
  // A wallet top-up can't be paid from the wallet itself.
  app.post("/api/account/invoices/:id/pay-wallet", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "pay-wallet", 10))) return;
    const inv = await ownInvoice(req.customer.id, req.params.id);
    if (inv.status !== "pending") return reply.code(409).send({ error: `invoice is ${inv.status}` });
    const { rows: [order] } = await db.query("SELECT id, number FROM orders WHERE id = $1 AND customer_id = $2", [inv.order_id, req.customer.id]);
    if (!order) return reply.code(404).send({ error: "order not found" });
    const { rows: [topup] } = await db.query("SELECT 1 FROM order_items WHERE order_id = $1 AND kind = 'wallet_topup' LIMIT 1", [order.id]);
    if (topup) return reply.code(400).send({ error: "a wallet top-up can't be paid from the wallet — pay it by card or transfer" });
    await payOrderFromWallet(ctx, req.customer.id, { number: order.number, invoice: inv });
    return { status: "paid", orderId: order.id, invoiceId: inv.id, balance: await walletBalance(db, req.customer.id) };
  });

  // After the redirect back: verify with the payment provider server-side. The redirect itself proves nothing.
  app.post("/api/account/payments/verify", { config: { customer: true } }, async (req, reply) => {
    const { reference } = z.object({ reference: z.string().regex(/^[\w-]{6,100}$/) }).parse(req.body);
    const { rows: [inv] } = await db.query("SELECT * FROM invoices WHERE reference = $1 AND customer_id = $2", [reference, req.customer.id]);
    if (!inv) return reply.code(404).send({ error: "payment not found" });
    if (inv.status === "paid") return { status: "paid", orderId: inv.order_id, invoiceId: inv.id };
    const v = await ctx.payments.verify(reference);
    if (!v.paid) return { status: "not_paid", orderId: inv.order_id, note: "We haven't received this payment yet. If you were charged, it will update automatically within a few minutes." };
    const r = await billing.confirmPayment({ reference, amount: v.amount, currency: v.currency, providerTxnId: v.providerTxnId, source: "verify", raw: v.raw });
    if (r.error) return reply.code(409).send({ error: "payment amount didn't match the invoice — our team will review it", orderId: inv.order_id });
    return { status: "paid", orderId: inv.order_id, invoiceId: inv.id };
  });

  // Local development only: completes a simulated checkout (no money). Refused unless the simulator is active.
  app.post("/api/dev/simulate-payment", { config: { public: true } }, async (req, reply) => {
    if (ctx.payments?.kind !== "simulator" || cfg.env === "production") return reply.code(404).send({ error: "not found" });
    const { reference } = z.object({ reference: z.string() }).parse(req.body);
    const { rows: [inv] } = await db.query("SELECT amount_kobo FROM invoices WHERE reference = $1", [reference]);
    if (!inv) return reply.code(404).send({ error: "unknown reference" });
    ctx.payments.markPaid(reference, inv.amount_kobo);
    return { ok: true };
  });

  // ---------------- support ----------------
  // Automatic "we got it" email, so nobody wonders whether their message arrived while the team is away. Never blocks the request.
  const gotYourMessage = (to, name, what) => {
    ctx.mailer?.sendNow?.({ to, subject: "We got your message — Royalman Cloud", text: `Hello ${String(name || "").split(" ")[0] || "there"},

Thank you. We have received ${what} and a person from our team will reply as soon as they are online. Most replies come the same day.

For anything urgent, WhatsApp +234 803 630 5562.

— Royalman Cloud
${cfg.portalUrl || ""}` })?.catch?.(() => {});
  };
  app.get("/api/account/tickets", { config: { customer: true } }, async (req) =>
    (await db.query("SELECT id, number, subject, status, priority, created_at, updated_at FROM support_tickets WHERE customer_id = $1 ORDER BY updated_at DESC", [req.customer.id])).rows);

  app.post("/api/account/tickets", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "ticket", 5))) return;
    const b = z.object({ subject: z.string().min(4).max(150), body: z.string().min(10).max(10000), priority: z.enum(["low", "normal", "high"]).default("normal") }).parse(req.body);
    const { rows: [{ n }] } = await db.query("SELECT nextval('ticket_number_seq') AS n");
    const { rows: [t] } = await db.query("INSERT INTO support_tickets (number, customer_id, subject, priority, status) VALUES ($1,$2,$3,$4,'awaiting_staff') RETURNING id, number", [`T-${n}`, req.customer.id, b.subject, b.priority]);
    await db.query("INSERT INTO ticket_messages (ticket_id, author_kind, author_name, body) VALUES ($1,'customer',$2,$3)", [t.id, req.customer.name, b.body]);
    gotYourMessage(req.customer.email, req.customer.name, `your support request ${t.number}`);
    return reply.code(201).send(t);
  });

  app.get("/api/account/tickets/:id", { config: { customer: true } }, async (req, reply) => {
    const { rows: [t] } = await db.query("SELECT * FROM support_tickets WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    if (!t) return reply.code(404).send({ error: "not found" });
    const { rows: messages } = await db.query("SELECT author_kind, author_name, body, created_at FROM ticket_messages WHERE ticket_id = $1 ORDER BY created_at", [t.id]);
    const { quotesOf } = await import("../lib/quotes.js");
    return { ...t, messages, quotes: await quotesOf(db, t.id) };
  });
  // Quotations: accept (pays from the wallet) or decline (lib/quotes.js).
  app.post("/api/account/quotes/:id", { config: { customer: true } }, async (req, reply) => {
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) return reply.code(404).send({ error: "quote not found" });
    const { accept } = z.object({ accept: z.boolean() }).parse(req.body ?? {});
    const { answerQuote } = await import("../lib/quotes.js");
    try { return await answerQuote(ctx, req.customer, req.params.id, accept); }
    catch (e) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });

  app.post("/api/account/tickets/:id/messages", { config: { customer: true } }, async (req, reply) => {
    const { body } = z.object({ body: z.string().min(1).max(10000) }).parse(req.body);
    const { rows: [t] } = await db.query("SELECT id FROM support_tickets WHERE id = $1 AND customer_id = $2 AND status <> 'closed'", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    if (!t) return reply.code(404).send({ error: "ticket not found or closed" });
    await db.query("INSERT INTO ticket_messages (ticket_id, author_kind, author_name, body) VALUES ($1,'customer',$2,$3)", [t.id, req.customer.name, body]);
    await db.query("UPDATE support_tickets SET status = 'awaiting_staff', updated_at = now() WHERE id = $1", [t.id]);
    return { ok: true };
  });

  // Reviews (migration 011_reviews.sql): paying customers write one each; public only after the owner approves it.
  // A marketing card's picture, for Threads (it downloads pictures from a web address). Cards are adverts we post
  // publicly anyway; the id is a random uuid.
  app.get("/api/public/marketing-card/:id", { config: { public: true } }, async (req, reply) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return reply.code(404).send({ error: "not found" });
    const { rows: [c] } = await db.query("SELECT image, mime FROM marketing_cards WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!c?.image) return reply.code(404).send({ error: "not found" });
    return reply.header("content-type", c.mime || "image/png").header("cache-control", "public, max-age=86400").send(c.image);
  });

  app.get("/api/public/reviews", { config: { public: true } }, async (req) => {
    const n = Math.min(100, Math.max(1, Number.parseInt(req.query?.limit, 10) || 12)); // the /reviews page shows up to 100
    const { rows } = await db.query("SELECT rating, body, display_name, business, approved_at FROM reviews WHERE status = 'approved' ORDER BY approved_at DESC LIMIT $1", [n]);
    const { rows: [s] } = await db.query("SELECT count(*)::int AS n, round(avg(rating)::numeric, 1)::float AS avg FROM reviews WHERE status = 'approved'");
    return { count: s.n, average: s.n ? s.avg : null, reviews: rows.map((r) => ({ rating: r.rating, body: r.body, name: r.display_name, business: r.business, date: r.approved_at })) };
  });
  const paying = async (customerId) => (await db.query("SELECT 1 FROM invoices WHERE customer_id = $1 AND status = 'paid' LIMIT 1", [customerId])).rows.length > 0;
  app.get("/api/account/review", { config: { customer: true } }, async (req) => {
    const { rows: [r] } = await db.query("SELECT rating, body, display_name, business, status FROM reviews WHERE customer_id = $1", [req.customer.id]);
    return { canReview: await paying(req.customer.id), review: r ?? null };
  });
  app.put("/api/account/review", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "review", 5))) return;
    if (!(await paying(req.customer.id))) return reply.code(403).send({ error: "reviews open after your first paid order" });
    const b = z.object({
      rating: z.number().int().min(1).max(5), body: z.string().trim().min(20, "please write at least a sentence or two").max(1000),
      displayName: z.string().trim().min(2).max(60), business: z.string().trim().max(80).optional(),
    }).parse(req.body);
    await db.query(
      `INSERT INTO reviews (customer_id, rating, body, display_name, business) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (customer_id) DO UPDATE SET rating = EXCLUDED.rating, body = EXCLUDED.body, display_name = EXCLUDED.display_name,
         business = EXCLUDED.business, status = 'pending', updated_at = now()`,
      [req.customer.id, b.rating, b.body, b.displayName, b.business || null]);
    await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('review', $1, $2, 'staff')",
      [`New review (${b.rating}★) from ${b.displayName}`, `${b.body}\n\nApprove or hide it in Admin → Reviews.`]);
    return { ok: true, status: "pending" };
  });

  // A personal review link (migration 092): anyone the owner invited can leave a review without signing in. One
  // review per link (they can change it until it's approved); an invited customer's review replaces their earlier one.
  const invite = async (token) => (/^[A-Za-z0-9_-]{16,64}$/.test(String(token))
    ? (await db.query("SELECT * FROM review_invites WHERE token = $1", [token])).rows[0] : null);
  app.get("/api/public/review-invite/:token", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "review-invite", 30))) return;
    const i = await invite(req.params.token);
    if (!i) return reply.code(404).send({ error: "this review link doesn't exist" });
    if (!i.opened_at) await db.query("UPDATE review_invites SET opened_at = now() WHERE id = $1", [i.id]);
    const { rows: [r] } = await db.query("SELECT rating, body, display_name, business, status FROM reviews WHERE invite_id = $1", [i.id]);
    return { name: i.name, expired: new Date(i.expires_at) < new Date(), review: r ? { rating: r.rating, body: r.body, displayName: r.display_name, business: r.business, status: r.status } : null };
  });
  app.post("/api/public/review-invite/:token", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "review-invite-post", 5))) return;
    const i = await invite(req.params.token);
    if (!i) return reply.code(404).send({ error: "this review link doesn't exist" });
    if (new Date(i.expires_at) < new Date()) return reply.code(410).send({ error: "this review link has expired — ask us for a new one" });
    const b = z.object({
      rating: z.number().int().min(1).max(5), body: z.string().trim().min(10, "please write a sentence or two").max(1000),
      displayName: z.string().trim().min(2).max(60), business: z.string().trim().max(80).optional(),
    }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: b.error.issues[0]?.message ?? "check your review and try again" });
    const v = b.data;
    const { rows: [old] } = await db.query("SELECT id, status, invite_id FROM reviews WHERE invite_id = $1 OR ($2::uuid IS NOT NULL AND customer_id = $2) ORDER BY (invite_id IS NOT DISTINCT FROM $1) DESC LIMIT 1", [i.id, i.customer_id]);
    if (old && old.invite_id === i.id && old.status === "approved") return reply.code(409).send({ error: "thanks — your review is already on our website" });
    if (old) {
      await db.query(`UPDATE reviews SET rating = $2, body = $3, display_name = $4, business = $5, status = 'pending', source = 'invite', invite_id = $6, updated_at = now() WHERE id = $1`,
        [old.id, v.rating, v.body, v.displayName, v.business || null, i.id]);
    } else {
      await db.query("INSERT INTO reviews (customer_id, rating, body, display_name, business, source, invite_id) VALUES ($1,$2,$3,$4,$5,'invite',$6)",
        [i.customer_id, v.rating, v.body, v.displayName, v.business || null, i.id]);
    }
    await db.query("UPDATE review_invites SET used_at = COALESCE(used_at, now()) WHERE id = $1", [i.id]);
    await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('review', $1, $2, 'staff')",
      [`New review (${v.rating}★) from ${v.displayName}`, `${v.body}\n\nApprove, edit or hide it in Admin → Reviews.`]);
    return { ok: true, status: "pending" };
  });

  // Website monitoring lives in portal/monitoring.js.
}
