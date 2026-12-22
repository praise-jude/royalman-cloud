import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRouter } from "../src/runtime/router.js";
import { loadConfig } from "../src/config.js";

// A stand-in admin dashboard and app, each answering with its own name.
const servers = [];
const serve = (name) => new Promise((resolve) => {
  const s = http.createServer((req, res) => res.end(`${name} ${req.headers["x-forwarded-host"]}`)).listen(0, "127.0.0.1", () => resolve(s.address().port));
  servers.push(s);
});
const routers = [];
async function start(cfg) {
  const db = { query: async () => ({ rows: [{ id: "shop", domain: null }] }) };
  const runtime = { portOf: () => cfg.appPort };
  const r = createRouter({ ...cfg, routerPort: 0 }, { db, runtime });
  await r.listen();
  routers.push(r);
  return r.address().port;
}
const get = (port, host) => new Promise((resolve, reject) => {
  http.get({ host: "127.0.0.1", port, path: "/", headers: { host } }, (res) => {
    let body = ""; res.on("data", (c) => (body += c)); res.on("end", () => resolve({ status: res.statusCode, body }));
  }).on("error", reject);
});
after(() => { for (const r of routers) r.close(); for (const s of servers) s.close(); });

test("admin.<base domain> reaches the dashboard; apps and unknown hosts are unchanged", async () => {
  const dashboardPort = await serve("dashboard"), appPort = await serve("app");
  const port = await start({ appsBaseDomain: "example.com", adminHost: "admin.example.com", adminMfaRequired: true, dashboardPort, appPort });
  assert.deepEqual(await get(port, "admin.example.com"), { status: 200, body: "dashboard admin.example.com" });
  assert.deepEqual(await get(port, "shop.example.com"), { status: 200, body: "app shop.example.com" });
  assert.equal((await get(port, "nothing.example.com")).status, 404);
});

test("an app's own address wins over another app's automatic one, whatever order they are listed in", async () => {
  const ports = { old: await serve("old"), web: await serve("web") };
  const rows = [{ id: "web", domain: "old.example.com" }, { id: "old", domain: "api.example.com" }];
  for (const list of [rows, [...rows].reverse()]) {
    const r = createRouter({ appsBaseDomain: "example.com", routerPort: 0 }, { db: { query: async () => ({ rows: list }) }, runtime: { portOf: (id) => ports[id] } });
    await r.listen();
    routers.push(r);
    assert.equal((await get(r.address().port, "old.example.com")).body, "web old.example.com");
    assert.equal((await get(r.address().port, "api.example.com")).body, "old api.example.com");
  }
});

test("with admin authenticator codes off, the dashboard is not served through the router", async () => {
  const dashboardPort = await serve("dashboard");
  const port = await start({ appsBaseDomain: "example.com", adminHost: "admin.example.com", adminMfaRequired: false, dashboardPort, appPort: null });
  const r = await get(port, "admin.example.com");
  assert.equal(r.status, 403);
  assert.match(r.body, /authenticator codes are off/);
});

test("config: admin host defaults to admin.<APPS_BASE_DOMAIN> and joins a set ALLOWED_ORIGINS list", () => {
  const prev = { ...process.env };
  try {
    Object.assign(process.env, { APPS_BASE_DOMAIN: "RoyalmanCloud.com", ALLOWED_ORIGINS: "http://localhost:3000" });
    delete process.env.ADMIN_HOST; delete process.env.DASHBOARD_URL;
    const cfg = loadConfig();
    assert.equal(cfg.adminHost, "admin.royalmancloud.com");
    assert.equal(cfg.dashboardUrl, "https://admin.royalmancloud.com");
    assert.deepEqual(cfg.allowedOrigins, ["http://localhost:3000", "https://admin.royalmancloud.com"]);
    process.env.ADMIN_HOST = "";
    assert.equal(loadConfig().adminHost, "");
  } finally { process.env = prev; }
});

test("MTA-STS: mta-sts.<base> serves the policy for the domain's own mail servers, read from DNS", async () => {
  const { mtaStsPolicy } = await import("../src/runtime/router.js");
  assert.equal(mtaStsPolicy(["mx2.zoho.com.", "MX.zoho.com", "mx.zoho.com"]), "version: STSv1\nmode: enforce\nmx: mx.zoho.com\nmx: mx2.zoho.com\nmax_age: 604800\n");
  assert.equal(mtaStsPolicy([]), null);
  const r = createRouter({ appsBaseDomain: "example.com", routerPort: 0 }, { db: { query: async () => ({ rows: [{ id: "mta-sts", domain: null }] }) }, runtime: { portOf: () => null },
    resolveMx: async (d) => (d === "example.com" ? [{ exchange: "mx.zoho.com", priority: 10 }] : []) });
  await r.listen();
  routers.push(r);
  const at = (path) => new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port: r.address().port, path, headers: { host: "mta-sts.example.com" } }, (res) => {
    let body = ""; res.on("data", (c) => (body += c)); res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], body }));
  }).on("error", reject));
  const ok = await at("/.well-known/mta-sts.txt");
  assert.equal(ok.status, 200); assert.match(ok.type, /^text\/plain/);
  assert.equal(ok.body, "version: STSv1\nmode: enforce\nmx: mx.zoho.com\nmax_age: 604800\n");
  assert.equal((await at("/")).status, 404, "only the policy file, and never an app called mta-sts");
});
