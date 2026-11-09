// Registrar adapters behind one interface. Every mutating call is logged to provider_transactions.
//
//   check(label, tlds) → [{ domain, available, status }]
//   costPrices(productKeys) → { [productKey]: { register, renew, transfer } } in the reseller's account currency (major units)
//   ensureCustomer(customer) → providerCustomerId
//   ensureContact(contact, providerCustomerId) → providerContactId
//   register({ domain, years, nameservers, providerCustomerId, providerContactId }) → { orderId }
//   renew({ orderId, years, expiresAt }), transferIn({ domain, authCode, ... }) → { orderId }
//   status(domain) → { exists, orderId, active, expiresAt, nameservers, locked } | { exists: false }
//   setNameservers(orderId, ns[]), lock(orderId, on), authCode(domain)
//
// Errors: RegistrarError (definite: provider said no) vs UncertainError (timeout / network after the request
// may have reached the provider). Callers must reconcile UncertainError with status() before retrying.
import { dynadot } from "./dynadot.js";

export class RegistrarError extends Error { constructor(msg, detail) { super(msg); this.detail = detail; } }
export class UncertainError extends Error { constructor(msg) { super(msg); this.uncertain = true; } }

// The registrar's name as the owner knows it, for alerts and notices ("Top up Dynadot").
export const registrarName = (provider) => ({ resellerclub: "ResellerClub", dynadot: "Dynadot", simulator: "the test registrar" })[provider] ?? provider;

// Nameservers new domains get when the customer doesn't choose any. Set REGISTRAR_DEFAULT_NS to your registrar's
// own DNS servers (shown in the ResellerClub panel) until Royalman runs its own nameservers.
const DEFAULT_NS = (process.env.REGISTRAR_DEFAULT_NS || "ns1.royalmancloud.com,ns2.royalmancloud.com").split(",").map((s) => s.trim()).filter(Boolean);

// ResellerClub currentstatus is e.g. "Active", "InActive" (still processing), "Suspended", "Deleted".
// Exact match only — a substring test would read "InActive" as active.
export const isActiveStatus = (s) => String(s ?? "").trim().toLowerCase() === "active";

function providerPassword() {
  const pick = (set) => set[crypto.getRandomValues(new Uint32Array(1))[0] % set.length];
  const lower = "abcdefghijkmnpqrstuvwxyz", upper = "ABCDEFGHJKLMNPQRSTUVWXYZ", digit = "23456789";
  const chars = [pick(upper), pick(lower), pick(digit), ...Array.from({ length: 9 }, () => pick(lower + upper + digit))];
  return chars.sort(() => crypto.getRandomValues(new Uint32Array(1))[0] - 2 ** 31).join("");
}

// ---------- ResellerClub (HTTP API: https://test.httpapi.com sandbox · https://httpapi.com live) ----------
// UNVERIFIED: written from ResellerClub's public docs; must be exercised against the sandbox with real reseller
// credentials (and this server's IP whitelisted in the reseller panel) before any TLD is enabled.
// balanceCurrency: the currency the account really holds. Verified 2026-11-09: an account whose panel shows
// "USD 13.34" is reported by the API as {"sellingcurrencysymbol":"NGN","sellingcurrencybalance":13.34}.
export function resellerClub({ userId, apiKey, mode = "sandbox", timeoutMs = 25000, balanceCurrency = "" }, log) {
  const base = mode === "live" ? "https://httpapi.com/api" : "https://test.httpapi.com/api";
  async function call(method, path, params, { mutating = false, idemKey, subject } = {}) {
    const q = new URLSearchParams({ "auth-userid": userId, "api-key": apiKey });
    for (const [k, v] of Object.entries(params)) for (const x of [].concat(v)) if (x !== undefined && x !== null) q.append(k, String(x));
    let res, body;
    try {
      res = await fetch(`${base}/${path}${method === "GET" ? `?${q}` : ""}`, {
        method, body: method === "POST" ? q : undefined, signal: AbortSignal.timeout(timeoutMs),
        headers: method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : undefined,
      });
      const text = await res.text();
      try { body = JSON.parse(text); } catch { body = text; }
    } catch (e) {
      await log?.({ op: path, ok: false, idemKey, subject, response: { error: e.message } });
      if (mutating) throw new UncertainError(`no response from registrar for ${path}: ${e.message}`);
      throw new RegistrarError(`registrar unreachable: ${e.message}`);
    }
    if (res.status === 403 && typeof body === "string") {
      // An HTML 403 never comes from the API itself: either Cloudflare (in front of httpapi.com) blocked this
      // internet address, or the reseller IP whitelist rejected it.
      const ray = /Ray ID:\s*([0-9a-f]+)/i.exec(body.replace(/<[^>]+>/g, " "))?.[1];
      const cloudflare = /cloudflare/i.test(body);
      const why = cloudflare
        ? `Cloudflare (ResellerClub's security service) blocked this internet address${ray ? ` — Ray ID ${ray}` : ""}. Use another connection or ask ResellerClub support to unblock it`
        : "this computer's IP address is not on the ResellerClub API whitelist";
      await log?.({ op: path, ok: false, idemKey, subject, httpStatus: 403, response: { error: cloudflare ? "cloudflare block" : "ip not whitelisted", ray } });
      throw new RegistrarError(`ResellerClub refused the connection (403): ${why}`);
    }
    const isErr = !res.ok || (body && typeof body === "object" && String(body.status || "").toUpperCase() === "ERROR");
    await log?.({ op: path, ok: !isErr, idemKey, subject, httpStatus: res.status, response: body });
    if (isErr) {
      // ResellerClub answers validation errors with HTTP 500 + {"status":"ERROR","message":…}: that is a definite "no".
      // Only a 5xx WITHOUT a structured error (gateway/outage) leaves the outcome unknown.
      const structured = body && typeof body === "object" && String(body.status || "").toUpperCase() === "ERROR" && body.message;
      if (res.status >= 500 && mutating && !structured) throw new UncertainError(`registrar ${res.status} on ${path}`);
      throw new RegistrarError(typeof body === "object" ? body.message || body.error || "registrar error" : String(body).slice(0, 200), body);
    }
    return body;
  }
  return {
    kind: "resellerclub", mode,
    async check(label, tlds) {
      const r = await call("GET", "domains/available.json", { "domain-name": label, tlds });
      return tlds.map((t) => {
        const d = `${label}.${t}`;
        const st = r[d]?.status ?? "unknown";
        return { domain: d, available: st === "available", status: st };
      });
    },
    async costPrices() {
      const r = await call("GET", "products/reseller-cost-price.json", {});
      const out = {};
      for (const [key, v] of Object.entries(r)) {
        const first = (o) => (o ? Number(Object.values(o)[0]) : null);
        out[key] = { register: first(v.addnewdomain), renew: first(v.renewdomain), transfer: first(v.addtransferdomain) };
      }
      return out;
    },
    async ensureCustomer(c) {
      const found = await call("GET", "customers/details.json", { username: c.email }).catch((e) => (e instanceof RegistrarError ? null : Promise.reject(e)));
      if (found?.customerid) return String(found.customerid);
      const a = c.address ?? {};
      // Customers never log in to ResellerClub directly; the password just has to meet its rules
      // (verified 2026-10-20: v1 signup accepts 10–12 letters+digits; v2 rejected the same password).
      const id = await call("POST", "customers/signup.json", {
        username: c.email, passwd: providerPassword(), name: c.name, company: c.company || "N/A",
        "address-line-1": a.line1, city: a.city, state: a.state, country: c.country || "NG", zipcode: a.zip || "100001",
        "phone-cc": a.phoneCc || "234", phone: (c.phone || "").replace(/\D/g, "").replace(/^234/, "").replace(/^0/, ""), "lang-pref": "en",
      }, { mutating: true, subject: c.email });
      return String(id);
    },
    async ensureContact(ct, providerCustomerId) {
      const a = ct.address ?? {};
      const id = await call("POST", "contacts/add.json", {
        name: ct.name, company: ct.company || "N/A", email: ct.email, "address-line-1": a.line1, city: a.city, state: a.state,
        country: a.country || "NG", zipcode: a.zip || "100001", "phone-cc": a.phoneCc || "234", phone: (ct.phone || "").replace(/\D/g, "").replace(/^234/, "").replace(/^0/, ""),
        "customer-id": providerCustomerId, type: "Contact",
      }, { mutating: true, subject: ct.email });
      return String(id);
    },
    async register({ domain, years, nameservers, providerCustomerId, providerContactId, idemKey }) {
      const c = providerContactId;
      const r = await call("POST", "domains/register.json", {
        "domain-name": domain, years, ns: nameservers?.length ? nameservers : DEFAULT_NS, "customer-id": providerCustomerId,
        "reg-contact-id": c, "admin-contact-id": c, "tech-contact-id": c, "billing-contact-id": c,
        "invoice-option": "NoInvoice", "protect-privacy": false,
      }, { mutating: true, idemKey, subject: domain });
      if (String(r.actionstatus || r.status || "").toLowerCase() === "failed") throw new RegistrarError(r.actionstatusdesc || "registration failed", r);
      return { orderId: String(r.entityid ?? r.orderid ?? "") };
    },
    async renew({ orderId, years, expiresAt, idemKey, domain }) {
      await call("POST", "domains/renew.json", { "order-id": orderId, years, "exp-date": Math.floor(new Date(expiresAt).getTime() / 1000), "invoice-option": "NoInvoice" }, { mutating: true, idemKey, subject: domain });
    },
    async transferIn({ domain, authCode, providerCustomerId, providerContactId, idemKey }) {
      const c = providerContactId;
      const r = await call("POST", "domains/transfer.json", { "domain-name": domain, "auth-code": authCode, "customer-id": providerCustomerId, "reg-contact-id": c, "admin-contact-id": c, "tech-contact-id": c, "billing-contact-id": c, "invoice-option": "NoInvoice" }, { mutating: true, idemKey, subject: domain });
      return { orderId: String(r.entityid ?? "") };
    },
    async status(domain) {
      let r;
      try { r = await call("GET", "domains/details-by-name.json", { "domain-name": domain, options: "All" }); }
      catch (e) { if (e instanceof RegistrarError && /not\s+(found|exist)|doesn't exist|invalid/i.test(e.message)) return { exists: false }; throw e; }
      return {
        exists: true, orderId: String(r.orderid), active: isActiveStatus(r.currentstatus), providerStatus: r.currentstatus ?? null,
        expiresAt: r.endtime ? new Date(Number(r.endtime) * 1000).toISOString() : null,
        nameservers: [r.ns1, r.ns2, r.ns3, r.ns4].filter(Boolean), locked: Array.isArray(r.orderstatus) ? r.orderstatus.includes("transferlock") : null,
      };
    },
    async setNameservers(orderId, ns, domain) { await call("POST", "domains/modify-ns.json", { "order-id": orderId, ns }, { mutating: true, subject: domain }); },
    async lock(orderId, on, domain) { await call("POST", on ? "domains/enable-theft-protection.json" : "domains/disable-theft-protection.json", { "order-id": orderId }, { mutating: true, subject: domain }); },
    async authCode(domain) { const r = await call("GET", "domains/details-by-name.json", { "domain-name": domain, options: "OrderDetails" }); return r.domsecret ?? null; },
    // Verified 2026-10-21 (live + sandbox): {"sellingcurrencysymbol":"NGN","sellingcurrencybalance":0,"sellingcurrencylockedbalance":0}
    // available = balance minus funds locked for pending orders, in the account's selling currency.
    async balance() {
      const r = await call("GET", "billing/reseller-balance.json", { "reseller-id": userId });
      const num = (v) => (v === undefined || v === null || v === "" ? null : Number(v));
      const total = num(r.sellingcurrencybalance ?? r.accountingcurrencybalance ?? r.balance);
      const locked = num(r.sellingcurrencylockedbalance ?? r.lockedbalance) ?? 0;
      if (total === null || Number.isNaN(total)) throw new RegistrarError(`unexpected balance response: ${JSON.stringify(r).slice(0, 160)}`);
      return { available: total - locked, total, locked, currency: balanceCurrency || (r.sellingcurrencysymbol ?? r.sellingcurrency ?? "USD") };
    },
  };
}

// ---------- Simulator (local development and tests ONLY — refuses to run in production) ----------
// Deterministic: labels containing "taken" are unavailable, "fail" → registrar rejects, "timeout" → no response
// on register but the domain DOES get registered (exercises reconciliation).
export function simulator(cfg) {
  if (cfg.env === "production") throw new Error("The registrar simulator cannot run in production");
  const registered = new Map(); // domain → { orderId, expiresAt, ns, locked }
  return {
    kind: "simulator", mode: "sandbox", registered,
    async check(label, tlds) { return tlds.map((t) => ({ domain: `${label}.${t}`, available: !label.includes("taken") && !registered.has(`${label}.${t}`), status: label.includes("taken") || registered.has(`${label}.${t}`) ? "regthroughothers" : "available" })); },
    async costPrices() { return { dotcom: { register: 8.99, renew: 10.49, transfer: 8.99 }, dotng: { register: 7.5, renew: 7.5, transfer: 7.5 } }; },
    async ensureCustomer(c) { return `sim-cust-${c.email}`; },
    async ensureContact() { return `sim-contact-${Math.floor(Math.random() * 1e6)}`; },
    async register({ domain, years, nameservers }) {
      if (domain.includes("fail")) throw new RegistrarError("simulated: registry rejected the request");
      if (registered.has(domain)) throw new RegistrarError("simulated: domain already registered");
      const rec = { orderId: String(100000 + registered.size), expiresAt: new Date(Date.now() + years * 365 * 86400000).toISOString(), ns: nameservers?.length ? nameservers : DEFAULT_NS, locked: true };
      registered.set(domain, rec);
      if (domain.includes("timeout")) throw new UncertainError("simulated: no response after sending register");
      return { orderId: rec.orderId };
    },
    async renew({ domain, years }) { const r = [...registered.entries()].find(([d]) => d === domain)?.[1]; if (!r) throw new RegistrarError("not registered"); r.expiresAt = new Date(new Date(r.expiresAt).getTime() + years * 365 * 86400000).toISOString(); },
    async transferIn({ domain }) { const rec = { orderId: String(200000 + registered.size), expiresAt: new Date(Date.now() + 365 * 86400000).toISOString(), ns: DEFAULT_NS, locked: true }; registered.set(domain, rec); return { orderId: rec.orderId }; },
    async status(domain) { const r = registered.get(domain); return r ? { exists: true, orderId: r.orderId, active: true, expiresAt: r.expiresAt, nameservers: r.ns, locked: r.locked } : { exists: false }; },
    async setNameservers(orderId, ns) { for (const r of registered.values()) if (r.orderId === orderId) r.ns = ns; },
    async lock(orderId, on) { for (const r of registered.values()) if (r.orderId === orderId) r.locked = on; },
    async authCode() { return "SIM-AUTH-CODE"; },
    balanceUsd: 500,
    async balance() { return { available: this.balanceUsd, total: this.balanceUsd, locked: 0, currency: "USD" }; },
  };
}

export function createRegistrar(cfg, db) {
  const log = ({ op, ok, idemKey, subject, httpStatus, response }) =>
    db.query("INSERT INTO provider_transactions (provider_id, op, idempotency_key, subject, ok, http_status, response) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [cfg.registrar.provider, op, idemKey ?? null, subject ?? null, ok, httpStatus ?? null, JSON.stringify(redact(response))]).catch(() => {});
  if (cfg.registrar.provider === "resellerclub") {
    if (!cfg.registrar.userId || !cfg.registrar.apiKey) return null;
    return resellerClub({ userId: cfg.registrar.userId, apiKey: cfg.registrar.apiKey, mode: cfg.registrar.mode, balanceCurrency: cfg.registrar.balanceCurrency }, log);
  }
  if (cfg.registrar.provider === "dynadot") {
    const d = cfg.registrar.dynadot;
    if (!d?.apiKey) return null;
    return dynadot({ apiKey: d.apiKey, env: d.env, allowPurchases: d.allowPurchases }, log);
  }
  if (cfg.env === "production") return null;
  return simulator(cfg);
}

function redact(v) {
  if (!v || typeof v !== "object") return v;
  const out = Array.isArray(v) ? [] : {};
  for (const [k, x] of Object.entries(v)) out[k] = /passw|secret|api-?key|auth-?code|domsecret/i.test(k) ? "[redacted]" : redact(x);
  return out;
}
