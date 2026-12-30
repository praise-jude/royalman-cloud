import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeApp } from "./helpers.js";
import { buildPortalApp } from "../src/portal/app.js";
import { createContext } from "../src/context.js";
import { walletMove } from "../src/lib/vtu.js";

// Vidora credits are paid from the Royalman wallet and "Open Vidora" signs in with a one-time link. Vidora itself is
// faked here (pctx.vidoraFetch); nothing leaves the test.
const TOKEN = "test-vidora-token-not-real-".padEnd(48, "x");
const PACKS = [{ id: "starter", name: "Starter", credits: 100, naira: 3000, note: "" }, { id: "creator", name: "Creator", credits: 300, naira: 8500, note: "" }];
let admin, portal, pctx, db;
const vidora = { credited: new Map(), down: false, loseAnswer: false, calls: [] };
before(async () => {
  const { app, cfg } = await makeApp({ portalUrl: "http://portal.test", korapaySecret: "" });
  admin = app;
  db = admin.ctx.db;
  const pcfg = { ...cfg, service: "portal", portalUrl: "http://portal.test", vidora: { url: "http://127.0.0.1:3600", token: TOKEN } };
  pctx = await createContext(pcfg, { db, sealer: admin.ctx.sealer, payments: admin.ctx.payments, registrar: null, skipMigrate: true });
  pctx.ownsDb = false;
  pctx.vidoraFetch = async (url, o) => {
    assert.equal(o.headers["x-royalman-token"], TOKEN);
    const path = url.replace("http://127.0.0.1:3600/api/service", "");
    const body = o.body ? JSON.parse(o.body) : {};
    vidora.calls.push(path);
    const json = (x, status = 200) => new Response(JSON.stringify(x), { status });
    if (path === "/account") return json({ packs: PACKS, credits: [...vidora.credited.values()].filter((c) => c.email === body.email).reduce((n, c) => n + c.credits, 0), history: [] });
    if (path === "/credit") {
      if (vidora.down) throw new TypeError("fetch failed");
      const pack = PACKS.find((p) => p.id === body.packId);
      if (!pack || pack.naira !== body.naira) return json({ error: "changed" }, 409);
      if (!vidora.credited.has(body.reference)) vidora.credited.set(body.reference, { email: body.email, credits: pack.credits });
      if (vidora.loseAnswer) throw new TypeError("socket hang up");
      return json({ ok: true, credits: pack.credits, balance: 0 });
    }
    if (path.startsWith("/credit/")) return json({ found: vidora.credited.has(path.slice(8)) });
    return json({ error: "Not found." }, 404);
  };
  portal = await buildPortalApp(pcfg, { ctx: pctx });
});
after(async () => { await portal.close(); await admin.close(); });

const wallet = async (id) => Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [id])).rows[0]?.balance ?? 0);

test("Vidora credits: paid from the wallet, refunded when Vidora can't add them, sign-in link only for a confirmed email", async () => {
  const r = await portal.inject({ method: "POST", url: "/api/account/register", payload: { email: "Vid1@Example.com", password: "correct-horse-battery", name: "Ada Films", acceptTerms: true } });
  const cookie = r.cookies.find((c) => c.name === "rc_customer").value;
  const me = (method, url, payload) => portal.inject({ method, url, payload, headers: { cookie: `rc_customer=${cookie}` } });
  const { rows: [cust] } = await db.query("SELECT id FROM customers WHERE lower(email) = 'vid1@example.com'");

  // Unconfirmed email: nothing can be bought or opened.
  await db.query("UPDATE customers SET email_verified_at = NULL WHERE id = $1", [cust.id]);
  assert.equal((await me("POST", "/api/account/vidora/buy", { packId: "starter" })).statusCode, 403);
  assert.equal((await me("POST", "/api/account/vidora/open")).statusCode, 403);
  await db.query("UPDATE customers SET email_verified_at = now() WHERE id = $1", [cust.id]);

  let page = (await me("GET", "/api/account/vidora")).json();
  assert.equal(page.ready, true);
  assert.equal(page.emailVerified, true);
  assert.equal(page.packs.length, 2);
  assert.equal(page.wallet, 0);

  // Empty wallet: 402, and Vidora is never asked to add credits.
  vidora.calls = [];
  const broke = await me("POST", "/api/account/vidora/buy", { packId: "starter" });
  assert.equal(broke.statusCode, 402);
  assert.ok(!vidora.calls.includes("/credit"));

  await db.tx((t) => walletMove(t, cust.id, 2_000_000, "topup", "test top-up"));
  const ok = await me("POST", "/api/account/vidora/buy", { packId: "creator" });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().credits, 300);
  assert.equal(await wallet(cust.id), 2_000_000 - 850_000);
  const [ref, got] = [...vidora.credited.entries()][0];
  assert.match(ref, /^rc_[a-f0-9]{32}$/);
  assert.deepEqual(got, { email: "vid1@example.com", credits: 300 });
  const tx = (await db.query("SELECT amount, kind, description FROM wallet_tx WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 1", [cust.id])).rows[0];
  assert.deepEqual([Number(tx.amount), tx.kind, tx.description], [-850_000, "charge", "Vidora AI: 300 credits (Creator pack)"]);

  // Unknown pack.
  assert.equal((await me("POST", "/api/account/vidora/buy", { packId: "huge" })).statusCode, 400);

  // Vidora down when adding credits: the wallet gets its money back.
  vidora.down = true;
  const before = await wallet(cust.id);
  const down = await me("POST", "/api/account/vidora/buy", { packId: "starter" });
  assert.equal(down.statusCode, 424);
  assert.match(down.json().error, /refunded/);
  assert.equal(await wallet(cust.id), before);
  vidora.down = false;

  // Vidora added the credits but the answer was lost: found on the check, so no refund and no double credits.
  vidora.loseAnswer = true;
  const lost = await me("POST", "/api/account/vidora/buy", { packId: "starter" });
  assert.equal(lost.statusCode, 200, lost.body);
  assert.equal(await wallet(cust.id), before - 300_000);
  assert.equal([...vidora.credited.values()].filter((c) => c.credits === 100).length, 1);
  vidora.loseAnswer = false;

  // Open Vidora: a one-time link signed with a key derived from the shared token (the token itself isn't in it).
  const open = (await me("POST", "/api/account/vidora/open")).json();
  assert.ok(open.url.startsWith("https://vidora.royalmancloud.com/?rc="));
  assert.ok(!open.url.includes(TOKEN));
  const [body, sig] = decodeURIComponent(open.url.split("?rc=")[1]).split(".");
  const key = crypto.createHmac("sha256", TOKEN).update("vidora-sign-in").digest();
  assert.equal(crypto.createHmac("sha256", key).update(body).digest("base64url"), sig);
  const p = JSON.parse(Buffer.from(body, "base64url").toString());
  assert.equal(p.e, "vid1@example.com");
  assert.equal(p.n, "Ada Films");
  assert.ok(p.x > Date.now() && p.x <= Date.now() + 5 * 60_000);

  // Not connected (no token): the page says so and nothing can be bought.
  const keep = pctx.cfg.vidora.token;
  pctx.cfg.vidora.token = "";
  page = (await me("GET", "/api/account/vidora")).json();
  assert.equal(page.ready, false);
  assert.equal((await me("POST", "/api/account/vidora/buy", { packId: "starter" })).statusCode, 503);
  pctx.cfg.vidora.token = keep;
});
