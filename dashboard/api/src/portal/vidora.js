// Account → Vidora AI video. Vidora (vidora.royalmancloud.com, same server) makes the videos, but every payment is
// made here: a credit pack is paid from the Royalman wallet, then Vidora adds the credits to the Vidora account with
// the customer's email (Vidora routes/service.ts, shared token VIDORA_SERVICE_TOKEN). "Open Vidora" gives a one-time
// signed link that signs the customer in to that same Vidora account. Both need a confirmed email, because the email
// is what joins the two accounts.
import crypto from "node:crypto";
import { z } from "zod";
import { walletMove } from "../lib/vtu.js";
import { balance as walletBalance } from "../lib/wallet.js";

export const VIDORA_SITE = "https://vidora.royalmancloud.com";

// The same derivation as Vidora's lib/royalman.ts: the shared token itself never goes into a link.
export function vidoraTicket(token, email, name, now = Date.now()) {
  const key = crypto.createHmac("sha256", token).update("vidora-sign-in").digest();
  const body = Buffer.from(JSON.stringify({ e: email, n: name || "", x: now + 5 * 60_000, j: crypto.randomBytes(12).toString("hex") })).toString("base64url");
  return `${body}.${crypto.createHmac("sha256", key).update(body).digest("base64url")}`;
}

export default async function vidoraRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const take = async (reply, key, n) => { const r = await limiter.take(key, cfg.env === "test" ? n * 100 : n); if (!r.ok) { reply.code(429).send({ error: "too many tries — wait a minute" }); return false; } return true; };
  const vcfg = () => cfg.vidora ?? {};
  const call = async (method, path, body) => {
    const v = vcfg();
    const res = await (ctx.vidoraFetch ?? fetch)(`${v.url}/api/service${path}`, {
      method, headers: { "x-royalman-token": v.token, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(json.error || `Vidora answered ${res.status}`); e.status = res.status; throw e; }
    return json;
  };
  const ready = () => (vcfg().token ?? "").length >= 32;

  app.get("/api/account/vidora", { config: { customer: true } }, async (req) => {
    const c = req.customer;
    const out = { ready: ready(), site: VIDORA_SITE, emailVerified: !!c.email_verified_at, email: c.email, wallet: await walletBalance(db, c.id), packs: [], credits: null, owner: false, history: [], down: false };
    if (!out.ready) return out;
    try {
      const v = await call("POST", "/account", { email: c.email });
      Object.assign(out, { packs: v.packs ?? [], credits: v.credits, owner: !!v.owner, history: v.history ?? [] });
    } catch { out.down = true; }
    return out;
  });

  app.post("/api/account/vidora/open", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `vidora-open:${req.customer.id}`, 20))) return;
    if (!ready()) return bad(reply, 503, "Vidora is being connected — please try again shortly");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    return { url: `${VIDORA_SITE}/?rc=${vidoraTicket(vcfg().token, req.customer.email.toLowerCase(), req.customer.name)}` };
  });

  app.post("/api/account/vidora/buy", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `vidora-buy:${req.customer.id}`, 6))) return;
    const b = z.object({ packId: z.string().max(30) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "choose a credit pack");
    if (!ready()) return bad(reply, 503, "Vidora is being connected — please try again shortly");
    const c = req.customer;
    if (!c.email_verified_at) return bad(reply, 403, "confirm your account email first");

    // Vidora's own pack list is the price list, so both sides always agree.
    let packs;
    try { packs = (await call("POST", "/account", { email: c.email })).packs ?? []; } catch { return bad(reply, 503, "Vidora isn't answering right now — nothing was charged, please try again in a minute"); }
    const pack = packs.find((p) => p.id === b.data.packId);
    if (!pack) return bad(reply, 400, "choose a credit pack");
    const amount = Math.round(Number(pack.naira) * 100);
    const reference = `rc_${crypto.randomBytes(16).toString("hex")}`;
    try {
      await db.tx((t) => walletMove(t, c.id, -amount, "charge", `Vidora AI: ${Number(pack.credits).toLocaleString("en-NG")} credits (${pack.name} pack)`));
    } catch (e) {
      if (e.statusCode) return bad(reply, e.statusCode, e.message);
      throw e;
    }

    // Vidora adds credits once per reference, so asking again after a lost answer is safe.
    const order = { email: c.email.toLowerCase(), name: c.name || "", reference, packId: pack.id, naira: pack.naira };
    let done = null;
    for (let i = 0; i < 3 && !done; i++) {
      try { done = await call("POST", "/credit", order); } catch (e) { if (e.status === 409 || e.status === 400) break; }
    }
    if (!done) {
      const found = await call("GET", `/credit/${reference}`).then((r) => r.found).catch(() => false);
      if (found) done = { credits: pack.credits };
    }
    if (!done) {
      await db.tx((t) => walletMove(t, c.id, amount, "refund", `Refund: Vidora credits couldn't be added (${pack.name} pack)`));
      req.log.error({ reference }, "vidora credit failed; wallet refunded");
      return bad(reply, 424, "Vidora couldn't add the credits just now, so your wallet was refunded. Please try again in a minute.");
    }
    return { ok: true, credits: done.credits ?? pack.credits, balance: done.balance ?? null, wallet: await walletBalance(db, c.id) };
  });
}
