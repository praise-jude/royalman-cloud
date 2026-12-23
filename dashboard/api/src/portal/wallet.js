// Account → Wallet: balance, history, and the customer's own bank account number (lib/virtual-accounts.js).
import { z } from "zod";
import { balance, MIN_TOPUP, MAX_TOPUP } from "../lib/wallet.js";
import { myAccount, openAccount, vaEnabled } from "../lib/virtual-accounts.js";

export default async function walletRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const view = async (customerId) => {
    const { rows: tx } = await db.query("SELECT amount, kind, description, balance_after, created_at FROM wallet_tx WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100", [customerId]);
    const { rows: [w] } = await db.query("SELECT owed FROM wallets WHERE customer_id = $1", [customerId]);
    const { rows: debts } = await db.query("SELECT amount, kind, description, owed_after, created_at FROM debt_tx WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50", [customerId]);
    return {
      balance: await balance(db, customerId), minTopup: MIN_TOPUP, maxTopup: MAX_TOPUP,
      // Money owed to Royalman: shown to the customer, never spendable.
      owed: Number(w?.owed ?? 0), owedHistory: debts.map((d) => ({ amount: Number(d.amount), kind: d.kind, description: d.description, owedAfter: Number(d.owed_after), at: d.created_at })),
      tx: tx.map((t) => ({ amount: Number(t.amount), kind: t.kind, description: t.description, balanceAfter: Number(t.balance_after), at: t.created_at })),
      bank: { available: (await vaEnabled(db)) && ctx.payments?.kind === "korapay", account: await myAccount(db, customerId) },
    };
  };
  app.get("/api/account/wallet", { config: { customer: true } }, async (req) => view(req.customer.id));
  app.post("/api/account/wallet/bank-account", { config: { customer: true } }, async (req, reply) => {
    const r = await limiter.take(`va:${req.customer.id}`, cfg.env === "test" ? 100 : 3);
    if (!r.ok) return reply.code(429).send({ error: "too many tries — wait a little and try again" });
    if (!req.customer.email_verified_at) return reply.code(403).send({ error: "verify your email first (we sent you a link)" });
    const b = z.object({ bvn: z.string().trim().max(20), name: z.string().trim().max(80).optional() }).parse(req.body);
    // The bank checks the name against the BVN record, so the customer can give it exactly as it is there.
    const name = (b.name || req.customer.name || "").replace(/\s+/g, " ").trim();
    if (name.split(" ").filter(Boolean).length < 2) return reply.code(400).send({ error: "enter your first and last name exactly as they are on your BVN" });
    try { await openAccount({ db, payments: ctx.payments, customer: { ...req.customer, name }, bvn: b.bvn.replace(/\s/g, "") }); }
    catch (e) {
      if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
      req.log.warn({ err: e.message }, "virtual account not created");
      const why = String(e.message).replace(/^korapay:\s*/i, "");
      if (/name/i.test(why) && /bvn/i.test(why)) return reply.code(422).send({ error: "The name doesn't match the name on your BVN. Type your first and last name exactly as the bank has them (check by dialling *565*0#), then try again." });
      if (/bvn/i.test(why)) return reply.code(422).send({ error: `The bank couldn't verify that BVN: ${why}. Check the 11 digits and try again.` });
      return reply.code(422).send({ error: `The bank couldn't open your account: ${why}. Please try again in a few minutes.` });
    }
    return view(req.customer.id);
  });
}
