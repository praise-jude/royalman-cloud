// Account → Wallet: balance, history, and the customer's own bank account number (lib/virtual-accounts.js).
import { z } from "zod";
import { balance, MIN_TOPUP, MAX_TOPUP } from "../lib/wallet.js";
import { myAccount, openAccount, vaEnabled } from "../lib/virtual-accounts.js";

export default async function walletRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const view = async (customerId) => {
    const { rows: tx } = await db.query("SELECT amount, kind, description, balance_after, created_at FROM wallet_tx WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100", [customerId]);
    return {
      balance: await balance(db, customerId), minTopup: MIN_TOPUP, maxTopup: MAX_TOPUP,
      tx: tx.map((t) => ({ amount: Number(t.amount), kind: t.kind, description: t.description, balanceAfter: Number(t.balance_after), at: t.created_at })),
      bank: { available: (await vaEnabled(db)) && ctx.payments?.kind === "korapay", account: await myAccount(db, customerId) },
    };
  };
  app.get("/api/account/wallet", { config: { customer: true } }, async (req) => view(req.customer.id));
  app.post("/api/account/wallet/bank-account", { config: { customer: true } }, async (req, reply) => {
    const r = await limiter.take(`va:${req.customer.id}`, cfg.env === "test" ? 100 : 3);
    if (!r.ok) return reply.code(429).send({ error: "too many tries — wait a little and try again" });
    if (!req.customer.email_verified_at) return reply.code(403).send({ error: "verify your email first (we sent you a link)" });
    const { bvn } = z.object({ bvn: z.string().trim().max(20) }).parse(req.body);
    try { await openAccount({ db, payments: ctx.payments, customer: req.customer, bvn: bvn.replace(/\s/g, "") }); }
    catch (e) {
      if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
      req.log.warn({ err: e.message }, "virtual account not created");
      return reply.code(502).send({ error: "the bank couldn't open your account just now — check your BVN and name match, then try again" });
    }
    return view(req.customer.id);
  });
}
