// Admin: payment links and refer & earn — switches and prices, what came in, and the withdrawals waiting for approval
// (lib/payment-links.js). The 2-minute worker checks buyers' payments and payouts Korapay was still processing.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { createFeePoller, feeSettings } from "../lib/school-fees.js";
import { createReminderCheck } from "../lib/reminders.js";
import { createLinkPoller, decideWithdrawal, linkSettings, withdrawable } from "../lib/payment-links.js";
import { createBookingWorker } from "../lib/bookings.js";
import { assistantSettings } from "../lib/shop-assistant.js";
import { writerSettings } from "../lib/content-writer.js";
import { codefixSettings } from "../lib/codefix.js";
import { referralSettings } from "../lib/referrals.js";

export default async function paymentLinksAdminRoutes(app, { ctx }) {
  const { db } = ctx;
  ctx.automation?.addCheck?.(createLinkPoller(ctx));
  ctx.automation?.addCheck?.(createFeePoller(ctx));
  ctx.automation?.addCheck?.(createBookingWorker(ctx));
  ctx.automation?.addCheck?.(createReminderCheck(ctx));

  app.get("/api/payment-links/admin", { config: { perm: "read" } }, async () => {
    const s = await linkSettings(db), r = await referralSettings(db);
    const { rows: [k] } = await db.query(`SELECT
        (SELECT count(*)::int FROM payment_links) AS links,
        (SELECT COALESCE(sum(amount), 0) FROM payment_link_payments WHERE status = 'paid' AND paid_at > now() - interval '30 days') AS volume30,
        (SELECT COALESCE(sum(fee), 0) FROM payment_link_payments WHERE status = 'paid' AND paid_at > now() - interval '30 days') AS fees30,
        (SELECT COALESCE(sum(fee), 0) FROM wallet_withdrawals WHERE status = 'paid' AND created_at > now() - interval '30 days') AS wfees30,
        (SELECT count(*)::int FROM referral_rewards WHERE created_at > now() - interval '30 days') AS rewards30`);
    const { rows: wds } = await db.query(`SELECT w.*, c.email, c.name AS customer_name, c.created_at AS customer_since FROM wallet_withdrawals w JOIN customers c ON c.id = w.customer_id
      WHERE w.status IN ('pending', 'sending') OR w.created_at > now() - interval '7 days' ORDER BY (w.status = 'pending') DESC, w.created_at DESC LIMIT 50`);
    const rows = [];
    for (const w of wds) rows.push({ id: w.id, customer: w.customer_name, email: w.email, customerSince: w.customer_since, amount: Number(w.amount), fee: Number(w.fee),
      bank: w.bank_name, accountNumber: w.account_number, accountName: w.account_name, status: w.status, note: w.note, at: w.created_at,
      stillWithdrawable: w.status === "pending" ? await withdrawable(db, w.customer_id) : null });
    const fees = await feeSettings(db), shop = await assistantSettings(db), writer = await writerSettings(db), codefix = await codefixSettings(db);
    const { rows: [sf] } = await db.query("SELECT COALESCE(sum(amount), 0) AS volume, COALESCE(sum(fee), 0) AS fees FROM school_fee_payments WHERE method = 'online' AND status = 'paid' AND paid_at > now() - interval '30 days'");
    return { fees: { ...fees, volume30: Number(sf.volume), earned30: Number(sf.fees) }, shop, writer, codefix, links: s, referrals: r, kpis: { links: k.links, volume30: Number(k.volume30), fees30: Number(k.fees30) + Number(k.wfees30), rewards30: k.rewards30 }, withdrawals: rows };
  });

  app.post("/api/payment-links/withdrawals/:id", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ approve: z.boolean(), note: z.string().trim().max(300).optional() }).parse(req.body ?? {});
    try {
      const w = await decideWithdrawal(ctx, req.params.id, { approve: b.approve, by: req.user?.email ?? "staff", note: b.note });
      await audit(db, req, b.approve ? "withdrawal.approve" : "withdrawal.reject", "wallet_withdrawals", { id: req.params.id, amount: Number(w.amount), status: w.status });
      return { status: w.status, note: w.note ?? null };
    } catch (e) { return reply.code(e.statusCode ?? 500).send({ error: e.message }); }
  });
}
