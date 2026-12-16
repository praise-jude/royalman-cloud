// The quick check the server runs before going live (scripts/linux/deploy.mjs): both apps start on a brand-new database
// (every migration runs), an admin can sign in, and the public site answers. The whole suite runs on the developer's machine
// before every push; add [full-tests] to a commit message to run all of it on the server too.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp, login } from "./helpers.js";
import { seedCatalog } from "../src/seed.js";
import { createContext } from "../src/context.js";
import { buildPortalApp } from "../src/portal/app.js";

let admin, cfg, portal;
before(async () => {
  ({ app: admin, cfg } = await makeApp());
  await seedCatalog(admin.ctx.db);
  const pctx = await createContext({ ...cfg, service: "portal" }, { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp(cfg, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

test("smoke: the admin API starts on a fresh database, an admin signs in and the Marketing and WhatsApp pages answer", async () => {
  const staff = await login(admin, "praise@royalman.ng");
  assert.equal((await staff("GET", "/api/auth/me")).statusCode, 200);
  assert.equal((await staff("GET", "/api/marketing")).statusCode, 200);
  assert.equal((await staff("GET", "/api/whatsapp-setup")).statusCode, 200);
  assert.equal((await staff("GET", "/api/outreach/followups")).statusCode, 200);
});

test("smoke: the customer API starts and answers its health check", async () => {
  const r = await portal.inject({ method: "GET", url: "/api/health" });
  assert.equal(r.statusCode, 200, r.body);
});
