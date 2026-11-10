import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createAppAlerts } from "../src/lib/app-alerts.js";
import { makeApp, login } from "./helpers.js";

// Resend and Telegram are replaced by a stand-in that records what would be sent.
const realFetch = globalThis.fetch;
let sent = [];
const capture = () => { globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: JSON.parse(init.body) }); return { ok: true, json: async () => ({}) }; }; };
afterEach(() => { globalThis.fetch = realFetch; sent = []; });

const cfg = { adminHost: "admin.royalmancloud.com", appsBaseDomain: "royalmancloud.com", telegram: { token: "T", chatId: "1" },
  mail: { resendApiKey: "re_x", from: "Royalman Cloud <billing@royalmancloud.com>", staffAddress: "owner@royalman.ng" } };
const app = { id: "shop", name: "Shop", repo: "acme/shop", branch: "main", stack_config: { alertEmail: "dev@acme.ng" } };

test("a failed deploy emails the app owner (and the platform owner) and posts to Telegram", async () => {
  capture();
  assert.equal(await createAppAlerts(cfg).deployFailed(app, { sha: "abc1234def", step: "Build", error: "npm run build exited with code 1" }), true);
  const mail = sent.find((s) => s.url.includes("resend"));
  assert.deepEqual(mail.body.to, ["dev@acme.ng", "owner@royalman.ng"]);
  assert.match(mail.body.subject, /Shop: deploy abc1234 failed/);
  assert.match(mail.body.text, /failed at "Build"[\s\S]*previous version is still running[\s\S]*https:\/\/admin\.royalmancloud\.com\/apps\/shop[\s\S]*push a fix to acme\/shop@main/);
  assert.ok(sent.some((s) => s.url.includes("api.telegram.org") && /⚠️ Shop: deploy/.test(s.body.text)));
});

test("a crash loop asks the owner to fix and redeploy, at most once per half hour", async () => {
  capture();
  const alerts = createAppAlerts(cfg);
  assert.equal(await alerts.crashLoop(app, 3), true);
  assert.match(sent.find((s) => s.url.includes("resend")).body.text, /stopped 3 times in a row[\s\S]*restart it automatically[\s\S]*deploy again/);
  sent = [];
  assert.equal(await alerts.crashLoop(app, 4), false, "quiet period");
  assert.equal(sent.length, 0);
});

test("without an owner email only the platform owner is told", async () => {
  capture();
  await createAppAlerts(cfg).deployFailed({ ...app, stack_config: {} }, { sha: "abc", step: "Install", error: "x" });
  assert.deepEqual(sent.find((s) => s.url.includes("resend")).body.to, ["owner@royalman.ng"]);
});

let server, admin, ro;
before(async () => { ({ app: server } = await makeApp()); admin = await login(server, "praise@royalman.ng"); ro = await login(server, "ada@royalman.ng"); });
after(async () => server.close());

test("the owner's alert email is set per app, validated, and doesn't touch other app settings", async () => {
  const list = (await admin("GET", "/api/apps")).json();
  const appId = (list.list ?? list)[0].id;
  const before = (await admin("GET", `/api/apps/${appId}`)).json();
  assert.equal((await admin("PUT", `/api/apps/${appId}/alerts`, { email: "not-an-email" })).statusCode, 400);
  assert.equal((await ro("PUT", `/api/apps/${appId}/alerts`, { email: "dev@acme.ng" })).statusCode, 403);
  assert.equal((await admin("PUT", `/api/apps/${appId}/alerts`, { email: "dev@acme.ng" })).statusCode, 200);
  assert.equal((await ro("GET", `/api/apps/${appId}/alerts`)).json().email, "dev@acme.ng");
  const afterApp = (await admin("GET", `/api/apps/${appId}`)).json();
  assert.equal(afterApp.repo, before.repo);
  assert.equal(afterApp.branch, before.branch);
  await admin("PUT", `/api/apps/${appId}/alerts`, { email: "" });
  assert.equal((await ro("GET", `/api/apps/${appId}/alerts`)).json().email, null);
});
