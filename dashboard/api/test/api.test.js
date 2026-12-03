import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp, login, waitDeploy } from "./helpers.js";
import { totpNow } from "../src/lib/crypto.js";
import { webAlias } from "../src/docker/index.js";

let app, docker, admin, dev, ro;

before(async () => {
  ({ app, docker } = await makeApp());
  admin = await login(app, "praise@royalman.ng");
  dev = await login(app, "tobi@royalman.ng");
  ro = await login(app, "ada@royalman.ng");
});
after(() => app.close());
// Codes are single-use per 30 s step; tests that need several codes in one step clear the replay marker.
const resetReplay = () => app.ctx.db.query("UPDATE users SET totp_last_counter = NULL WHERE email = 'praise@royalman.ng'");

test("login: wrong password is rejected without revealing which part was wrong", async () => {
  const r = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "praise@royalman.ng", password: "nope" } });
  assert.equal(r.statusCode, 401);
  const r2 = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "nobody@royalman.ng", password: "nope" } });
  assert.equal(r2.json().error, r.json().error);
});

test("admin cannot do anything before enrolling TOTP, then must enter a code on every login", async () => {
  const pending = await login(app, "praise@royalman.ng", { enrolTotp: false });
  // already enrolled in before() → this login requires a code
  assert.equal(pending.mfa, "required");
  assert.equal((await pending("GET", "/api/apps")).statusCode, 401);
  const bad = await pending("POST", "/api/auth/totp", { code: "000000" });
  assert.equal(bad.statusCode, 401);
  await resetReplay();
  const code = totpNow(admin.secret);
  const ok = await pending("POST", "/api/auth/totp", { code });
  assert.equal(ok.statusCode, 200);
  assert.equal((await pending("GET", "/api/apps")).statusCode, 200);
  // the same code can't be replayed
  const again = await login(app, "praise@royalman.ng", { enrolTotp: false });
  assert.equal((await again("POST", "/api/auth/totp", { code })).statusCode, 401);
});

test("acceptance: read-only user gets 403 on every mutating endpoint", async () => {
  const mutating = app.routeTable.filter((r) => /POST|PUT|PATCH|DELETE/.test(r.method) && r.config.perm && r.config.perm !== "self");
  assert.ok(mutating.length > 30, `expected many mutating routes, got ${mutating.length}`);
  for (const r of mutating) {
    const url = r.url.replace(/:(\w+)/g, (_, p) => (p === "id" ? "vidora" : p === "host" ? "test.royalman.app" : "x"));
    const res = await ro(r.method.split(",")[0], url, {});
    assert.equal(res.statusCode, 403, `${r.method} ${r.url} → ${res.statusCode}`);
  }
});

test("every route declares access; mutating routes without a perm refuse to start", async () => {
  for (const r of app.routeTable) assert.ok(r.config.public || r.config.internal || r.config.service || r.config.perm || r.config.allowPendingMfa, `${r.method} ${r.url}`);
});

test("developer may act only on assigned apps", async () => {
  assert.equal((await dev("POST", "/api/apps/inventra/deploy", {})).statusCode, 403);
  const r = await dev("POST", "/api/apps/forex/deploy", {});
  assert.equal(r.statusCode, 202);
  const d = await waitDeploy(dev, "forex", r.json().deploymentId);
  assert.equal(d.status, "live");
  assert.equal((await dev("POST", "/api/apps/forex/stop", { confirm: "forex" })).statusCode, 403, "stop is admin-only");
});

test("acceptance: a failing build leaves the old version serving", async () => {
  const before = (await admin("GET", "/api/apps/inventra")).json();
  const oldContainer = [...docker.containers.values()].find((c) => c.Labels["royalman.app"] === "inventra");
  docker.fail = { build: "test" };
  const r = await admin("POST", "/api/apps/inventra/deploy", {});
  const d = await waitDeploy(admin, "inventra", r.json().deploymentId);
  docker.fail = {};
  assert.equal(d.status, "failed");
  assert.equal(d.steps[2].state, "failed");
  assert.match(d.log, /previous version is still serving|FAILED/);
  const after = (await admin("GET", "/api/apps/inventra")).json();
  assert.equal(after.current_sha, before.current_sha);
  assert.ok(oldContainer.networks.edge.includes(webAlias("inventra")), "old container keeps the traffic alias");
  assert.equal(oldContainer.State, "running");
});

test("failed health check removes the candidate; old version keeps serving", async () => {
  docker.fail = { probe: true };
  const r = await admin("POST", "/api/apps/wealthora/deploy", {});
  const d = await waitDeploy(admin, "wealthora", r.json().deploymentId);
  docker.fail = {};
  assert.equal(d.status, "failed");
  assert.equal(d.steps[5].label, "Health check");
  assert.equal(d.steps[5].state, "failed");
  const web = [...docker.containers.values()].filter((c) => c.Labels["royalman.app"] === "wealthora");
  assert.equal(web.length, 1, "candidate removed");
  assert.ok(web[0].networks.edge.includes(webAlias("wealthora")));
});

test("successful deploy switches traffic and keeps :previous; rollback goes back", async () => {
  const before = (await admin("GET", "/api/apps/fraudshield")).json();
  const r = await admin("POST", "/api/apps/fraudshield/deploy", {});
  const d = await waitDeploy(admin, "fraudshield", r.json().deploymentId);
  assert.equal(d.status, "live", d.log);
  assert.ok(d.steps.every((s) => s.state === "done" || s.state === "skipped"));
  const web = [...docker.containers.values()].filter((c) => c.Labels["royalman.app"] === "fraudshield");
  assert.equal(web.length, 1);
  assert.ok(web[0].networks.edge.includes(webAlias("fraudshield")));
  assert.ok(docker.images.has("royalman/fraudshield:previous"));
  const mid = (await admin("GET", "/api/apps/fraudshield")).json();
  assert.equal(mid.previous_sha, before.current_sha);

  const rb = await admin("POST", "/api/apps/fraudshield/rollback", {});
  assert.equal(rb.statusCode, 202);
  const rd = await waitDeploy(admin, "fraudshield", rb.json().deploymentId);
  assert.equal(rd.status, "live", rd.log);
  assert.equal((await admin("GET", "/api/apps/fraudshield")).json().current_sha, before.current_sha);
});

test("env values are write-only", async () => {
  assert.equal((await admin("PUT", "/api/apps/vidora/env", { key: "NEW_SECRET", value: "super-secret-value", scope: "secret" })).statusCode, 200);
  assert.equal((await admin("PUT", "/api/apps/vidora/env", { key: "PUBLIC_URL", value: "postgres://u:hunter2@db/x", scope: "runtime" })).statusCode, 200);
  const body = (await ro("GET", "/api/apps/vidora/env")).body;
  assert.ok(!body.includes("super-secret-value"));
  assert.ok(!body.includes("hunter2"));
  const env = await app.ctx.envFor({ id: "vidora", name: "Vidora AI" });
  assert.equal(env.NEW_SECRET, "super-secret-value", "decrypted only for deploys");
});

test("control center: stopping an app waits for approval, then runs", async () => {
  const r = await admin("POST", "/api/apps/test/stop", { confirm: "test" });
  assert.equal(r.statusCode, 202);
  assert.equal(r.json().pending, true);
  assert.equal((await admin("GET", "/api/apps/test")).json().status, "staging", "not stopped yet");
  const ctrl = (await admin("GET", "/api/control")).json();
  assert.ok(ctrl.pending.some((p) => p.id === r.json().approvalId));
  const ok = await admin("POST", `/api/control/approvals/${r.json().approvalId}/approve`, {});
  assert.equal(ok.json().status, "executed");
  assert.equal((await admin("GET", "/api/apps/test")).json().status, "stopped");
});

test("control center: high-risk approvals need a fresh TOTP code; locked actions can't be automated", async () => {
  const r = await admin("POST", "/api/forex/accounts/icm-live/executor", { enabled: true, confirm: "icm-live", maxLot: 0.1, dailyLossLimit: 50 });
  assert.equal(r.json().pending, true);
  const id = r.json().approvalId;
  assert.equal((await admin("POST", `/api/control/approvals/${id}/approve`, {})).statusCode, 401);
  await resetReplay();
  const ok = await admin("POST", `/api/control/approvals/${id}/approve`, { totp: totpNow(admin.secret) });
  assert.equal(ok.json().status, "executed");
  assert.equal((await admin("PUT", "/api/control/policy/forex.executor_on", { mode: "auto" })).statusCode, 409);
});

test("control center: policy switch makes an action automatic", async () => {
  assert.equal((await admin("PUT", "/api/control/policy/app.stop", { mode: "auto" })).statusCode, 200);
  const r = await admin("POST", "/api/apps/test/start", {});
  assert.equal(r.statusCode, 200);
  const s = await admin("POST", "/api/apps/test/stop", { confirm: "test" });
  assert.equal(s.statusCode, 200);
  assert.equal((await admin("GET", "/api/apps/test")).json().status, "stopped");
  await admin("PUT", "/api/control/policy/app.stop", { mode: "approval" });
});

test("automation tick proposes fixes and deduplicates", async () => {
  const first = await app.ctx.automation.tick();
  const second = await app.ctx.automation.tick();
  assert.equal(second.proposals, 0, "no duplicates on second pass");
  const ctrl = (await admin("GET", "/api/control")).json();
  assert.ok(ctrl.pending.some((p) => p.kind === "app.limits" && /Vidora/.test(p.title)), "Vidora RAM proposal");
  assert.ok(ctrl.pending.some((p) => p.kind === "vpn.revoke_stale" && /Old office PC/.test(p.title)), "stale device proposal");
  assert.ok(first.proposals >= 2);
  const rej = ctrl.pending.find((p) => p.kind === "vpn.revoke_stale");
  assert.equal((await admin("POST", `/api/control/approvals/${rej.id}/reject`, { reason: "still in use" })).json().status, "rejected");
});

test("gateway: key shown once, scopes, revoke, rate limit", async () => {
  const k = (await admin("POST", "/api/gateway/keys", { label: "test partner", scopes: ["forex:read"], ratePerMin: 3 })).json();
  assert.match(k.key, /^rk_live_/);
  const list = (await admin("GET", "/api/gateway")).body;
  assert.ok(!list.includes(k.key));
  const verify = (uri, key) => app.inject({ method: "GET", url: "/api/gateway/verify", headers: { "x-forwarded-uri": uri, "x-forwarded-method": "GET", "x-api-key": key, "x-forwarded-for": "198.51.100.7" } });
  assert.equal((await verify("/forex/v1/signals/latest", k.key)).statusCode, 200);
  assert.equal((await verify("/fraudshield/v1/score", k.key)).statusCode, 403, "wrong scope");
  assert.equal((await verify("/forex/v1/signals", "rk_live_" + "x".repeat(32))).statusCode, 401);
  await verify("/forex/v1/signals", k.key);
  await verify("/forex/v1/signals", k.key);
  const limited = await verify("/forex/v1/signals", k.key);
  assert.equal(limited.statusCode, 429);
  assert.ok(Number(limited.headers["retry-after"]) >= 1);
  assert.equal((await admin("POST", `/api/gateway/keys/${k.id}/revoke`, { confirm: "revoke" })).statusCode, 200);
  assert.equal((await verify("/forex/v1/signals", k.key)).statusCode, 401, "revocation is immediate");
});

test("gateway: HMAC-signed APIs reject unsigned requests", async () => {
  const k = (await admin("POST", "/api/gateway/keys", { label: "lendx", scopes: ["fraud:score"], hmac: true })).json();
  const uri = "/fraudshield/v1/score";
  const h = { "x-forwarded-uri": uri, "x-forwarded-method": "POST", "x-api-key": k.key, "x-forwarded-for": "198.51.100.9" };
  assert.equal((await app.inject({ method: "GET", url: "/api/gateway/verify", headers: h })).statusCode, 401);
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", k.hmacSecret).update(`${ts}.POST.${uri}`).digest("hex");
  assert.equal((await app.inject({ method: "GET", url: "/api/gateway/verify", headers: { ...h, "x-timestamp": String(ts), "x-signature": sig } })).statusCode, 200);
});

test("korapay: unsigned webhooks rejected; customer VPS provisions only after Korapay confirms the charge", async () => {
  // Korapay's charge lookup is replaced by a stand-in: reference → amount actually paid (naira, as Korapay reports it).
  const charged = new Map();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const m = /^https:\/\/api\.korapay\.com\/merchant\/api\/v1\/charges\/([^/?]+)$/.exec(String(url));
    if (!m) return realFetch(url, init);
    const paid = charged.get(decodeURIComponent(m[1]));
    return { ok: true, json: async () => ({ status: true, data: { reference: m[1], status: paid ? "success" : "failed", amount: paid ?? "0.00", amount_paid: paid ?? 0, currency: "NGN" } }) };
  };
  const send = (data, sig) => app.inject({ method: "POST", url: "/api/billing/korapay/webhook", payload: { event: "charge.success", data }, headers: { "x-korapay-signature": sig ?? crypto.createHmac("sha256", "sk_test_korapay").update(JSON.stringify(data)).digest("hex") } });
  try {
    const order = (await admin("POST", "/api/vps", { pool: "Hetzner · Frankfurt", planId: "starter", os: "Ubuntu 24.04", owner: "customer", customerEmail: "new@client.ng" })).json();
    assert.equal(order.status, "pending_payment");
    assert.equal((await send({ reference: order.reference, amount: 8500, currency: "NGN" }, "00")).statusCode, 401);
    // A signed webhook is still not trusted on its own: Korapay says only ₦1 was paid, so the invoice stays unpaid.
    charged.set(order.reference, "1.00");
    assert.equal((await send({ reference: order.reference, amount: 8500, currency: "NGN" })).json().error, "amount mismatch");

    const order2 = (await admin("POST", "/api/vps", { pool: "Hetzner · Frankfurt", planId: "starter", os: "Ubuntu 24.04", owner: "customer", customerEmail: "new2@client.ng" })).json();
    // Webhook ahead of Korapay's own records: not paid yet → ask for a retry, and don't remember the delivery.
    const data2 = { reference: order2.reference, amount: 8500, currency: "NGN", status: "success" };
    const early = await send(data2);
    assert.equal(early.statusCode, 503);
    assert.equal((await admin("GET", "/api/vps")).json().list.find((v) => v.id === order2.id).status, "pending_payment");
    charged.set(order2.reference, "8500.00");
    const ok = await send(data2);
    assert.equal(ok.json().ok, true);
    const list = (await admin("GET", "/api/vps")).json().list;
    assert.equal(list.find((v) => v.id === order2.id).status, "running");
    assert.equal((await send(data2)).json().duplicate, true);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("restore always goes into a new database; host agent needs its token", async () => {
  const r = await admin("POST", "/api/databases/inventra/restore", { confirm: "restore" });
  assert.equal(r.statusCode, 202);
  assert.match(r.json().target, /^inventra_restore_\d{4}$/);
  assert.equal((await app.inject({ method: "POST", url: "/api/internal/tasks/claim" })).statusCode, 401);
  const tasks = (await app.inject({ method: "POST", url: "/api/internal/tasks/claim", headers: { "x-internal-token": "test-internal-token" } })).json();
  assert.ok(tasks.some((t) => t.kind === "db.restore" && t.payload.target === r.json().target));
});

test("VPN: only a valid public key is accepted and an address is allocated", async () => {
  assert.equal((await admin("POST", "/api/vpn/devices", { name: "laptop", publicKey: "not-a-key" })).statusCode, 400);
  const pub = crypto.randomBytes(32).toString("base64");
  const r = await admin("POST", "/api/vpn/devices", { name: "laptop", publicKey: pub });
  assert.equal(r.statusCode, 201);
  assert.match(r.json().ip, /^10\.8\.0\.\d+$/);
  assert.notEqual(r.json().ip, "10.8.0.2");
});

test("stack generator never publishes database ports", async () => {
  const r = (await ro("GET", "/api/stack/compose?project=shop&web=Apache&db=MySQL&langs=PHP")).json();
  assert.match(r.compose, /mysql:8\.4/);
  assert.doesNotMatch(r.compose, /ports:/);
  assert.match(r.compose, /internal: true/);
});

test("TOTP implementation matches RFC 6238 test vector", () => {
  // RFC 6238 SHA-1 secret "12345678901234567890" at T=59 → 94287082 (8 digits) → last 6: 287082
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(totpNow(secret, 59 * 1000), "287082");
});

test("maintenance: host report shows on the dashboard; only admins change auto-fix or request a run", async () => {
  const H = { "x-internal-token": "test-internal-token" };
  assert.equal((await app.inject({ method: "POST", url: "/api/internal/maintenance-report", payload: { checks: [] } })).statusCode, 401);
  const checks = [
    { key: "database", title: "Database", status: "ok", detail: "answering", autoFix: true },
    { key: "boot_task", title: "Starts at power-on", status: "warn", detail: "disabled", needsYou: "run as admin", autoFix: true },
  ];
  const repairs = [{ at: "2026-10-25T21:00:00.000Z", what: "Restarted api after it crashed", ok: true, by: "supervisor" }];
  assert.equal((await app.inject({ method: "POST", url: "/api/internal/maintenance-report", headers: H, payload: { checks, repairs, host: "PC" } })).statusCode, 200);
  // the same repair reported again is not duplicated
  await app.inject({ method: "POST", url: "/api/internal/maintenance-report", headers: H, payload: { checks, repairs } });
  const m = (await ro("GET", "/api/maintenance")).json();
  assert.equal(m.report.checks.length, 2);
  assert.equal(m.report.stale, false);
  assert.equal(m.history.length, 1);
  assert.equal(m.autoFix.database, true);
  // a too-long line (e.g. a long commit message) is shortened, not a reason to refuse the whole report
  const long = [...checks, { key: "deploys", title: "Updates", status: "ok", detail: "x".repeat(900) }];
  assert.equal((await app.inject({ method: "POST", url: "/api/internal/maintenance-report", headers: H, payload: { checks: long } })).statusCode, 200);
  const m2 = (await ro("GET", "/api/maintenance")).json();
  assert.equal(m2.report.checks.length, 3);
  assert.equal(m2.report.checks[2].detail.length, 500);
  await app.inject({ method: "POST", url: "/api/internal/maintenance-report", headers: H, payload: { checks, repairs } });
  const ov =(await admin("GET", "/api/overview")).json();
  assert.ok(JSON.stringify(ov).includes("Maintenance: Starts at power-on"));

  assert.equal((await dev("PUT", "/api/maintenance/settings", { autoFix: { database: false } })).statusCode, 403);
  assert.equal((await admin("PUT", "/api/maintenance/settings", { autoFix: { nope: false } })).statusCode, 400);
  assert.equal((await admin("PUT", "/api/maintenance/settings", { autoFix: { database: false } })).statusCode, 200);
  assert.equal((await admin("POST", "/api/maintenance/run")).statusCode, 200);
  const s = (await app.inject({ method: "GET", url: "/api/internal/maintenance-settings", headers: H })).json();
  assert.equal(s.autoFix.database, false);
  assert.equal(s.autoFix.disk, true);
  assert.ok(s.runRequestedAt);
});
