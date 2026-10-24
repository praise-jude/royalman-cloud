import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { loadConfig } from "../src/config.js";

let app;
before(async () => { ({ app } = await makeApp({ adminMfaRequired: false, host: "127.0.0.1" })); });
after(() => app.close());

test("ADMIN_MFA_REQUIRED=false: admin signs in with password only and can approve high-risk items", async () => {
  const admin = await login(app, "praise@royalman.ng", { enrolTotp: false });
  assert.equal(admin.mfa, "ok");
  assert.equal((await admin("GET", "/api/apps")).statusCode, 200);
  const r = await admin("POST", "/api/forex/accounts/icm-live/executor", { enabled: true, confirm: "icm-live", maxLot: 0.1, dailyLossLimit: 50 });
  const ctrl = (await admin("GET", "/api/control")).json();
  const ap = ctrl.pending.find((p) => p.id === r.json().approvalId);
  assert.equal(ap.needsTotp, false);
  assert.equal((await admin("POST", `/api/control/approvals/${ap.id}/approve`, {})).json().status, "executed");
});

test("turning MFA off is refused when the admin API listens beyond this machine", () => {
  const prev = { ...process.env };
  process.env.ADMIN_MFA_REQUIRED = "false";
  process.env.HOST = "0.0.0.0";
  try { assert.throws(() => loadConfig(), /only allowed when HOST is 127\.0\.0\.1/); }
  finally { process.env = prev; }
});
