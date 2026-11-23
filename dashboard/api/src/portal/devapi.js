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

const KEY_RE = /^rc_(live|test)_[A-Za-z0-9]{40}$/;
const SANDBOX_START = 100_000_000; // ₦1,000,000 in kobo

export default async function devApiRoutes(app, { ctx }) {
  const { db, cfg, limiter, billing } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const open = async () => (await db.query("SELECT on_sale FROM dev_products WHERE id = 'domain_api'")).rows[0]?.on_sale === true;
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

  app.post("/api/account/api-keys", { config: { customer: true } }, async (req, reply) => {
    if (!(await limitBy(reply, `apikey:${req.customer.id}`, 5))) return;
    const { name, mode } = z.object({ name: z.string().trim().min(2).max(40), mode: z.enum(["live", "test"]).default("live") }).parse(req.body);
    const { rows: [had] } = await db.query("SELECT 1 FROM customer_api_keys WHERE customer_id = $1 LIMIT 1", [req.customer.id]);
    if (!(await open()) && !had) return bad(reply, 400, "the Domain API isn't open yet");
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
}
