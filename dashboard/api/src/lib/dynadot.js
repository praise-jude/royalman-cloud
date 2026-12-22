// Dynadot registrar adapter — same interface as the others in registrar.js.
//
// Uses Dynadot's API3 (https://www.dynadot.com/domain/api-commands): it is the only Dynadot API whose individual
// commands are documented. The RESTful v2 API (https://www.dynadot.com/domain/api-document, Beta) publishes its
// auth and signing rules but not its endpoints yet; move to it once those are published, as API3 is scheduled
// for retirement.
//
// Sandbox: https://api-sandbox.dynadot.com with the separate sandbox key (Tools → API), pre-funded with test money.
// Rate limit (Regular tier): 1 request at a time, 60/min — every call goes through one queue, ≥1 s apart.
// Calls must come from an IP whitelisted at Dynadot, so this only ever runs on the server.
//
// Dynadot has no per-customer accounts like ResellerClub: every domain sits in our one account, so
// ensureCustomer() returns a fixed id and the "order id" of a domain is the domain name itself.
//
// Several API3 response shapes are documented only by example (balance, TLD prices, contacts, nameservers).
// The parsers below look for the documented field names and throw a clear error if a response doesn't match,
// rather than guessing; `node src/cli/dynadot-check.js` exercises them against the sandbox.
import { RegistrarError, UncertainError } from "./registrar.js";

const MIN_GAP_MS = 1100;
const RETRYABLE = new Set([429, 500, 502, 503, 504]);

export function dynadot({ apiKey, env = "sandbox", allowPurchases = false, timeoutMs = 30000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }, log) {
  const live = env === "production";
  const base = live ? "https://api.dynadot.com/api3.json" : "https://api-sandbox.dynadot.com/api3.json";
  let queue = Promise.resolve(), lastAt = 0;

  // One request at a time, spaced out; read-only commands are retried with backoff, purchases never are.
  const enqueue = (fn) => {
    const run = queue.then(async () => {
      const wait = lastAt + MIN_GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      try { return await fn(); } finally { lastAt = Date.now(); }
    });
    queue = run.catch(() => {});
    return run;
  };

  async function call(command, params = {}, { mutating = false, idemKey, subject } = {}) {
    if (mutating && live && !allowPurchases) {
      throw new RegistrarError(`Dynadot ${command} refused: production purchases are switched off (set DYNADOT_ALLOW_PURCHASES=yes to confirm)`);
    }
    const q = new URLSearchParams({ key: apiKey, command });
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.append(k, String(v));
    for (let attempt = 1; ; attempt++) {
      let res, body;
      try {
        res = await enqueue(() => fetch(`${base}?${q}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) }));
        const text = await res.text();
        try { body = JSON.parse(text); } catch { body = text; }
      } catch (e) {
        // never include the URL: it carries the API key
        await log?.({ op: command, ok: false, idemKey, subject, response: { error: e.name === "TimeoutError" ? "timeout" : e.message } });
        if (mutating) throw new UncertainError(`no response from Dynadot for ${command}`);
        if (attempt < 3) { await sleep(1000 * 2 ** attempt); continue; }
        throw new RegistrarError(`Dynadot unreachable (${e.name === "TimeoutError" ? "timeout" : e.message})`);
      }
      if (RETRYABLE.has(res.status)) {
        await log?.({ op: command, ok: false, idemKey, subject, httpStatus: res.status, response: typeof body === "object" ? body : { text: String(body).slice(0, 200) } });
        if (mutating && res.status !== 429) throw new UncertainError(`Dynadot ${res.status} on ${command}`);
        if (attempt < 4) { await sleep(1000 * 2 ** attempt); continue; }
        throw new RegistrarError(`Dynadot busy (HTTP ${res.status}) on ${command}`);
      }
      if (typeof body !== "object" || body === null) {
        await log?.({ op: command, ok: false, idemKey, subject, httpStatus: res.status, response: { text: String(body).slice(0, 200) } });
        throw new RegistrarError(`Dynadot ${command}: unexpected response (HTTP ${res.status}): ${String(body).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160)}`);
      }
      // API3 wraps everything in "<Command>Response": { ResponseCode / SuccessCode, Status, Error, … }
      const inner = Object.values(body).find((v) => v && typeof v === "object") ?? body;
      const code = String(inner.ResponseCode ?? inner.SuccessCode ?? "");
      const ok = res.ok && code === "0" && !/^(error|failed?)$/i.test(String(inner.Status ?? ""));
      await log?.({ op: command, ok, idemKey, subject, httpStatus: res.status, response: body });
      if (!ok) throw new RegistrarError(`Dynadot ${command}: ${inner.Error || inner.Status || `response code ${code || "missing"}`}`, body);
      return inner;
    }
  }

  const money = (v) => {
    const n = Number.parseFloat(String(v ?? "").replace(/,/g, ""));
    return Number.isFinite(n) ? n : null;
  };

  return {
    kind: "dynadot", mode: live ? "live" : "sandbox",

    // Regular accounts may search one domain per request.
    async check(label, tlds) {
      const out = [];
      for (const t of tlds) {
        const domain = `${label}.${t}`;
        // Seen 2026-11-20 on .com.ng: a result can carry Error/Status "system_busy" and no Available field.
        // That is not an answer, so ask once more and otherwise report "unknown", never "taken".
        let hit;
        for (let attempt = 0; attempt < 2; attempt++) {
          const r = await call("search", { domain0: domain, show_price: 1, currency: "USD" });
          hit = (r.SearchResults ?? []).find((s) => String(s.DomainName).toLowerCase() === domain) ?? r.SearchResults?.[0];
          if (hit && !hit.Error && /^(yes|no)$/i.test(String(hit.Available ?? ""))) break;
          hit = null;
        }
        const available = String(hit?.Available ?? "").toLowerCase() === "yes";
        out.push({ domain, available, status: available ? "available" : hit ? "regthroughothers" : "unknown", priceUsd: money(String(hit?.Price ?? "").match(/\d+(?:\.\d+)?/)?.[0]) });
      }
      return out;
    },

    // Keyed by TLD (the product key for Dynadot extensions is the TLD itself), in USD.
    // Dynadot sells more than 500 extensions, so every page is read (seen 2026-12-22: page 1 stopped at exactly 500).
    async costPrices() {
      const out = {};
      for (let page = 1; page <= 10; page++) {
        const r = await call("tld_price", { currency: "USD", count_per_page: 500, page_index: page });
        const list = r.TldPrice ?? r.TldPriceList ?? r.TldPrices;
        if (!Array.isArray(list)) {
          if (page > 1) break; // past the last page
          throw new RegistrarError(`Dynadot tld_price: no price list in response (keys: ${Object.keys(r).join(", ")})`);
        }
        let added = 0;
        for (const e of list) {
          const tld = String(e.Tld ?? e.tld ?? "").replace(/^\./, "").toLowerCase();
          const p = e.Price ?? e;
          if (tld && !out[tld]) { out[tld] = { register: money(p.Register), renew: money(p.Renew), transfer: money(p.Transfer) }; added++; }
        }
        if (list.length < 500 || !added) break; // last page, or the same page again
      }
      return out;
    },

    async ensureCustomer() { return "dynadot"; },

    async ensureContact(ct) {
      const a = ct.address ?? {};
      const r = await call("create_contact", {
        name: ct.name, organization: ct.company || undefined, email: ct.email,
        phonecc: a.phoneCc || "234", phonenum: (ct.phone || "").replace(/\D/g, "").replace(/^234/, "").replace(/^0/, ""),
        address1: a.line1, city: a.city, state: a.state, zip: a.zip || "100001", country: a.country || "NG",
      }, { mutating: true, subject: ct.email });
      const id = r.CreateContactContent?.ContactId ?? r.ContactId;
      if (!id) throw new RegistrarError(`Dynadot create_contact: no ContactId in response (keys: ${Object.keys(r).join(", ")})`);
      return String(id);
    },

    async register({ domain, years, nameservers, providerContactId, idemKey }) {
      const c = providerContactId;
      await call("register", { domain, duration: years, currency: "USD", registrant_contact: c, admin_contact: c, technical_contact: c, billing_contact: c },
        { mutating: true, idemKey, subject: domain });
      if (nameservers?.length) await this.setNameservers(domain, nameservers, domain).catch(() => {}); // status() shows what stuck
      return { orderId: domain };
    },

    async renew({ years, idemKey, domain }) {
      await call("renew", { domain, duration: years, currency: "USD", no_renew_if_late_renew_fee_needed: 1 }, { mutating: true, idemKey, subject: domain });
    },

    async transferIn({ domain, authCode, nameservers, providerContactId, idemKey }) {
      const c = providerContactId;
      const r = await call("transfer", { domain, auth: authCode, currency: "USD", registrant_contact: c, admin_contact: c, technical_contact: c, billing_contact: c, name_servers: nameservers?.join(",") },
        { mutating: true, idemKey, subject: domain });
      return { orderId: String(r.OrderId ?? domain) };
    },

    async status(domain) {
      let r;
      try { r = await call("domain_info", { domain }); }
      catch (e) { if (e instanceof RegistrarError && /not\s+(found|exist)|not in (your|this) account|invalid domain|doesn't exist/i.test(e.message)) return { exists: false }; throw e; }
      const d = r.DomainInfo ?? r.DomainInfoHeader ?? {};
      const ns = JSON.stringify(d.NameServerSettings ?? {}).match(/[a-z0-9-]+(\.[a-z0-9-]+)+\.[a-z]{2,}/gi) ?? [];
      return {
        exists: true, orderId: domain, active: String(d.Status ?? "").toLowerCase() === "active", providerStatus: d.Status ?? null,
        expiresAt: d.Expiration ? new Date(Number(d.Expiration)).toISOString() : null,
        nameservers: [...new Set(ns.map((s) => s.toLowerCase()))], locked: d.Locked === undefined ? null : String(d.Locked).toLowerCase() === "yes",
      };
    },

    async setNameservers(orderId, ns, domain = orderId) {
      const params = { domain };
      ns.slice(0, 13).forEach((n, i) => { params[`ns${i}`] = n; });
      await call("set_ns", params, { mutating: true, subject: domain });
    },

    // API3 documents locking only; unlocking for a transfer goes through get_transfer_auth_code.
    async lock(orderId, on, domain = orderId) {
      if (!on) throw new RegistrarError("Dynadot: unlock via the auth-code request (or the Dynadot panel); API3 has no plain unlock command");
      await call("lock_domain", { domain }, { mutating: true, subject: domain });
    },

    async authCode(domain) {
      const r = await call("get_transfer_auth_code", { domain }, { subject: domain });
      return r.AuthCode ?? r.GetTransferAuthCodeContent?.AuthCode ?? null;
    },

    async balance() {
      let r;
      // Verified 2026-11-09: an empty account answers with an error, "There is no balance in your account".
      try { r = await call("get_account_balance"); }
      catch (e) { if (e instanceof RegistrarError && /no balance in your account/i.test(e.message)) return { available: 0, total: 0, locked: 0, currency: "USD" }; throw e; }
      const list = r.BalanceList ?? r.Balances ?? r.GetAccountBalanceContent?.BalanceList;
      const usd = Array.isArray(list) ? list.find((b) => String(b.Currency ?? b.currency).toUpperCase() === "USD") : null;
      const amount = money(usd?.Amount ?? usd?.amount ?? r.Balance ?? r.AccountBalance);
      if (amount === null) throw new RegistrarError(`Dynadot get_account_balance: no USD balance in response (keys: ${Object.keys(r).join(", ")})`);
      return { available: amount, total: amount, locked: 0, currency: "USD" };
    },
  };
}
