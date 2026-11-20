import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { dynadot } from "../src/lib/dynadot.js";
import { RegistrarError, UncertainError, createRegistrar } from "../src/lib/registrar.js";
import { loadConfig } from "../src/config.js";

// Dynadot's API3 is replaced by a stand-in: `reply(command, params)` returns [httpStatus, body].
const realFetch = globalThis.fetch;
let calls = [];
const serve = (reply) => {
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    const params = Object.fromEntries(u.searchParams);
    calls.push({ host: u.host, at: Date.now(), ...params });
    const [status, body] = reply(params.command, params);
    return { ok: status < 400, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) };
  };
};
afterEach(() => { globalThis.fetch = realFetch; calls = []; });
const noSleep = async () => {};
const logs = [];
const make = (o = {}) => dynadot({ apiKey: "KEY123", sleep: noSleep, ...o }, async (entry) => logs.push(entry));

test("search: one domain per request, availability and USD price parsed, sandbox host by default", async () => {
  serve((cmd, p) => [200, { SearchResponse: { ResponseCode: "0", SearchResults: [{ DomainName: p.domain0, Available: p.domain0.endsWith(".com") ? "yes" : "no", Price: "10.88 in USD" }] } }]);
  const r = await make().check("royalshop", ["com", "net"]);
  assert.deepEqual(r, [
    { domain: "royalshop.com", available: true, status: "available", priceUsd: 10.88 },
    { domain: "royalshop.net", available: false, status: "regthroughothers", priceUsd: 10.88 },
  ]);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.host === "api-sandbox.dynadot.com" && c.command === "search" && c.show_price === "1" && c.currency === "USD"));
});

test("search: a 'system_busy' result is asked again, and never shown as taken", async () => {
  let n = 0;
  serve((cmd, p) => [200, { SearchResponse: { ResponseCode: "0", SearchResults: [p.domain0.startsWith("busy") || n++ === 0
    ? { DomainName: p.domain0, Status: "system_busy", Error: "system_busy" }
    : { DomainName: p.domain0, Status: "success", Available: "yes", Price: "Registration Price: 10.56 in USD" }] } }]);
  assert.deepEqual(await make().check("shop", ["com.ng"]), [{ domain: "shop.com.ng", available: true, status: "available", priceUsd: 10.56 }]);
  assert.equal(calls.length, 2, "asked once more after the busy answer");
  const [r] = await make().check("busyshop", ["com.ng"]);
  assert.equal(r.status, "unknown");
  assert.equal(r.available, false);
});

test("production host only with DYNADOT_ENV=production, and purchases there need the owner's explicit switch", async () => {
  serve(() => [200, { RegisterResponse: { ResponseCode: 0, Status: "success" } }]);
  await assert.rejects(make({ env: "production" }).register({ domain: "x.com", years: 1, providerContactId: "1" }), /DYNADOT_ALLOW_PURCHASES/);
  assert.equal(calls.length, 0, "nothing was sent");
  const r = await make({ env: "production", allowPurchases: true }).register({ domain: "x.com", years: 1, providerContactId: "1" });
  assert.equal(r.orderId, "x.com");
  assert.equal(calls[0].host, "api.dynadot.com");
  assert.equal(calls[0].registrant_contact, "1");
});

test("a provider 'no' is a RegistrarError; a purchase that may have gone through is an UncertainError", async () => {
  serve(() => [200, { RegisterResponse: { ResponseCode: "-1", Status: "error", Error: "insufficient funds" } }]);
  await assert.rejects(make().register({ domain: "x.com", years: 1, providerContactId: "1" }), (e) => e instanceof RegistrarError && /insufficient funds/.test(e.message));
  calls = [];
  serve(() => [502, "<html>bad gateway</html>"]);
  await assert.rejects(make().register({ domain: "x.com", years: 1, providerContactId: "1" }), (e) => e instanceof UncertainError);
  assert.equal(calls.length, 1, "purchases are never retried");
});

test("read-only calls are retried with backoff after a rate limit, and requests never overlap", async () => {
  let n = 0;
  serve(() => (++n < 3 ? [429, "slow down"] : [200, { GetAccountBalanceResponse: { ResponseCode: "0", BalanceList: [{ Currency: "USD", Amount: "10,000.00" }] } }]));
  const reg = make();
  assert.deepEqual(await reg.balance(), { available: 10000, total: 10000, locked: 0, currency: "USD" });
  assert.equal(n, 3);
});

test("calls are queued at least a second apart (Regular tier: 1 thread, 60/min)", async () => {
  serve((cmd, p) => [200, { SearchResponse: { ResponseCode: "0", SearchResults: [{ DomainName: p.domain0, Available: "yes", Price: "1 in USD" }] } }]);
  const reg = dynadot({ apiKey: "K" });
  await Promise.all([reg.check("a", ["com"]), reg.check("b", ["com"])]);
  assert.ok(calls[1].at - calls[0].at >= 1000, `gap was ${calls[1].at - calls[0].at} ms`);
});

test("prices, domain info and auth code are parsed from the documented API3 shapes", async () => {
  serve((cmd) => {
    if (cmd === "tld_price") return [200, { TldPriceResponse: { ResponseCode: "0", TldPrice: [{ Tld: "com", Price: { Register: "10.88", Renew: "10.88", Transfer: "10.88" } }, { Tld: ".net", Price: { Register: "12.50", Renew: "13.00", Transfer: "12.50" } }] } }];
    if (cmd === "domain_info") return [200, { DomainInfoResponse: { ResponseCode: 0, Status: "success", DomainInfo: { Name: "x.com", Expiration: "1861430589062", Locked: "yes", Status: "active", NameServerSettings: { Type: "Name Servers", NameServers: [{ ServerName: "ns1.example.net" }, { ServerName: "ns2.example.net" }] } } } }];
    if (cmd === "get_transfer_auth_code") return [200, { GetTransferAuthCodeResponse: { ResponseCode: "0", AuthCode: "abc123" } }];
    return [400, "?"];
  });
  const reg = make();
  assert.deepEqual(await reg.costPrices(), { com: { register: 10.88, renew: 10.88, transfer: 10.88 }, net: { register: 12.5, renew: 13, transfer: 12.5 } });
  const st = await reg.status("x.com");
  assert.equal(st.active, true);
  assert.equal(st.locked, true);
  assert.deepEqual(st.nameservers, ["ns1.example.net", "ns2.example.net"]);
  assert.equal(st.expiresAt, new Date(1861430589062).toISOString());
  assert.equal(await reg.authCode("x.com"), "abc123");
});

test("a domain that isn't in the account reads as not existing", async () => {
  serve(() => [200, { DomainInfoResponse: { ResponseCode: "-1", Status: "error", Error: "domain not found" } }]);
  assert.deepEqual(await make().status("nope.com"), { exists: false });
});

test("an empty account reads as a zero balance, not an error", async () => {
  serve(() => [200, { GetAccountBalanceResponse: { ResponseCode: "-1", Status: "error", Error: "There is no balance in your account" } }]);
  assert.deepEqual(await make().balance(), { available: 0, total: 0, locked: 0, currency: "USD" });
});

test("unexpected response shapes fail loudly instead of guessing", async () => {
  serve(() => [200, { GetAccountBalanceResponse: { ResponseCode: "0", Something: "else" } }]);
  await assert.rejects(make().balance(), /no USD balance in response/);
});

test("the API key never reaches the transaction log", async () => {
  logs.length = 0;
  serve(() => [500, "<html>down</html>"]);
  await assert.rejects(make().balance());
  assert.ok(logs.length > 0);
  assert.ok(!JSON.stringify(logs).includes("KEY123"));
});

test("config: Dynadot is chosen by REGISTRAR_PROVIDER, sandbox by default, live only with DYNADOT_ENV=production", () => {
  // loadConfig reads process.env; set the variables for this test only.
  const keys = ["REGISTRAR_PROVIDER", "DYNADOT_API_KEY", "DYNADOT_ENV", "DYNADOT_ALLOW_PURCHASES", "REGISTRAR_MODE"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const cfg = (env) => {
    for (const k of keys) delete process.env[k];
    Object.assign(process.env, { REGISTRAR_PROVIDER: "dynadot", DYNADOT_API_KEY: "k", ...env });
    return loadConfig();
  };
  try {
    assert.equal(cfg({}).registrar.mode, "sandbox");
    assert.equal(cfg({ REGISTRAR_MODE: "live" }).registrar.mode, "sandbox", "REGISTRAR_MODE doesn't make Dynadot live");
    assert.equal(cfg({ DYNADOT_ENV: "production" }).registrar.mode, "live");
    assert.equal(cfg({ DYNADOT_ENV: "production" }).registrar.dynadot.allowPurchases, false);
    assert.equal(cfg({ DYNADOT_ENV: "production" }).registrar.purchasesOff, true, "live without the go-ahead keeps ordering closed");
    assert.equal(cfg({ DYNADOT_ENV: "production", DYNADOT_ALLOW_PURCHASES: "yes" }).registrar.purchasesOff, false);
    assert.equal(cfg({}).registrar.purchasesOff, false, "sandbox is never 'live without go-ahead'");
    const reg = createRegistrar(cfg({}), { query: async () => ({ rows: [] }) });
    assert.equal(reg.kind, "dynadot");
    assert.equal(reg.mode, "sandbox");
  } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});
