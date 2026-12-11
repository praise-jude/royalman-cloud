import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";

let admin, portal, pctx;
before(async () => {
  let cfg;
  ({ app: admin, cfg } = await makeApp({ serviceToken: "svc-test-token", portalUrl: "http://portal.test" }));
  pctx = await createContext({ ...cfg, service: "portal", serviceToken: "svc-test-token", portalUrl: "http://portal.test" },
    { db: admin.ctx.db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, skipMigrate: true });
  pctx.ownsDb = false;
  portal = await buildPortalApp({ ...cfg, portalUrl: "http://portal.test" }, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

test("contact form and new support requests get an automatic 'we got your message' email", async () => {
  const sent = [];
  pctx.mailer = { sendNow: async (m) => { sent.push(m); return { ok: true }; } };
  const r = await portal.inject({ method: "POST", url: "/api/public/contact", payload: { name: "Ada Obi", email: "ada@example.com", topic: "sales", message: "I need a website for my hotel please" } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "ada@example.com");
  assert.match(sent[0].text, /Hello Ada/);
  assert.match(sent[0].text, /as soon as they are online/);

  // A failing mail provider never breaks the form.
  pctx.mailer = { sendNow: async () => { throw new Error("mail down"); } };
  const r2 = await portal.inject({ method: "POST", url: "/api/public/contact", payload: { name: "Ada Obi", email: "ada@example.com", topic: "sales", message: "Second message about my hotel site" } });
  assert.equal(r2.statusCode, 200, r2.body);
});
