// Domain & DNS API for developers (migration 022, docs at /developers/api).
//   Account (signed-in): API keys (shown once, stored as a hash) and the naira wallet.
//   /api/v1/* (Authorization: Bearer rc_live_…): prices, availability, register / renew from the wallet,
//   list domains, set nameservers. Every call is scoped to the key's customer; registrations use the same
//   order → payment → registrar path as the website, paid from the wallet.
import crypto from "node:crypto";
import { z } from "zod";
import { sha256 } from "../lib/crypto.js";
import { parseDomain, promoActive } from "../lib/billing.js";
import { balance, payOrderFromWallet } from "../lib/wallet.js";

const KEY_RE = /^rc_live_[A-Za-z0-9]{40}$/;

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
    if (!m || !KEY_RE.test(m[1])) return bad(reply, 401, "send your API key: Authorization: Bearer rc_live_…");
    const { rows: [k] } = await db.query(
      `SELECT k.id AS key_id, c.* FROM customer_api_keys k JOIN customers c ON c.id = k.customer_id WHERE k.key_hash = $1 AND k.revoked_at IS NULL`, [sha256(m[1])]);
    if (!k) return bad(reply, 401, "this API key is not valid (revoked or mistyped)");
    if (k.status === "closed" || k.status === "suspended") return bad(reply, 403, "this account is not active — contact support");
    if (!(await limitBy(reply, `api:${k.key_id}`, 60))) return;
    req.customer = k;
    db.query("UPDATE customer_api_keys SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')", [k.key_id]).catch(() => {});
  });

  // ---------- account: keys and wallet ----------
  app.get("/api/account/developer", { config: { customer: true } }, async (req) => {
    const { rows: keys } = await db.query("SELECT id, name, prefix, created_at, last_used_at FROM customer_api_keys WHERE customer_id = $1 AND revoked_at IS NULL ORDER BY created_at", [req.customer.id]);
    const { rows: tx } = await db.query("SELECT amount, kind, description, balance_after, created_at FROM wallet_tx WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50", [req.customer.id]);
    const { rows: [contact] } = await db.query("SELECT 1 FROM domain_contacts WHERE customer_id = $1 LIMIT 1", [req.customer.id]);
    return {
      open: await open(),
      keys: keys.map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, createdAt: k.created_at, lastUsedAt: k.last_used_at })),
      wallet: { balance: await balance(db, req.customer.id), tx: tx.map((t) => ({ amount: Number(t.amount), kind: t.kind, description: t.description, balanceAfter: Number(t.balance_after), at: t.created_at })) },
      hasContact: !!contact,
      emailVerified: !!req.customer.email_verified_at,
    };
  });

  app.post("/api/account/api-keys", { config: { customer: true } }, async (req, reply) => {
    if (!(await limitBy(reply, `apikey:${req.customer.id}`, 5))) return;
    const { name } = z.object({ name: z.string().trim().min(2).max(40) }).parse(req.body);
    const { rows: [had] } = await db.query("SELECT 1 FROM customer_api_keys WHERE customer_id = $1 LIMIT 1", [req.customer.id]);
    if (!(await open()) && !had) return bad(reply, 400, "the Domain API isn't open yet");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your email address first");
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM customer_api_keys WHERE customer_id = $1 AND revoked_at IS NULL", [req.customer.id]);
    if (n.n >= 5) return bad(reply, 400, "you can have up to 5 keys — revoke one first");
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const bytes = crypto.randomBytes(40);
    const key = "rc_live_" + Array.from(bytes, (b) => alphabet[b % 62]).join("");
    const { rows: [k] } = await db.query("INSERT INTO customer_api_keys (customer_id, name, prefix, key_hash) VALUES ($1,$2,$3,$4) RETURNING id, created_at",
      [req.customer.id, name, key.slice(0, 14), sha256(key)]);
    return reply.code(201).send({ id: k.id, name, prefix: key.slice(0, 14), key, note: "Copy this key now — it won't be shown again." });
  });

  app.delete("/api/account/api-keys/:id", { config: { customer: true } }, async (req, reply) => {
    const { rowCount } = await db.query("UPDATE customer_api_keys SET revoked_at = now() WHERE id = $1 AND customer_id = $2 AND revoked_at IS NULL", [req.params.id, req.customer.id]).catch(() => ({ rowCount: 0 }));
    if (!rowCount) return bad(reply, 404, "not found");
    return { ok: true };
  });

  // ---------- /api/v1 ----------
  const v1 = { config: { public: true, apiKey: true } };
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

  app.get("/api/v1/me", v1, async (req) => ({ email: req.customer.email, name: req.customer.name, wallet: { balance: await balance(db, req.customer.id), currency: "NGN", unit: "kobo" } }));

  app.get("/api/v1/prices", v1, async () => ({ currency: "NGN", unit: "kobo", prices: (await tlds()).map(priceOut) }));

  app.get("/api/v1/domains/check", v1, async (req, reply) => {
    const d = parseDomain(String(req.query.domain || ""));
    if (!d) return bad(reply, 400, "send ?domain=name.tld, e.g. ?domain=mybusiness.com.ng");
    const t = (await tlds()).find((x) => x.tld === d.tld);
    if (!t) return bad(reply, 400, `.${d.tld} is not offered`);
    if (!ctx.registrar) return bad(reply, 503, "domain search is temporarily unavailable");
    let r;
    try { [r] = await ctx.registrar.check(d.label, [d.tld]); } catch { return bad(reply, 503, "the registrar didn't answer — try again in a minute"); }
    return { domain: d.domain, available: !!r?.available, status: r?.available ? "available" : r?.status === "unknown" ? "unknown" : "taken", price: priceOut(t) };
  });

  app.get("/api/v1/domains", v1, async (req) =>
    ({ domains: (await db.query("SELECT * FROM customer_domains WHERE customer_id = $1 ORDER BY name", [req.customer.id])).rows.map(domainOut) }));

  app.get("/api/v1/domains/:name", v1, async (req, reply) => {
    const d = await ownDomain(req, req.params.name);
    return d ? domainOut(d) : bad(reply, 404, "not found in your account");
  });

  app.post("/api/v1/domains", v1, async (req, reply) => {
    const b = z.object({ domain: z.string().max(253), years: z.number().int().min(1).max(10).default(1) }).parse(req.body);
    const { rows: [contact] } = await db.query("SELECT 1 FROM domain_contacts WHERE customer_id = $1 LIMIT 1", [req.customer.id]);
    if (!contact) return bad(reply, 400, "add the registrant contact (name, address, phone) in your account before registering domains");
    return buy(req, reply, [{ kind: "domain_register", domain: b.domain.toLowerCase(), years: b.years }]);
  });

  app.post("/api/v1/domains/:name/renew", v1, async (req, reply) => {
    const b = z.object({ years: z.number().int().min(1).max(10).default(1) }).parse(req.body ?? {});
    if (!(await ownDomain(req, req.params.name))) return bad(reply, 404, "not found in your account");
    return buy(req, reply, [{ kind: "domain_renew", domain: String(req.params.name).toLowerCase(), years: b.years }]);
  });

  app.put("/api/v1/domains/:name/nameservers", v1, async (req, reply) => {
    const { nameservers } = z.object({ nameservers: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]{3,253}$/)).min(2).max(4) }).parse(req.body);
    const d = await ownDomain(req, req.params.name);
    if (!d) return bad(reply, 404, "not found in your account");
    if (d.status !== "active") return bad(reply, 409, `the domain is ${d.status.replace(/_/g, " ")} — nameservers can be set once it's active`);
    if (!ctx.registrar?.forCustomer) return bad(reply, 503, "domain management is temporarily unavailable");
    return ctx.registrar.forCustomer(req.customer.id).setNameservers(d.name, nameservers);
  });

  app.get("/api/v1/wallet", v1, async (req) => {
    const { rows: tx } = await db.query("SELECT amount, kind, description, balance_after, created_at FROM wallet_tx WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50", [req.customer.id]);
    return { balance: await balance(db, req.customer.id), currency: "NGN", unit: "kobo", transactions: tx.map((t) => ({ amount: Number(t.amount), kind: t.kind, description: t.description, balanceAfter: Number(t.balance_after), at: t.created_at })) };
  });
}
