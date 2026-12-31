// Domain & DNS API for developers (migration 022, docs at /developers/api).
//   Account (signed-in): API keys (shown once, stored as a hash) and the naira wallet.
//   /api/v1/* (Authorization: Bearer rc_live_…): prices, availability, register / renew from the wallet,
//   list domains, set nameservers. Every call is scoped to the key's customer; registrations use the same
//   order → payment → registrar path as the website, paid from the wallet.
//   Test keys (rc_test_…, migration 027) hit the same endpoints in a sandbox: pretend domains and a ₦1,000,000
//   pretend balance; nothing is registered, no money moves, the registrar is never called.
import crypto from "node:crypto";
import { z } from "zod";
import { sha256 } from "../lib/crypto.js";
import { parseDomain, promoActive } from "../lib/billing.js";
import { balance, payOrderFromWallet } from "../lib/wallet.js";
import { walletMove } from "../lib/vtu.js";
import { mcpHandle } from "../lib/leadfinder-mcp.js";

const KEY_RE = /^rc_(live|test)_[A-Za-z0-9]{40}$/;
const SANDBOX_START = 100_000_000; // ₦1,000,000 in kobo

export default async function devApiRoutes(app, { ctx }) {
  const { db, cfg, limiter, billing } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const domainOpen = async () => (await db.query("SELECT on_sale FROM dev_products WHERE id = 'domain_api'")).rows[0]?.on_sale === true;
  // Keys (and the developer page) open when any API is on sale: domains, SMS or website checks.
  const open = async () => (await domainOpen()) || (await db.query("SELECT 1 FROM settings WHERE key IN ('sms', 'check_api', 'otp_api', 'wa_api', 'ai_api') AND (value->>'on_sale')::boolean IS TRUE LIMIT 1")).rows.length > 0;
  const limitBy = async (reply, key, perMin) => {
    const r = await limiter.take(key, cfg.env === "test" ? perMin * 100 : perMin);
    if (!r.ok) { reply.code(429).header("retry-after", String(r.retryAfterSec)).send({ error: "rate limit: too many requests, slow down" }); return false; }
    return true;
  };

  // API-key routes are "public" to the portal's cookie check; this hook (scoped to this plugin) authenticates them.
  app.addHook("onRequest", async (req, reply) => {
    if (!req.routeOptions.config?.apiKey) return;
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || "");
    if (!m || !KEY_RE.test(m[1])) return bad(reply, 401, "send your API key: Authorization: Bearer rc_live_… (or rc_test_… for the sandbox)");
    const { rows: [k] } = await db.query(
      `SELECT k.id AS key_id, k.mode AS key_mode, c.* FROM customer_api_keys k JOIN customers c ON c.id = k.customer_id WHERE k.key_hash = $1 AND k.revoked_at IS NULL`, [sha256(m[1])]);
    if (!k) return bad(reply, 401, "this API key is not valid (revoked or mistyped)");
    if (k.status === "closed" || k.status === "suspended") return bad(reply, 403, "this account is not active — contact support");
    if (!(await limitBy(reply, `api:${k.key_id}`, 60))) return;
    req.customer = k;
    req.apiMode = k.key_mode; // "live" or "test" (sandbox)
    reply.header("x-royalman-mode", k.key_mode);
    db.query("UPDATE customer_api_keys SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')", [k.key_id]).catch(() => {});
  });

  // ---------- account: keys and wallet ----------
  app.get("/api/account/developer", { config: { customer: true } }, async (req) => {
    const { rows: keys } = await db.query("SELECT id, name, prefix, mode, created_at, last_used_at FROM customer_api_keys WHERE customer_id = $1 AND revoked_at IS NULL ORDER BY created_at", [req.customer.id]);
    const { rows: tx } = await db.query("SELECT amount, kind, description, balance_after, created_at FROM wallet_tx WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50", [req.customer.id]);
    const { rows: [contact] } = await db.query("SELECT 1 FROM domain_contacts WHERE customer_id = $1 LIMIT 1", [req.customer.id]);
    return {
      open: await open(),
      keys: keys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, mode: k.mode, createdAt: k.created_at, lastUsedAt: k.last_used_at })),
      sandbox: { balance: Number((await db.query("SELECT balance FROM api_sandbox_wallets WHERE customer_id = $1", [req.customer.id])).rows[0]?.balance ?? SANDBOX_START),
        domains: (await db.query("SELECT count(*)::int AS n FROM api_sandbox_domains WHERE customer_id = $1", [req.customer.id])).rows[0].n },
      wallet: { balance: await balance(db, req.customer.id), tx: tx.map((t) => ({ amount: Number(t.amount), kind: t.kind, description: t.description, balanceAfter: Number(t.balance_after), at: t.created_at })) },
      hasContact: !!contact,
      emailVerified: !!req.customer.email_verified_at,
    };
  });

  // AI API spending limits the developer sets for their own account (lib/ai-api.js). Naira in, kobo stored; empty = none.
  app.get("/api/account/developer/ai-limits", { config: { customer: true } }, async (req) => aiUsage(req.customer.id));
  app.put("/api/account/developer/ai-limits", { config: { customer: true } }, async (req, reply) => {
    if (!(await limitBy(reply, `ai-limits:${req.customer.id}`, 20))) return;
    const amount = z.number().int().min(100, "a limit is at least ₦100").max(10_000_000).nullable();
    const b = z.object({ daily: amount, monthly: amount }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, b.error.issues[0]?.message?.includes("₦") ? b.error.issues[0].message : "send { daily: naira or null, monthly: naira or null }");
    const s = await ai.aiSettings(db);
    const daily = b.data.daily == null ? null : b.data.daily * 100, monthly = b.data.monthly == null ? null : b.data.monthly * 100;
    if (daily != null && daily > Number(s.daily_cap_kobo)) return bad(reply, 400, `the most an account can spend a day is ₦${(Number(s.daily_cap_kobo) / 100).toLocaleString("en-NG")} — contact support to raise it`);
    if (daily != null && monthly != null && monthly < daily) return bad(reply, 400, "the monthly limit can't be lower than the daily one");
    if (daily == null && monthly == null) await db.query("DELETE FROM api_ai_limits WHERE customer_id = $1", [req.customer.id]);
    else await db.query(`INSERT INTO api_ai_limits (customer_id, daily_kobo, monthly_kobo) VALUES ($1,$2,$3)
      ON CONFLICT (customer_id) DO UPDATE SET daily_kobo = EXCLUDED.daily_kobo, monthly_kobo = EXCLUDED.monthly_kobo, updated_at = now()`, [req.customer.id, daily, monthly]);
    return aiUsage(req.customer.id);
  });

  app.post("/api/account/api-keys", { config: { customer: true } }, async (req, reply) => {
    if (!(await limitBy(reply, `apikey:${req.customer.id}`, 5))) return;
    const { name, mode } = z.object({ name: z.string().trim().min(2).max(40), mode: z.enum(["live", "test"]).default("live") }).parse(req.body);
    const { rows: [had] } = await db.query("SELECT 1 FROM customer_api_keys WHERE customer_id = $1 LIMIT 1", [req.customer.id]);
    if (!(await open()) && !had) return bad(reply, 400, "the developer API isn't open yet");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your email address first");
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM customer_api_keys WHERE customer_id = $1 AND revoked_at IS NULL", [req.customer.id]);
    if (n.n >= 5) return bad(reply, 400, "you can have up to 5 keys — revoke one first");
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const bytes = crypto.randomBytes(40);
    const key = `rc_${mode}_` + Array.from(bytes, (b) => alphabet[b % 62]).join("");
    const { rows: [k] } = await db.query("INSERT INTO customer_api_keys (customer_id, name, prefix, key_hash, mode) VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at",
      [req.customer.id, name, key.slice(0, 14), sha256(key), mode]);
    return reply.code(201).send({ id: k.id, name, mode, prefix: key.slice(0, 14), key, note: mode === "test" ? "Test key: safe to experiment — nothing real happens. Copy it now; it won't be shown again." : "Copy this key now — it won't be shown again." });
  });

  app.delete("/api/account/api-keys/:id", { config: { customer: true } }, async (req, reply) => {
    const { rowCount } = await db.query("UPDATE customer_api_keys SET revoked_at = now() WHERE id = $1 AND customer_id = $2 AND revoked_at IS NULL", [req.params.id, req.customer.id]).catch(() => ({ rowCount: 0 }));
    if (!rowCount) return bad(reply, 404, "not found");
    return { ok: true };
  });

  // Reset the sandbox: pretend domains gone, test balance back to ₦1,000,000. (Account and API both.)
  async function sandboxReset(customerId) {
    await db.query("DELETE FROM api_sandbox_domains WHERE customer_id = $1", [customerId]);
    await db.query("DELETE FROM api_sandbox_orders WHERE customer_id = $1", [customerId]);
    await db.query("INSERT INTO api_sandbox_wallets (customer_id, balance) VALUES ($1, $2) ON CONFLICT (customer_id) DO UPDATE SET balance = EXCLUDED.balance", [customerId, SANDBOX_START]);
  }
  app.post("/api/account/developer/sandbox/reset", { config: { customer: true } }, async (req) => { await sandboxReset(req.customer.id); return { ok: true, balance: SANDBOX_START }; });

  // ---------- /api/v1 ----------
  const v1 = { config: { public: true, apiKey: true } };
  const test = (req) => req.apiMode === "test";
  const sbBalance = async (cid) => Number((await db.query("SELECT balance FROM api_sandbox_wallets WHERE customer_id = $1", [cid])).rows[0]?.balance ?? SANDBOX_START);
  const sbDomain = async (cid, name) => (await db.query("SELECT * FROM api_sandbox_domains WHERE customer_id = $1 AND name = $2", [cid, String(name).toLowerCase()])).rows[0];
  // A pretend purchase: same Idempotency-Key rule as live; charges the test balance; answers like the live API.
  // `prepare` runs only for a new Idempotency-Key (a retry gets the first answer back, as live): it returns
  // { error } or { amount, description, apply(q) }.
  async function sbBuy(req, reply, prepare) {
    const k = String(req.headers["idempotency-key"] || "");
    if (!/^[\w-]{8,64}$/.test(k)) return bad(reply, 400, "send an Idempotency-Key header (8–64 letters, numbers, - or _) so a retried request can't buy twice");
    const { rows: [prior] } = await db.query("SELECT response FROM api_sandbox_orders WHERE customer_id = $1 AND idem_key = $2", [req.customer.id, k]);
    if (prior) return reply.code(201).send({ ...prior.response, wallet: { balance: await sbBalance(req.customer.id) } });
    const p = await prepare();
    if (p.error) return bad(reply, p.code ?? 400, p.error);
    const { amount, description, apply } = p;
    const result = await db.tx(async (t) => {
      await t.query("INSERT INTO api_sandbox_wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [req.customer.id]);
      const { rows: [w] } = await t.query("SELECT balance FROM api_sandbox_wallets WHERE customer_id = $1 FOR UPDATE", [req.customer.id]);
      if (Number(w.balance) < amount) return null;
      await t.query("UPDATE api_sandbox_wallets SET balance = balance - $2 WHERE customer_id = $1", [req.customer.id, amount]);
      await apply(t);
      const response = { order: `TEST-${crypto.randomBytes(3).toString("hex").toUpperCase()}`, total: amount, status: "paid", sandbox: true, items: [{ description, status: "done" }],
        note: "Sandbox: nothing was registered and no money moved." };
      await t.query("INSERT INTO api_sandbox_orders (customer_id, idem_key, response, amount, description) VALUES ($1,$2,$3,$4,$5)", [req.customer.id, k, JSON.stringify(response), amount, description]);
      return response;
    });
    if (!result) return bad(reply, 402, "not enough in your test balance — reset the sandbox in Account → Developer (or POST /api/v1/sandbox/reset)");
    return reply.code(201).send({ ...result, wallet: { balance: await sbBalance(req.customer.id) } });
  }
  app.post("/api/v1/sandbox/reset", v1, async (req, reply) => {
    if (!test(req)) return bad(reply, 400, "this only works with a test key (rc_test_…)");
    await sandboxReset(req.customer.id);
    return { ok: true, sandbox: true, wallet: { balance: SANDBOX_START } };
  });
  const tlds = async () => (await db.query(
    `SELECT e.tld, e.min_years, e.max_years, p.retail_register, p.retail_renew, p.retail_transfer, p.promo_register, p.promo_ends_at
     FROM domain_extensions e JOIN domain_prices p ON p.tld = e.tld AND p.currency = 'NGN' WHERE e.enabled ORDER BY e.sort, e.tld`)).rows;
  const priceOut = (t) => ({ tld: t.tld, register: Number(promoActive(t) ? t.promo_register : t.retail_register), renew: Number(t.retail_renew), years: [t.min_years, t.max_years] });
  const domainOut = (d) => ({ name: d.name, status: d.status, registeredAt: d.registered_at, expiresAt: d.expires_at, nameservers: d.nameservers ?? [], locked: d.locked });
  const idem = (req) => {
    const k = String(req.headers["idempotency-key"] || "");
    if (!/^[\w-]{8,64}$/.test(k)) throw Object.assign(new Error("send an Idempotency-Key header (8–64 letters, numbers, - or _) so a retried request can't buy twice"), { statusCode: 400 });
    return `api_${sha256(`${req.customer.id}:${k}`).slice(0, 48)}`; // one order per customer + key
  };
  async function ownDomain(req, name) {
    const { rows: [d] } = await db.query("SELECT * FROM customer_domains WHERE name = $1 AND customer_id = $2", [String(name).toLowerCase(), req.customer.id]);
    return d;
  }
  async function buy(req, reply, items) {
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account's email address first");
    const key = idem(req);
    const order = await billing.createOrder(req.customer, items, key);
    await payOrderFromWallet(ctx, req.customer.id, order);
    const fresh = await billing.getOrder(req.customer.id, order.id);
    return reply.code(201).send({
      order: fresh.number, total: Number(fresh.total), status: fresh.status,
      items: fresh.items.map((i) => ({ description: i.description, status: i.status })),
      wallet: { balance: await balance(db, req.customer.id) },
      note: "Paid from your wallet. Registration usually completes within minutes: poll GET /api/v1/domains/{name}.",
    });
  }

  // LeadFinder as an MCP server for AI assistants (lib/leadfinder-mcp.js). Live keys only: it claims real leads.
  app.post("/api/v1/leadfinder/mcp", v1, async (req, reply) => {
    if (test(req)) return bad(reply, 400, "LeadFinder works with a live key (rc_live_…) only");
    const body = req.body;
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.slice(0, 20).map((m) => mcpHandle(ctx, req.customer, m)))).filter(Boolean);
      return out.length ? out : reply.code(202).send();
    }
    const r = await mcpHandle(ctx, req.customer, body);
    return r ?? reply.code(202).send();
  });
  app.get("/api/v1/leadfinder/mcp", v1, async (req, reply) => reply.code(405).header("allow", "POST").send({ error: "use POST (this server answers with JSON, no event stream)" }));

  app.get("/api/v1/me", v1, async (req) => ({ email: req.customer.email, name: req.customer.name, mode: req.apiMode,
    wallet: { balance: test(req) ? await sbBalance(req.customer.id) : await balance(db, req.customer.id), currency: "NGN", unit: "kobo", ...(test(req) ? { sandbox: true } : {}) } }));

  app.get("/api/v1/prices", v1, async () => ({ currency: "NGN", unit: "kobo", prices: (await tlds()).map(priceOut) }));

  app.get("/api/v1/domains/check", v1, async (req, reply) => {
    const d = parseDomain(String(req.query.domain || ""));
    if (!d) return bad(reply, 400, "send ?domain=name.tld, e.g. ?domain=mybusiness.com.ng");
    const t = (await tlds()).find((x) => x.tld === d.tld);
    if (!t) return bad(reply, 400, `.${d.tld} is not offered`);
    if (test(req)) {
      // Sandbox: predictable — a name containing "taken" (or one in your sandbox) is taken, anything else is free.
      const taken = d.label.includes("taken") || !!(await sbDomain(req.customer.id, d.domain));
      return { domain: d.domain, available: !taken, status: taken ? "taken" : "available", price: priceOut(t), sandbox: true };
    }
    if (!ctx.registrar) return bad(reply, 503, "domain search is temporarily unavailable");
    let r;
    try { [r] = await ctx.registrar.check(d.label, [d.tld]); } catch { return bad(reply, 503, "the registrar didn't answer — try again in a minute"); }
    return { domain: d.domain, available: !!r?.available, status: r?.available ? "available" : r?.status === "unknown" ? "unknown" : "taken", price: priceOut(t) };
  });

  app.get("/api/v1/domains", v1, async (req) =>
    ({ domains: (await db.query(`SELECT * FROM ${test(req) ? "api_sandbox_domains" : "customer_domains"} WHERE customer_id = $1 ORDER BY name`, [req.customer.id])).rows.map(domainOut), ...(test(req) ? { sandbox: true } : {}) }));

  app.get("/api/v1/domains/:name", v1, async (req, reply) => {
    const d = test(req) ? await sbDomain(req.customer.id, req.params.name) : await ownDomain(req, req.params.name);
    return d ? domainOut(d) : bad(reply, 404, "not found in your account");
  });

  app.post("/api/v1/domains", v1, async (req, reply) => {
    const b = z.object({ domain: z.string().max(253), years: z.number().int().min(1).max(10).default(1) }).parse(req.body);
    if (test(req)) {
      return sbBuy(req, reply, async () => {
        const d = parseDomain(b.domain);
        const t = d && (await tlds()).find((x) => x.tld === d.tld);
        if (!d || !t) return { error: d ? `.${d.tld} is not offered` : `invalid domain ${b.domain}` };
        if (d.label.includes("taken") || await sbDomain(req.customer.id, d.domain)) return { error: `${d.domain} is not available` };
        return { amount: priceOut(t).register + priceOut(t).renew * (b.years - 1), description: `Register ${d.domain} · ${b.years} year${b.years > 1 ? "s" : ""} (sandbox)`,
          apply: (q) => q.query("INSERT INTO api_sandbox_domains (customer_id, name, nameservers, expires_at) VALUES ($1,$2,$3, now() + make_interval(years => $4))", [req.customer.id, d.domain, ["ns1.royalmancloud.com", "ns2.royalmancloud.com"], b.years]) };
      });
    }
    const { rows: [contact] } = await db.query("SELECT 1 FROM domain_contacts WHERE customer_id = $1 LIMIT 1", [req.customer.id]);
    if (!contact) return bad(reply, 400, "add the registrant contact (name, address, phone) in your account before registering domains");
    return buy(req, reply, [{ kind: "domain_register", domain: b.domain.toLowerCase(), years: b.years }]);
  });

  app.post("/api/v1/domains/:name/renew", v1, async (req, reply) => {
    const b = z.object({ years: z.number().int().min(1).max(10).default(1) }).parse(req.body ?? {});
    if (test(req)) {
      return sbBuy(req, reply, async () => {
        const d = await sbDomain(req.customer.id, req.params.name);
        if (!d) return { error: "not found in your sandbox", code: 404 };
        const t = (await tlds()).find((x) => x.tld === parseDomain(d.name)?.tld);
        return { amount: priceOut(t).renew * b.years, description: `Renew ${d.name} · ${b.years} year${b.years > 1 ? "s" : ""} (sandbox)`,
          apply: (q) => q.query("UPDATE api_sandbox_domains SET expires_at = expires_at + make_interval(years => $3) WHERE customer_id = $1 AND name = $2", [req.customer.id, d.name, b.years]) };
      });
    }
    if (!(await ownDomain(req, req.params.name))) return bad(reply, 404, "not found in your account");
    return buy(req, reply, [{ kind: "domain_renew", domain: String(req.params.name).toLowerCase(), years: b.years }]);
  });

  app.put("/api/v1/domains/:name/nameservers", v1, async (req, reply) => {
    const { nameservers } = z.object({ nameservers: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]{3,253}$/)).min(2).max(4) }).parse(req.body);
    if (test(req)) {
      const { rows: [u] } = await db.query("UPDATE api_sandbox_domains SET nameservers = $3 WHERE customer_id = $1 AND name = $2 RETURNING *", [req.customer.id, String(req.params.name).toLowerCase(), nameservers]);
      return u ? { ok: true, nameservers: u.nameservers, sandbox: true } : bad(reply, 404, "not found in your sandbox");
    }
    const d = await ownDomain(req, req.params.name);
    if (!d) return bad(reply, 404, "not found in your account");
    if (d.status !== "active") return bad(reply, 409, `the domain is ${d.status.replace(/_/g, " ")} — nameservers can be set once it's active`);
    if (!ctx.registrar?.forCustomer) return bad(reply, 503, "domain management is temporarily unavailable");
    return ctx.registrar.forCustomer(req.customer.id).setNameservers(d.name, nameservers);
  });

  app.get("/api/v1/wallet", v1, async (req) => {
    if (test(req)) {
      const { rows } = await db.query("SELECT amount, description, created_at FROM api_sandbox_orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50", [req.customer.id]);
      return { balance: await sbBalance(req.customer.id), currency: "NGN", unit: "kobo", sandbox: true,
        transactions: rows.map((r) => ({ amount: -Number(r.amount), kind: "charge", description: r.description, at: r.created_at })) };
    }
    const { rows: tx } = await db.query("SELECT amount, kind, description, balance_after, created_at FROM wallet_tx WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50", [req.customer.id]);
    return { balance: await balance(db, req.customer.id), currency: "NGN", unit: "kobo", transactions: tx.map((t) => ({ amount: Number(t.amount), kind: t.kind, description: t.description, balanceAfter: Number(t.balance_after), at: t.created_at })) };
  });

  // ---------- SMS API (lib/sms.js) ----------
  // Same engine as Bulk SMS: paid per page from the wallet before sending, refused numbers refunded. Test keys get the
  // same answers from a pretend send (test balance; nothing reaches a phone), so developers can build before going live.
  const smsMod = await import("../lib/sms.js");
  ctx.smsProvider = ctx.smsProvider ?? smsMod.createSmsProvider(cfg);
  const smsOpen = async () => { const s = await smsMod.smsSettings(db); return { s, ok: !!s.on_sale && !!ctx.smsProvider }; };
  const defaultSender = () => cfg.termii?.defaultSender || "";
  const toList = (to) => (Array.isArray(to) ? to.join("\n") : String(to ?? ""));
  const senders = async (cid) => [...(defaultSender() ? [defaultSender()] : []), ...(await db.query("SELECT sender_id FROM sms_senders WHERE customer_id = $1 AND status = 'approved' ORDER BY sender_id", [cid])).rows.map((r) => r.sender_id)];

  app.get("/api/v1/sms/senders", v1, async (req) => ({ senders: test(req) ? ["TestSender", ...(await senders(req.customer.id))] : await senders(req.customer.id), ...(test(req) ? { sandbox: true } : {}) }));
  app.post("/api/v1/sms/quote", v1, async (req, reply) => {
    const b = z.object({ to: z.union([z.string(), z.array(z.string())]), message: z.string().min(1).max(1000) }).safeParse(req.body);
    if (!b.success) return bad(reply, 400, "send { to: ['0803…', …], message: '…' }");
    const { s } = await smsOpen();
    const { numbers, invalid } = smsMod.readNumbers(toList(b.data.to));
    const p = smsMod.pages(b.data.message);
    return { recipients: numbers.length, invalid, pages: p, cost: p * numbers.length * Number(s.price_kobo_per_page), currency: "NGN", unit: "kobo" };
  });
  app.post("/api/v1/sms", v1, async (req, reply) => {
    if (!(await limitBy(reply, `api-sms:${req.customer.id}`, 30))) return;
    const b = z.object({ to: z.union([z.string().max(1_500_000), z.array(z.string()).max(10000)]), from: z.string().trim().max(11), message: z.string().trim().min(1).max(1000) }).safeParse(req.body);
    if (!b.success) return bad(reply, 400, "send { to: ['08031234567', …], from: 'YourSender', message: 'Hello' }");
    const { numbers, invalid } = smsMod.readNumbers(toList(b.data.to));
    if (!numbers.length) return bad(reply, 400, "add at least one valid Nigerian phone number (e.g. 08031234567 or 2348031234567)");
    if (numbers.length > 10000) return bad(reply, 400, "up to 10,000 numbers per request");
    const p = smsMod.pages(b.data.message);
    if (p > 6) return bad(reply, 400, "that message is too long — keep it under 6 pages (about 900 characters)");
    if (test(req)) {
      const { s } = await smsOpen();
      if (b.data.from !== "TestSender" && !(await senders(req.customer.id)).includes(b.data.from)) return bad(reply, 400, "in the sandbox use from: 'TestSender' (or one of your approved sender names)");
      return sbBuy(req, reply, async () => ({ amount: p * numbers.length * Number(s.price_kobo_per_page), description: `SMS to ${numbers.length} number${numbers.length === 1 ? "" : "s"} (${p} page${p === 1 ? "" : "s"})`,
        apply: async () => {} }));
    }
    const { ok } = await smsOpen();
    if (!ok) return bad(reply, 503, "the SMS API isn't open yet — build against your test key (rc_test_…) meanwhile");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    if (!(await senders(req.customer.id)).includes(b.data.from)) return bad(reply, 400, "use one of your approved sender names (GET /api/v1/sms/senders; request new ones in Account → Bulk SMS)");
    const k = String(req.headers["idempotency-key"] || "");
    if (!/^[\w-]{8,64}$/.test(k)) return bad(reply, 400, "send an Idempotency-Key header (8–64 letters, numbers, - or _) so a retried request can't send twice");
    try {
      const c = await smsMod.sendCampaign(ctx, req.customer.id, { sender: b.data.from, message: b.data.message, numbers, idemKey: `api-${k}` });
      return reply.code(201).send({ id: c.id, status: c.status, ...(c.send_at ? { sendAt: c.send_at, note: "networks drop bulk SMS between 8pm and 8am — this goes at 8am and is charged then" } : {}), recipients: c.recipients, sent: c.sent, failed: c.failed, pages: c.pages, cost: Number(c.cost), refunded: Number(c.refunded), invalid,
        wallet: { balance: await balance(db, req.customer.id) } });
    } catch (e) { return bad(reply, e.statusCode ?? 500, e.message); }
  });
  app.get("/api/v1/sms/:id", v1, async (req, reply) => {
    if (test(req)) return bad(reply, 404, "sandbox sends aren't kept — the answer to POST /api/v1/sms is the whole result");
    const { rows: [c] } = await db.query("SELECT * FROM sms_campaigns WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    if (!c) return bad(reply, 404, "SMS not found");
    return { id: c.id, status: c.status, sendAt: c.send_at ?? null, note: c.note ?? null, from: c.sender, recipients: c.recipients, sent: c.sent, failed: c.failed, pages: c.pages, cost: Number(c.cost), refunded: Number(c.refunded), createdAt: c.created_at };
  });

  app.post("/api/v1/sms/:id/cancel", v1, async (req, reply) => {
    if (test(req)) return bad(reply, 404, "sandbox sends aren't kept");
    const c = await smsMod.cancelScheduled(db, req.customer.id, req.params.id);
    if (!c) return bad(reply, 409, "that send isn't waiting any more");
    return { id: c.id, status: c.status };
  });

  // ---------- Website check API (lib/doctor/scan.js) ----------
  // The AI Website Doctor's public checks for any domain, as data: availability, SSL, security headers, SEO, broken
  // links, missing files, mixed content and the 3G page weight. quick = availability + SSL only. Paid per check from
  // the wallet (settings.check_api); a check that can't run at all is refunded. Private-file probing is never done here.
  const scanMod = await import("../lib/doctor/scan.js");
  const checkSettings = async () => ({ on_sale: false, price_full_kobo: 5000, price_quick_kobo: 1000, ...((await db.query("SELECT value FROM settings WHERE key = 'check_api'")).rows[0]?.value ?? {}) });
  const runCheck = ctx.checkScan ?? ((domain, full) => scanMod.scan(domain, { full, allowPrivate: false })); // ctx.checkScan: tests only
  const checkOut = (domain, r, full) => ({ domain, checkedAt: new Date().toISOString(), type: full ? "full" : "quick", status: r.status, health: full ? r.health : undefined, responseMs: r.responseMs,
    ssl: r.facts?.ssl ? { validTo: r.facts.ssl.validTo, daysLeft: r.facts.ssl.daysLeft ?? null, issuer: r.facts.ssl.issuer, error: r.facts.ssl.error ?? null } : null,
    weight: r.facts?.weight ?? null,
    issues: r.issues.map((i) => ({ code: i.code, severity: i.severity, title: i.title, description: i.description, cause: i.cause ?? null, advice: i.advice ?? null, evidence: i.evidence ?? {} })) });
  app.get("/api/v1/checks/prices", v1, async () => { const s = await checkSettings(); return { full: s.price_full_kobo, quick: s.price_quick_kobo, currency: "NGN", unit: "kobo" }; });
  app.post("/api/v1/checks", v1, async (req, reply) => {
    if (!(await limitBy(reply, `api-check:${req.customer.id}`, test(req) ? 10 : 30))) return;
    const b = z.object({ domain: z.string().max(300), type: z.enum(["full", "quick"]).default("full") }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "send { domain: 'example.com', type: 'full' | 'quick' }");
    const domain = scanMod.normaliseDomain(b.data.domain);
    if (!domain) return bad(reply, 400, "send a website address like example.com");
    const full = b.data.type === "full";
    const s = await checkSettings();
    const price = Number(full ? s.price_full_kobo : s.price_quick_kobo);
    if (test(req)) {
      // The sandbox runs a real check and charges the test balance.
      const paid = await db.tx(async (t) => {
        await t.query("INSERT INTO api_sandbox_wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [req.customer.id]);
        const { rows: [w] } = await t.query("SELECT balance FROM api_sandbox_wallets WHERE customer_id = $1 FOR UPDATE", [req.customer.id]);
        if (Number(w.balance) < price) return false;
        await t.query("UPDATE api_sandbox_wallets SET balance = balance - $2 WHERE customer_id = $1", [req.customer.id, price]);
        return true;
      });
      if (!paid) return bad(reply, 402, "not enough in your test balance — POST /api/v1/sandbox/reset");
      const r = await runCheck(domain, full).catch(() => null);
      if (!r) return bad(reply, 424, `we couldn't check ${domain} just now`);
      return { ...checkOut(domain, r, full), cost: price, sandbox: true, wallet: { balance: await sbBalance(req.customer.id) } };
    }
    if (!s.on_sale) return bad(reply, 503, "the Website check API isn't open yet — build against your test key (rc_test_…) meanwhile");
    try { await db.tx((t) => walletMove(t, req.customer.id, -price, "charge", `Website check (${b.data.type}) of ${domain}`)); }
    catch (e) { return bad(reply, e.statusCode ?? 402, e.message); }
    const r = await runCheck(domain, full).catch(() => null);
    if (!r) {
      await db.tx((t) => walletMove(t, req.customer.id, price, "refund", `Refund: website check of ${domain} couldn't run`));
      return bad(reply, 424, `we couldn't check ${domain} just now — you weren't charged`);
    }
    return { ...checkOut(domain, r, full), cost: price, wallet: { balance: await balance(db, req.customer.id) } };
  });

  // ---------- AI API (lib/ai-api.js) ----------
  // Images from Runware models, paid per image from the wallet (settings.ai_api). Our Runware key never leaves the server.
  // Test keys get a sample picture and are charged the test balance; Runware isn't called.
  const ai = await import("../lib/ai-api.js");
  const aiRow = async (cid, id) => (await db.query("SELECT * FROM api_ai_images WHERE customer_id = $1 AND id::text = $2", [cid, String(id)])).rows[0];
  // For the public AI API page (portal/web app/ai-api): open or not, and today's prices. Nothing private.
  app.get("/api/public/ai-api", { config: { public: true } }, async () => {
    const s = await ai.aiSettings(db);
    return { open: !!s.on_sale, price: Number(s.price_kobo), priceLarge: Number(s.price_large_kobo), dailyLimit: Number(s.daily_cap_kobo),
      video: { open: !!(s.on_sale && s.video_on), perSecond: Number(s.video_kobo_per_second) },
      voice: { open: !!(s.on_sale && s.voice_on), per1000Characters: Number(s.voice_kobo_per_1k ?? 10000), minimum: Number(s.voice_min_kobo ?? 500) },
      models: Object.entries(ai.MODELS).map(([id, m]) => ({ id, name: m.name, by: m.by })), formats: Object.keys(ai.FORMATS), maxImages: ai.MAX_IMAGES };
  });
  app.get("/api/v1/ai/models", v1, async () => {
    const s = await ai.aiSettings(db);
    return { models: Object.entries(ai.MODELS).map(([id, m]) => ({ id, name: m.name, by: m.by, type: "image", width: [m.min, m.max], height: [m.min, m.max], multipleOf: m.step,
      price: { upTo1Megapixel: Number(s.price_kobo), larger: Number(s.price_large_kobo) } })), formats: Object.keys(ai.FORMATS), maxImages: ai.MAX_IMAGES,
      dailyLimit: Number(s.daily_cap_kobo), currency: "NGN", unit: "kobo", open: !!s.on_sale,
      video: { open: !!(s.on_sale && s.video_on), perSecond: { "480p": Number(s.video_kobo_per_second), "720p": Number(s.video_kobo_per_second) * 2 }, seconds: [5, 60], stepSeconds: 5, ratios: ["9:16", "16:9", "1:1"], languages: ["en", "pcm", "yo", "ig", "ha"] } };
  });
  // What this account has spent on AI images and its limits (kobo). Test keys spend pretend money, so they see zeros.
  app.get("/api/v1/ai/usage", v1, async (req) => aiUsage(req.customer.id, test(req)));
  async function aiUsage(customerId, sandbox = false) {
    const s = await ai.aiSettings(db);
    const l = await ai.accountLimits(db, s, customerId);
    return { currency: "NGN", unit: "kobo", today: sandbox ? 0 : await ai.spentToday(db, customerId), thisMonth: sandbox ? 0 : await ai.spentThisMonth(db, customerId),
      limits: { daily: l.daily, monthly: l.monthly, yourDaily: l.ownDaily, maxDaily: l.maxDaily }, resets: "midnight Lagos time (WAT)" };
  }

  app.get("/api/v1/ai/images/:id", v1, async (req, reply) => {
    const row = await aiRow(req.customer.id, req.params.id).catch(() => null);
    return row ? ai.imageOut(row) : bad(reply, 404, "no image request with that id on your account");
  });
  app.post("/api/v1/ai/images", v1, async (req, reply) => {
    if (!(await limitBy(reply, `api-ai:${req.customer.id}`, 20))) return;
    const r = ai.readImageRequest(req.body);
    if (r.error) return bad(reply, 400, r.error);
    const k = req.headers["idempotency-key"] === undefined ? null : String(req.headers["idempotency-key"]);
    if (k !== null && !/^[\w-]{8,64}$/.test(k)) return bad(reply, 400, "Idempotency-Key must be 8–64 letters, numbers, - or _");
    const mode = test(req) ? "test" : "live";
    if (k) {
      const { rows: [prior] } = await db.query("SELECT * FROM api_ai_images WHERE customer_id = $1 AND idem_key = $2", [req.customer.id, k]);
      if (prior) return reply.code(prior.status === "done" || prior.status === "partial" ? 201 : 200).send(ai.imageOut(prior, { repeated: true }));
    }
    const s = await ai.aiSettings(db);
    const each = ai.priceEach(s, r.width, r.height), total = each * r.count;
    const insert = (t, cost) => t.query(`INSERT INTO api_ai_images (customer_id, mode, idem_key, model, prompt, width, height, count, cost) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [req.customer.id, mode, k, r.model, r.prompt.slice(0, 3000), r.width, r.height, r.count, cost]);
    if (mode === "test") {
      const row = await db.tx(async (t) => {
        await t.query("INSERT INTO api_sandbox_wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [req.customer.id]);
        const { rows: [w] } = await t.query("SELECT balance FROM api_sandbox_wallets WHERE customer_id = $1 FOR UPDATE", [req.customer.id]);
        if (Number(w.balance) < total) return null;
        await t.query("UPDATE api_sandbox_wallets SET balance = balance - $2 WHERE customer_id = $1", [req.customer.id, total]);
        const { rows: [x] } = await insert(t, total);
        const images = Array.from({ length: r.count }, () => ({ url: `${(cfg.portalUrl || "").replace(/\/$/, "")}/og-image.png` }));
        return (await t.query("UPDATE api_ai_images SET status = 'done', images = $2 WHERE id = $1 RETURNING *", [x.id, JSON.stringify(images)])).rows[0];
      });
      if (!row) return bad(reply, 402, "not enough in your test balance — POST /api/v1/sandbox/reset");
      return reply.code(201).send(ai.imageOut(row, { sandbox: true, note: "Sandbox: a sample picture, no image was made and no money moved.", wallet: { balance: await sbBalance(req.customer.id) } }));
    }
    if (!s.on_sale) return bad(reply, 503, "the AI API isn't open yet — build against your test key (rc_test_…) meanwhile");
    if (!cfg.runware?.apiKey) return bad(reply, 503, "the AI API isn't ready just now — try again later");
    // Spending limits: the developer's own (day/month), ours per account, and ours for everyone together.
    const lim = await ai.checkLimits(db, s, req.customer.id, total);
    if (lim) {
      if (lim.platform) await ai.limitAlerts(ctx, s, req.customer.id, { blocked: true }).catch(() => {});
      return bad(reply, lim.status, lim.error);
    }
    let row;
    try {
      row = await db.tx(async (t) => {
        await walletMove(t, req.customer.id, -total, "charge", `AI images: ${r.count} × ${ai.MODELS[r.model].name} ${r.width}×${r.height}`);
        return (await insert(t, total)).rows[0];
      });
    } catch (e) {
      if (e.code === "23505" && k) { const { rows: [prior] } = await db.query("SELECT * FROM api_ai_images WHERE customer_id = $1 AND idem_key = $2", [req.customer.id, k]); if (prior) return reply.code(200).send(ai.imageOut(prior, { repeated: true })); }
      return bad(reply, e.statusCode ?? 402, e.message);
    }
    const out = await (ctx.runwareImages ?? ai.runwareImages)(cfg, r); // ctx.runwareImages: tests only
    const got = Math.min(out.images.length, r.count);
    const refund = (r.count - got) * each;
    if (refund > 0) await db.tx((t) => walletMove(t, req.customer.id, refund, "refund", got ? `Refund: ${r.count - got} AI image(s) not made` : "Refund: AI images not made"));
    const status = got === r.count ? "done" : got ? "partial" : out.rejected ? "rejected" : "failed";
    ({ rows: [row] } = await db.query("UPDATE api_ai_images SET status = $2, images = $3, cost = $4, provider_cost = $5, error = $6 WHERE id = $1 RETURNING *",
      [row.id, status, JSON.stringify(out.images.slice(0, r.count)), total - refund, out.cost || null, out.error ?? null]));
    const wallet = { balance: await balance(db, req.customer.id) };
    if (total - refund > 0) await ai.limitAlerts(ctx, s, req.customer.id).catch((e) => req.log.warn({ err: e.message }, "ai limit alerts"));
    if (status === "rejected") return reply.code(422).send({ ...ai.imageOut(row), error: "the prompt was refused by the safety check — you weren't charged", wallet });
    if (status === "failed") return reply.code(424).send({ ...ai.imageOut(row), error: "the images couldn't be made just now — you weren't charged", wallet });
    return reply.code(201).send(ai.imageOut(row, { wallet }));
  });

  // ---------- AI API: videos (lib/ai-video.js; Vidora films them) ----------
  const av = await import("../lib/ai-video.js");
  const vidRow = async (cid, id) => (await db.query("SELECT * FROM api_ai_videos WHERE customer_id = $1 AND id::text = $2", [cid, String(id)])).rows[0];
  const vOut = (row, extra) => av.videoOut(row, cfg.portalUrl, extra);
  app.post("/api/v1/ai/videos", v1, async (req, reply) => {
    if (!(await limitBy(reply, `api-aiv:${req.customer.id}`, 10))) return;
    const r = av.readVideoRequest(req.body);
    if (r.error) return bad(reply, 400, r.error);
    const k = req.headers["idempotency-key"] === undefined ? null : String(req.headers["idempotency-key"]);
    if (k !== null && !/^[\w-]{8,64}$/.test(k)) return bad(reply, 400, "Idempotency-Key must be 8–64 letters, numbers, - or _");
    const mode = test(req) ? "test" : "live";
    if (k) {
      const { rows: [prior] } = await db.query("SELECT * FROM api_ai_videos WHERE customer_id = $1 AND idem_key = $2", [req.customer.id, k]);
      if (prior) return reply.code(200).send(vOut(prior, { repeated: true }));
    }
    const s = await ai.aiSettings(db);
    const total = av.videoPrice(s, r.seconds, r.resolution);
    const reference = av.newReference();
    const insert = (t, status) => t.query(`INSERT INTO api_ai_videos (customer_id, mode, idem_key, prompt, seconds, ratio, resolution, language, voice, cost, reference, status, progress, finished_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [req.customer.id, mode, k, r.prompt, r.seconds, r.ratio, r.resolution, r.language, r.voice, total, reference, status, status === "done" ? 100 : 0, status === "done" ? new Date() : null]);
    // Sandbox: pretend money, nothing filmed.
    if (mode === "test") {
      const row = await db.tx(async (t) => {
        await t.query("INSERT INTO api_sandbox_wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [req.customer.id]);
        const { rows: [w] } = await t.query("SELECT balance FROM api_sandbox_wallets WHERE customer_id = $1 FOR UPDATE", [req.customer.id]);
        if (Number(w.balance) < total) return null;
        await t.query("UPDATE api_sandbox_wallets SET balance = balance - $2 WHERE customer_id = $1", [req.customer.id, total]);
        return (await insert(t, "done")).rows[0];
      });
      if (!row) return bad(reply, 402, "not enough in your test balance — POST /api/v1/sandbox/reset");
      return reply.code(202).send(vOut(row, { sandbox: true, note: "Sandbox: no video was made and no money moved. Live keys return a download url when the video is ready.", wallet: { balance: await sbBalance(req.customer.id) } }));
    }
    if (!s.on_sale || !s.video_on) return bad(reply, 503, "AI video isn't open yet — build against your test key (rc_test_…) meanwhile");
    if (!cfg.vidora?.token) return bad(reply, 503, "AI video isn't ready just now — try again later");
    const lim = await ai.checkLimits(db, s, req.customer.id, total);
    if (lim) {
      if (lim.platform) await ai.limitAlerts(ctx, s, req.customer.id, { blocked: true }).catch(() => {});
      return bad(reply, lim.status, lim.error);
    }
    let row;
    try {
      row = await db.tx(async (t) => {
        await walletMove(t, req.customer.id, -total, "charge", `AI video: ${r.seconds} s, ${r.resolution}, ${r.ratio}`);
        return (await insert(t, "working")).rows[0];
      });
    } catch (e) {
      if (e.code === "23505" && k) { const { rows: [prior] } = await db.query("SELECT * FROM api_ai_videos WHERE customer_id = $1 AND idem_key = $2", [req.customer.id, k]); if (prior) return reply.code(200).send(vOut(prior, { repeated: true })); }
      return bad(reply, e.statusCode ?? 402, e.message);
    }
    const { rows: [cust] } = await db.query("SELECT email, name FROM customers WHERE id = $1", [req.customer.id]);
    const v = await av.vidora(ctx, "POST", "/video", { email: cust.email, name: cust.name ?? "", reference, idea: r.prompt, seconds: r.seconds, ratio: r.ratio, resolution: r.resolution, language: r.language, voice: r.voice });
    if (!v.ok) {
      // Not started: give the money back. A lost answer (timeout) is left working: the sweep asks Vidora and settles it.
      if (v.status === 0) return reply.code(202).send(vOut(row, { wallet: { balance: await balance(db, req.customer.id) } }));
      const refused = v.status === 422;
      await db.tx(async (t) => {
        const { rowCount } = await t.query("UPDATE api_ai_videos SET status = $2, error = $3, cost = 0, finished_at = now() WHERE id = $1 AND status = 'working'", [row.id, refused ? "rejected" : "failed", refused ? "the prompt was refused by the safety check — you weren't charged" : "the video couldn't be started — you weren't charged"]);
        if (rowCount) await walletMove(t, req.customer.id, total, "refund", "Refund: AI video not made");
      });
      row = await vidRow(req.customer.id, row.id);
      const wallet = { balance: await balance(db, req.customer.id) };
      return reply.code(refused ? 422 : 424).send({ ...vOut(row), error: row.error, wallet });
    }
    await ai.limitAlerts(ctx, s, req.customer.id).catch((e) => req.log.warn({ err: e.message }, "ai limit alerts"));
    return reply.code(202).send(vOut(row, { wallet: { balance: await balance(db, req.customer.id) }, note: "Filming takes a few minutes. Ask GET /api/v1/ai/videos/{id} every 15 seconds or so." }));
  });
  app.get("/api/v1/ai/videos/:id", v1, async (req, reply) => {
    let row = await vidRow(req.customer.id, req.params.id).catch(() => null);
    if (!row) return bad(reply, 404, "no video request with that id on your account");
    row = await av.syncVideo(ctx, row);
    return vOut(row);
  });
  app.get("/api/v1/ai/videos/:id/file", v1, async (req, reply) => {
    const row = await vidRow(req.customer.id, req.params.id).catch(() => null);
    if (!row || !["done", "partial"].includes(row.status) || row.mode !== "live") return bad(reply, 404, "no finished video with that id on your account");
    const v = cfg.vidora ?? {};
    let res;
    try {
      res = await (ctx.vidoraFetch ?? fetch)(`${v.url}/api/service/video/${row.reference}/file`, { headers: { "x-royalman-token": v.token, ...(req.headers.range ? { range: String(req.headers.range) } : {}) }, signal: AbortSignal.timeout(120_000) });
    } catch { return bad(reply, 424, "the video file can't be fetched just now — try again in a minute"); }
    if (!res.ok || !res.body) return bad(reply, res.status === 404 ? 404 : 424, res.status === 404 ? "the video file is no longer available" : "the video file can't be fetched just now — try again in a minute");
    reply.code(res.status).header("content-type", res.headers.get("content-type") || "video/mp4").header("accept-ranges", "bytes")
      .header("content-disposition", `attachment; filename="royalman-ai-video-${row.id.slice(0, 8)}.mp4"`);
    for (const h of ["content-length", "content-range"]) if (res.headers.get(h)) reply.header(h, res.headers.get(h));
    const { Readable } = await import("node:stream");
    return reply.send(Readable.fromWeb(res.body));
  });

  // ---------- AI API: voices (lib/ai-voice.js; Gemini voice models) ----------
  // Text read aloud, paid per 1,000 characters from the wallet, under the same AI spending limits. The audio goes
  // straight back (WAV) and isn't kept. The account page (Account → AI voice) uses the same path as the API.
  const voice = await import("../lib/ai-voice.js");
  const voiceInfo = (s) => ({ open: !!(s.on_sale && s.voice_on), per1000Characters: Number(s.voice_kobo_per_1k), minimum: Number(s.voice_min_kobo), maxCharacters: voice.MAX_CHARS,
    voices: Object.entries(voice.VOICES).map(([id, v]) => ({ id, label: v.label })), languages: Object.entries(voice.LANGUAGES).map(([id, l]) => ({ id, name: l.name })), accents: Object.keys(voice.ACCENTS), format: "wav" });
  // { code, error } or { code, row, wav, wallet }.
  async function makeSpeech(customerId, mode, r, via) {
    const s = await ai.aiSettings(db);
    const total = voice.voicePrice(s, r.chars);
    const insert = (t, status, cost, extra = {}) => t.query(`INSERT INTO api_ai_voices (customer_id, mode, via, voice, language, accent, chars, cost, status, seconds, model)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [customerId, mode, via, r.voice, r.language, r.accent, r.chars, cost, status, extra.seconds ?? null, extra.model ?? null]);
    if (mode === "test") {
      const row = await db.tx(async (t) => {
        await t.query("INSERT INTO api_sandbox_wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [customerId]);
        const { rows: [w] } = await t.query("SELECT balance FROM api_sandbox_wallets WHERE customer_id = $1 FOR UPDATE", [customerId]);
        if (Number(w.balance) < total) return null;
        await t.query("UPDATE api_sandbox_wallets SET balance = balance - $2 WHERE customer_id = $1", [customerId, total]);
        return (await insert(t, "done", total, { seconds: 0.5 })).rows[0];
      });
      if (!row) return { code: 402, error: "not enough in your test balance — POST /api/v1/sandbox/reset" };
      return { code: 201, row, wav: voice.sampleWav(), wallet: await sbBalance(customerId), sandbox: true };
    }
    if (!s.on_sale || !s.voice_on) return { code: 503, error: "AI voices aren't open yet — build against your test key (rc_test_…) meanwhile" };
    if (!cfg.aiVisibility?.geminiKey) return { code: 503, error: "AI voices aren't ready just now — try again later" };
    const lim = await ai.checkLimits(db, s, customerId, total);
    if (lim) {
      if (lim.platform) await ai.limitAlerts(ctx, s, customerId, { blocked: true }).catch(() => {});
      return { code: lim.status, error: lim.error };
    }
    let row;
    try {
      row = await db.tx(async (t) => {
        await walletMove(t, customerId, -total, "charge", `AI voice: ${r.chars.toLocaleString("en-NG")} characters (${voice.VOICES[r.voice].label})`);
        return (await insert(t, "working", total)).rows[0];
      });
    } catch (e) { return { code: e.statusCode ?? 402, error: e.message }; }
    const out = await (ctx.speakVoice ?? voice.speak)(cfg, r); // ctx.speakVoice: tests only
    if (!out.wav) {
      await db.tx(async (t) => {
        await t.query("UPDATE api_ai_voices SET status = 'failed', cost = 0, error = $2 WHERE id = $1", [row.id, out.error ?? "failed"]);
        await walletMove(t, customerId, total, "refund", "Refund: AI voice not made");
      });
      if (out.quota) ctx.log?.warn?.({ err: out.error }, "AI voice: Gemini quota reached");
      return { code: out.quota ? 503 : 424, error: out.quota ? "the voice service is busy just now — you weren't charged, please try again in a few minutes" : "the voice couldn't be made just now — you weren't charged" };
    }
    ({ rows: [row] } = await db.query("UPDATE api_ai_voices SET status = 'done', seconds = $2, model = $3 WHERE id = $1 RETURNING *", [row.id, out.seconds, out.model]));
    await ai.limitAlerts(ctx, s, customerId).catch((e) => ctx.log?.warn?.({ err: e.message }, "ai limit alerts"));
    return { code: 201, row, wav: out.wav, wallet: await balance(db, customerId) };
  }
  app.get("/api/v1/ai/voices", v1, async () => ({ ...voiceInfo(await ai.aiSettings(db)), currency: "NGN", unit: "kobo" }));
  // The audio comes back as the answer itself (audio/wav); the cost and balance are in the headers.
  app.post("/api/v1/ai/speech", v1, async (req, reply) => {
    if (!(await limitBy(reply, `api-aiv-speech:${req.customer.id}`, 30))) return;
    const r = voice.readVoiceRequest(req.body);
    if (r.error) return bad(reply, 400, r.error);
    const m = await makeSpeech(req.customer.id, test(req) ? "test" : "live", r, "api");
    if (m.error) return bad(reply, m.code, m.error);
    reply.code(201).header("content-type", "audio/wav").header("content-disposition", `attachment; filename="royalman-voice-${m.row.id.slice(0, 8)}.wav"`)
      .header("x-royalman-id", m.row.id).header("x-royalman-cost", String(m.row.cost)).header("x-royalman-seconds", String(m.row.seconds ?? "")).header("x-royalman-balance", String(m.wallet));
    if (m.sandbox) reply.header("x-royalman-sandbox", "true");
    return reply.send(m.wav);
  });
  app.get("/api/v1/ai/speech/:id", v1, async (req, reply) => {
    const row = (await db.query("SELECT * FROM api_ai_voices WHERE customer_id = $1 AND id::text = $2", [req.customer.id, String(req.params.id)]).catch(() => ({ rows: [] }))).rows[0];
    return row ? voice.voiceOut(row, { note: "the audio is sent once, in the answer to POST /api/v1/ai/speech, and isn't kept" }) : bad(reply, 404, "no voice request with that id on your account");
  });
  // Account → AI voice (the website tool): the same, paid from the real wallet, with the audio as base64.
  app.get("/api/account/voice", { config: { customer: true } }, async (req) => {
    const { rows } = await db.query("SELECT * FROM api_ai_voices WHERE customer_id = $1 AND mode = 'live' ORDER BY created_at DESC LIMIT 10", [req.customer.id]);
    return { ...voiceInfo(await ai.aiSettings(db)), balance: await balance(db, req.customer.id), recent: rows.map((x) => voice.voiceOut(x)) };
  });
  app.post("/api/account/voice", { config: { customer: true } }, async (req, reply) => {
    if (!(await limitBy(reply, `account-voice:${req.customer.id}`, 10))) return;
    const r = voice.readVoiceRequest(req.body);
    if (r.error) return bad(reply, 400, r.error);
    const m = await makeSpeech(req.customer.id, "live", r, "account");
    if (m.error) return bad(reply, m.code, m.error);
    return reply.code(201).send({ ...voice.voiceOut(m.row), audio: m.wav.toString("base64"), mime: "audio/wav", balance: m.wallet });
  });

  // ---------- OTP / verification API ----------
  // One call sends a code by SMS (Royalman's approved sender) or WhatsApp (the approved authentication template);
  // a second call checks it. Codes are stored hashed, used once, expire, and allow 5 tries. Paid per code sent;
  // a code that can't be sent is refunded. Test keys get the code back in the answer and nothing is sent.
  const otpSettings = async () => ({ on_sale: false, price_sms_kobo: 1200, price_wa_kobo: 2500, sender: "", ...((await db.query("SELECT value FROM settings WHERE key = 'otp_api'")).rows[0]?.value ?? {}) });
  const waSettings = async () => ({ on_sale: false, price_kobo: 2500, daily_cap: 1000, lang: "en", templates: {}, ...((await db.query("SELECT value FROM settings WHERE key = 'wa_api'")).rows[0]?.value ?? {}) });
  // Nigerian numbers (0803…/234803…) for SMS; WhatsApp also takes any international number with its country code.
  const phoneOf = (to, channel) => {
    const ng = smsMod.readNumbers(String(to ?? "")).numbers;
    if (ng.length === 1) return ng[0];
    const d = String(to ?? "").replace(/[\s()+-]/g, "");
    return channel === "whatsapp" && /^[1-9]\d{7,14}$/.test(d) ? d : null;
  };
  const otpHash = (id, code) => sha256(`${id}:${code}`);
  const showPhone = (p) => (p.startsWith("234") ? `0${p.slice(3)}` : `+${p}`);

  app.get("/api/v1/otp/prices", v1, async () => { const s = await otpSettings(); return { sms: s.price_sms_kobo, whatsapp: s.price_wa_kobo, currency: "NGN", unit: "kobo" }; });
  app.post("/api/v1/otp", v1, async (req, reply) => {
    if (!(await limitBy(reply, `api-otp:${req.customer.id}`, 60))) return;
    const b = z.object({ to: z.string().max(30), channel: z.enum(["sms", "whatsapp"]).default("sms"), brand: z.string().trim().max(20).optional(),
      length: z.number().int().min(4).max(8).default(6), expiresIn: z.number().int().min(1).max(30).default(10) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "send { to: '08031234567', channel: 'sms' | 'whatsapp', brand?: 'YourApp', length?: 6, expiresIn?: 10 }");
    const { channel, length, expiresIn } = b.data;
    const phone = phoneOf(b.data.to, channel);
    if (!phone) return bad(reply, 400, channel === "sms" ? "send one Nigerian phone number (e.g. 08031234567)" : "send one phone number with its country code (e.g. 2348031234567)");
    const brand = (b.data.brand ?? "").replace(/[^\w .&'-]/g, "").trim();
    const mode = test(req) ? "test" : "live";
    // No more than 5 codes to one number an hour — stops someone using your app to flood a phone (or your wallet).
    const { rows: [recent] } = await db.query("SELECT count(*)::int AS n FROM api_otps WHERE customer_id = $1 AND phone = $2 AND mode = $3 AND created_at > now() - interval '1 hour'", [req.customer.id, phone, mode]);
    if (recent.n >= 5) return bad(reply, 429, "5 codes were already sent to this number in the last hour — try again later");
    const s = await otpSettings();
    const price = Number(channel === "sms" ? s.price_sms_kobo : s.price_wa_kobo);
    const id = crypto.randomUUID();
    const code = String(crypto.randomInt(10 ** (length - 1), 10 ** length));
    const expiresAt = new Date(Date.now() + expiresIn * 60_000);
    const row = (t, status) => t.query("INSERT INTO api_otps (id, customer_id, mode, phone, channel, code_hash, expires_at, cost, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [id, req.customer.id, mode, phone, channel, otpHash(id, code), expiresAt, price, status]);
    const answer = { id, to: showPhone(phone), channel, expiresAt: expiresAt.toISOString(), cost: price };
    if (mode === "test") {
      const ok = await db.tx(async (t) => {
        await t.query("INSERT INTO api_sandbox_wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [req.customer.id]);
        const { rows: [w] } = await t.query("SELECT balance FROM api_sandbox_wallets WHERE customer_id = $1 FOR UPDATE", [req.customer.id]);
        if (Number(w.balance) < price) return false;
        await t.query("UPDATE api_sandbox_wallets SET balance = balance - $2 WHERE customer_id = $1", [req.customer.id, price]);
        await row(t, "sent");
        return true;
      });
      if (!ok) return bad(reply, 402, "not enough in your test balance — POST /api/v1/sandbox/reset");
      return reply.code(201).send({ ...answer, sandbox: true, code, note: "Sandbox: nothing was sent — the code is in this answer so you can test /otp/verify.", wallet: { balance: await sbBalance(req.customer.id) } });
    }
    if (!s.on_sale) return bad(reply, 503, "the OTP API isn't open yet — build against your test key (rc_test_…) meanwhile");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    const sender = s.sender || defaultSender();
    const wa = await waSettings();
    if (channel === "sms" && !(ctx.smsProvider && sender)) return bad(reply, 503, "codes by SMS aren't available right now — try channel: 'whatsapp'");
    if (channel === "whatsapp" && !(ctx.whatsapp?.configured && wa.templates?.otp)) return bad(reply, 503, "codes by WhatsApp aren't available yet — use channel: 'sms'");
    try { await db.tx(async (t) => { await walletMove(t, req.customer.id, -price, "charge", `OTP code by ${channel === "sms" ? "SMS" : "WhatsApp"} to ${showPhone(phone)}`); await row(t, "sent"); }); }
    catch (e) { return bad(reply, e.statusCode ?? 402, e.message); }
    try {
      if (channel === "sms") await ctx.smsProvider.send({ to: [phone], from: sender, sms: `${brand ? `${brand}: ` : ""}Your verification code is ${code}. It expires in ${expiresIn} minute${expiresIn === 1 ? "" : "s"}. Don't share it with anyone.`, channel: "dnd" });
      else await ctx.whatsapp.sendTemplate(phone, wa.templates.otp, [code], { lang: wa.lang, buttonParam: code });
    } catch (e) {
      ctx.log?.warn?.({ err: e.message }, "otp not sent");
      await db.tx(async (t) => { await walletMove(t, req.customer.id, price, "refund", `Refund: OTP to ${showPhone(phone)} couldn't be sent`); await t.query("UPDATE api_otps SET status = 'failed' WHERE id = $1", [id]); });
      return bad(reply, 424, "the code couldn't be sent just now — you weren't charged");
    }
    return reply.code(201).send({ ...answer, wallet: { balance: await balance(db, req.customer.id) } });
  });
  app.post("/api/v1/otp/verify", v1, async (req, reply) => {
    if (!(await limitBy(reply, `api-otpv:${req.customer.id}`, 120))) return;
    const b = z.object({ id: z.string().uuid(), code: z.string().trim().regex(/^\d{4,8}$/) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "send { id: '<the id from POST /otp>', code: '123456' }");
    const mode = test(req) ? "test" : "live";
    return db.tx(async (t) => {
      const { rows: [o] } = await t.query("SELECT * FROM api_otps WHERE id = $1 AND customer_id = $2 AND mode = $3 FOR UPDATE", [b.data.id, req.customer.id, mode]);
      if (!o) return bad(reply, 404, "no code with that id");
      const no = (reason) => ({ valid: false, reason, attemptsLeft: Math.max(0, 5 - o.attempts) });
      if (o.status === "verified") return no("this code was already used");
      if (o.status === "failed") return no("this code was never delivered");
      if (o.status === "locked" || o.attempts >= 5) return no("too many wrong tries — send a new code");
      if (new Date(o.expires_at) < new Date()) { await t.query("UPDATE api_otps SET status = 'expired' WHERE id = $1", [o.id]); return no("this code has expired — send a new one"); }
      const a = Buffer.from(otpHash(o.id, b.data.code)), w = Buffer.from(o.code_hash);
      if (a.length === w.length && crypto.timingSafeEqual(a, w)) {
        await t.query("UPDATE api_otps SET status = 'verified', verified_at = now() WHERE id = $1", [o.id]);
        return { valid: true, to: showPhone(o.phone) };
      }
      const { rows: [u] } = await t.query("UPDATE api_otps SET attempts = attempts + 1, status = CASE WHEN attempts + 1 >= 5 THEN 'locked' ELSE status END WHERE id = $1 RETURNING attempts", [o.id]);
      return { valid: false, reason: "wrong code", attemptsLeft: Math.max(0, 5 - u.attempts) };
    });
  });

  // ---------- WhatsApp API ----------
  // Messages to customers' own users through Royalman's WhatsApp Business number, using the owner's approved
  // "notice" template ({{1}} = the sender's business name, {{2}} = the message). Meta only allows business-started
  // messages through approved templates. Daily cap per customer protects the number's quality rating.
  app.get("/api/v1/whatsapp/prices", v1, async () => { const s = await waSettings(); return { message: s.price_kobo, dailyLimit: s.daily_cap, currency: "NGN", unit: "kobo" }; });
  app.post("/api/v1/whatsapp", v1, async (req, reply) => {
    if (!(await limitBy(reply, `api-wa:${req.customer.id}`, 60))) return;
    const b = z.object({ to: z.string().max(30), from: z.string().trim().min(2).max(40), message: z.string().trim().min(1).max(600) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "send { to: '2348031234567', from: 'Your business name', message: 'Your order has shipped' }");
    const phone = phoneOf(b.data.to, "whatsapp");
    if (!phone) return bad(reply, 400, "send one phone number with its country code (e.g. 2348031234567)");
    const s = await waSettings();
    const price = Number(s.price_kobo);
    if (test(req)) return sbBuy(req, reply, async () => ({ amount: price, description: `WhatsApp message to ${showPhone(phone)}`, apply: async () => {} }));
    if (!s.on_sale) return bad(reply, 503, "the WhatsApp API isn't open yet — build against your test key (rc_test_…) meanwhile");
    if (!(ctx.whatsapp?.configured && s.templates?.notice)) return bad(reply, 503, "WhatsApp sending is being set up — try again later");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    const k = String(req.headers["idempotency-key"] || "");
    if (!/^[\w-]{8,64}$/.test(k)) return bad(reply, 400, "send an Idempotency-Key header (8–64 letters, numbers, - or _) so a retried request can't send twice");
    const out = (m) => ({ id: m.id, to: showPhone(m.phone), status: m.status, cost: m.status === "failed" ? 0 : Number(m.cost), createdAt: m.created_at });
    const { rows: [prior] } = await db.query("SELECT * FROM api_wa_messages WHERE customer_id = $1 AND idem_key = $2", [req.customer.id, k]);
    if (prior) return reply.code(201).send({ ...out(prior), wallet: { balance: await balance(db, req.customer.id) } });
    const { rows: [today] } = await db.query("SELECT count(*)::int AS n FROM api_wa_messages WHERE customer_id = $1 AND created_at > now() - interval '24 hours' AND status <> 'failed'", [req.customer.id]);
    if (today.n >= Number(s.daily_cap)) return bad(reply, 429, `you've reached today's limit of ${s.daily_cap} WhatsApp messages — ask support to raise it`);
    let m;
    try {
      m = await db.tx(async (t) => {
        await walletMove(t, req.customer.id, -price, "charge", `WhatsApp message to ${showPhone(phone)}`);
        return (await t.query("INSERT INTO api_wa_messages (customer_id, idem_key, phone, template, cost) VALUES ($1,$2,$3,'notice',$4) RETURNING *", [req.customer.id, k, phone, price])).rows[0];
      });
    } catch (e) { return bad(reply, e.statusCode ?? 402, e.message); }
    try {
      const pid = await ctx.whatsapp.sendTemplate(phone, s.templates.notice, [b.data.from, b.data.message], { lang: s.lang });
      m = (await db.query("UPDATE api_wa_messages SET status = 'sent', provider_id = $2 WHERE id = $1 RETURNING *", [m.id, pid])).rows[0];
    } catch (e) {
      m = await db.tx(async (t) => {
        await walletMove(t, req.customer.id, price, "refund", `Refund: WhatsApp to ${showPhone(phone)} not sent`);
        return (await t.query("UPDATE api_wa_messages SET status = 'failed', error = $2 WHERE id = $1 RETURNING *", [m.id, String(e.message).slice(0, 300)])).rows[0];
      });
      return reply.code(424).send({ ...out(m), error: "WhatsApp didn't accept this message — you weren't charged", wallet: { balance: await balance(db, req.customer.id) } });
    }
    return reply.code(201).send({ ...out(m), wallet: { balance: await balance(db, req.customer.id) } });
  });
  app.get("/api/v1/whatsapp/:id", v1, async (req, reply) => {
    if (test(req)) return bad(reply, 404, "sandbox messages aren't kept — the answer to POST /api/v1/whatsapp is the whole result");
    const { rows: [m] } = await db.query("SELECT * FROM api_wa_messages WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    if (!m) return bad(reply, 404, "message not found");
    return { id: m.id, to: showPhone(m.phone), status: m.status, cost: m.status === "failed" ? 0 : Number(m.cost), createdAt: m.created_at };
  });
}
