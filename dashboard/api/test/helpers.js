import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../src/config.js";
import { buildApp } from "../src/app.js";
import { createMockDocker } from "../src/docker/mock.js";
import { seedDemo, seedMockContainers, DEMO_PASSWORD } from "../src/seed.js";
import { totpNow } from "../src/lib/crypto.js";

export async function makeApp(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rc-test-"));
  const cfg = loadConfig({ env: "test", demo: true, databaseUrl: "", pgliteDir: "", dataDir: dir, ageIdentityFile: path.join(dir, "age.key"), workDir: path.join(dir, "work"), appEnvDir: path.join(dir, "env"), healthTries: 2, healthIntervalMs: 0, internalToken: "test-internal-token", paystackSecret: "sk_test_paystack", cookieSecure: false, ...overrides });
  const docker = createMockDocker({ delayMs: 0 });
  const app = await buildApp(cfg, { docker });
  await seedDemo(app.ctx.db, app.ctx.sealer);
  await seedMockContainers(app.ctx.db, docker);
  return { app, cfg, docker };
}

// Signs in and returns a function that injects requests with the session cookie.
export async function login(app, email, { enrolTotp = true } = {}) {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: DEMO_PASSWORD } });
  if (res.statusCode !== 200) throw new Error(`login ${email}: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === "rc_session").value;
  const call = (method, url, payload, headers = {}) => app.inject({ method, url, payload, headers: { cookie: `rc_session=${cookie}`, ...headers } });
  let secret = null;
  if (res.json().mfa === "enrol" && enrolTotp) {
    secret = (await call("POST", "/api/auth/totp/setup")).json().secret;
    const en = await call("POST", "/api/auth/totp/enable", { code: totpNow(secret) });
    if (en.statusCode !== 200) throw new Error("enrol failed " + en.body);
  }
  call.secret = secret;
  call.mfa = res.json().mfa;
  return call;
}

// Waits until a deployment finishes.
export async function waitDeploy(call, appId, depId) {
  for (let i = 0; i < 200; i++) {
    const d = (await call("GET", `/api/apps/${appId}/deployments/${depId}`)).json();
    if (d.status !== "running") return d;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("deploy did not finish");
}
