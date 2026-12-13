// School fees — the school's side (account) and the parent's side (public, by the student's private link).
import crypto from "node:crypto";
import { z } from "zod";
import { parseCsv } from "../lib/results.js";
import { ngn } from "../lib/payment-links.js";
import { ITEM_SQL, addStudents, confirmFeePayment, feeSettings, readStudents, startFeePayment, termName } from "../lib/school-fees.js";

const UUID = /^[0-9a-f-]{36}$/i;
// 0803… → 234803… for wa.me links.
const intl = (p) => { const d = String(p).replace(/\D/g, ""); return d.startsWith("0") ? `234${d.slice(1)}` : d; };

export default async function schoolFeeRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const take = async (reply, key, n) => { const r = await limiter.take(key, cfg.env === "test" ? n * 100 : n); if (!r.ok) { reply.code(429).send({ error: "too many tries — wait a minute" }); return false; } return true; };
  const feeUrl = (code) => `${cfg.portalUrl}/fees/${code}`;
  const one = async (sql, args) => (await db.query(sql, args)).rows[0];
  const mySchool = (req, id) => UUID.test(id) ? one("SELECT * FROM result_schools WHERE id = $1 AND customer_id = $2", [id, req.customer.id]) : null;
  const myBill = (req, id) => UUID.test(id) ? one("SELECT b.*, s.name AS school_name FROM school_fee_bills b JOIN result_schools s ON s.id = b.school_id WHERE b.id = $1 AND s.customer_id = $2", [id, req.customer.id]) : null;
  const myItem = (req, id) => UUID.test(id) ? one(`${ITEM_SQL} WHERE i.id = $1 AND s.customer_id = $2`, [id, req.customer.id]) : null;
  const naira = z.number().int().min(100).max(10_000_000);
  const date = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d));
  const message = (i) => `Dear ${i.parent_name || "parent"}, ${i.school_name} reminds you that ${ngn(Number(i.amount) - Number(i.paid))} of ${i.title} (${termName(i)}) for ${i.student_name} is still to be paid${i.due ? ` by ${i.due}` : ""}. Pay or see the details here: ${feeUrl(i.code)}`;

  app.get("/api/account/fees", { config: { customer: true } }, async (req) => {
    const s = await feeSettings(db);
    const { rows: schools } = await db.query("SELECT id, name FROM result_schools WHERE customer_id = $1 ORDER BY created_at", [req.customer.id]);
    const { rows: bills } = await db.query(`SELECT b.id, b.school_id, b.session, b.term, b.title, b.amount, to_char(b.due_date, 'YYYY-MM-DD') AS due, b.lock_results,
        count(i.id)::int AS students, count(i.id) FILTER (WHERE i.paid >= i.amount)::int AS full_paid,
        COALESCE(sum(i.amount), 0) AS billed, COALESCE(sum(i.paid), 0) AS paid, COALESCE(sum(GREATEST(i.amount - i.paid, 0)), 0) AS owing
      FROM school_fee_bills b JOIN result_schools s ON s.id = b.school_id LEFT JOIN school_fee_items i ON i.bill_id = b.id
      WHERE s.customer_id = $1 GROUP BY b.id ORDER BY b.session DESC, b.term DESC, b.created_at DESC`, [req.customer.id]);
    return {
      onSale: !!s.on_sale, feePct: Number(s.fee_pct), feeMin: Number(s.fee_min_kobo), feeCap: Number(s.fee_cap_kobo), emailVerified: !!req.customer.email_verified_at,
      schools: schools.map((sc) => ({ ...sc, bills: bills.filter((b) => b.school_id === sc.id).map((b) => ({ id: b.id, session: b.session, term: b.term, title: b.title, amount: Number(b.amount), due: b.due,
        lockResults: b.lock_results, students: b.students, fullPaid: b.full_paid, billed: Number(b.billed), paid: Number(b.paid), owing: Number(b.owing) })) })),
    };
  });

  app.post("/api/account/fees/schools/:id/bills", { config: { customer: true } }, async (req, reply) => {
    const s = await mySchool(req, req.params.id);
    if (!s) return bad(reply, 404, "school not found");
    const b = z.object({ session: z.string().trim().regex(/^\d{4}\/\d{4}$/), term: z.number().int().min(1).max(3), title: z.string().trim().min(3).max(80),
      amountNaira: naira, due: date.optional(), lockResults: z.boolean().default(false) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "give the session (e.g. 2026/2027), term, a title and the amount in naira");
    const r = await one(`INSERT INTO school_fee_bills (school_id, session, term, title, amount, due_date, lock_results) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (school_id, session, term, title) DO NOTHING RETURNING id`, [s.id, b.data.session, b.data.term, b.data.title, b.data.amountNaira * 100, b.data.due ?? null, b.data.lockResults]);
    if (!r) return bad(reply, 409, "that fee already exists for this term");
    return reply.code(201).send(r);
  });
  app.patch("/api/account/fees/bills/:id", { config: { customer: true } }, async (req, reply) => {
    const bill = await myBill(req, req.params.id);
    if (!bill) return bad(reply, 404, "fee not found");
    const b = z.object({ lockResults: z.boolean().optional(), due: date.optional() }).parse(req.body);
    await db.query("UPDATE school_fee_bills SET lock_results = COALESCE($2, lock_results), due_date = COALESCE($3, due_date) WHERE id = $1", [bill.id, b.lockResults ?? null, b.due ?? null]);
    return { ok: true };
  });
  app.delete("/api/account/fees/bills/:id", { config: { customer: true } }, async (req, reply) => {
    const bill = await myBill(req, req.params.id);
    if (!bill) return bad(reply, 404, "fee not found");
    const paid = await one("SELECT 1 FROM school_fee_payments p JOIN school_fee_items i ON i.id = p.item_id WHERE i.bill_id = $1 AND p.status <> 'expired' LIMIT 1", [bill.id]);
    if (paid) return bad(reply, 409, "payments have been made on this fee, so it can't be deleted");
    await db.query("DELETE FROM school_fee_bills WHERE id = $1", [bill.id]);
    return { ok: true };
  });

  app.post("/api/account/fees/bills/:id/students", { config: { customer: true }, bodyLimit: 3 * 1024 * 1024 }, async (req, reply) => {
    const bill = await myBill(req, req.params.id);
    if (!bill) return bad(reply, 404, "fee not found");
    const { csv } = z.object({ csv: z.string().min(10).max(3_000_000) }).parse(req.body);
    const { students, errors } = readStudents(parseCsv(csv), Number(bill.amount));
    if (errors.length) return reply.code(400).send({ error: `${errors.length} problem${errors.length > 1 ? "s" : ""} in the file — nothing was saved`, problems: errors.slice(0, 20) });
    if (!students.size) return bad(reply, 400, "no students found — check the file has a header row");
    return { added: await addStudents(db, bill.school_id, bill.id, students) };
  });
  app.get("/api/account/fees/bills/:id", { config: { customer: true } }, async (req, reply) => {
    const bill = await myBill(req, req.params.id);
    if (!bill) return bad(reply, 404, "fee not found");
    const { rows: items } = await db.query(`${ITEM_SQL} WHERE i.bill_id = $1 ORDER BY i.class_name, st.name`, [bill.id]);
    const { rows: pays } = await db.query("SELECT p.* FROM school_fee_payments p JOIN school_fee_items i ON i.id = p.item_id WHERE i.bill_id = $1 AND p.status = 'paid' ORDER BY p.paid_at", [bill.id]);
    return {
      id: bill.id, title: bill.title, session: bill.session, term: bill.term, school: bill.school_name,
      students: items.map((i) => ({ id: i.id, name: i.student_name, admissionNo: i.admission_no, className: i.class_name, amount: Number(i.amount), paid: Number(i.paid),
        owing: Math.max(0, Number(i.amount) - Number(i.paid)), parentName: i.parent_name, parentPhone: i.parent_phone, parentEmail: i.parent_email, link: feeUrl(i.code),
        whatsapp: i.parent_phone && Number(i.paid) < Number(i.amount) ? `https://wa.me/${intl(i.parent_phone)}?text=${encodeURIComponent(message(i))}` : null,
        payments: pays.filter((p) => p.item_id === i.id).map((p) => ({ id: p.id, amount: Number(p.amount), method: p.method, reference: p.reference, payer: p.payer_name, at: p.paid_at })) })),
    };
  });

  // Money the parent paid the school directly (cash, POS, the school's own bank account).
  app.post("/api/account/fees/items/:id/cash", { config: { customer: true } }, async (req, reply) => {
    const i = await myItem(req, req.params.id);
    if (!i) return bad(reply, 404, "student not found");
    const b = z.object({ amountNaira: naira, payer: z.string().trim().max(80).optional() }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "enter the amount in naira (₦100 or more)");
    const amount = b.data.amountNaira * 100;
    if (amount > Number(i.amount) - Number(i.paid)) return bad(reply, 400, `only ${ngn(Math.max(0, Number(i.amount) - Number(i.paid)))} is still owed`);
    const reference = `sc-${crypto.randomBytes(9).toString("hex")}`;
    await db.tx(async (t) => {
      await t.query("INSERT INTO school_fee_payments (item_id, customer_id, reference, method, amount, payer_name, status, paid_at) VALUES ($1,$2,$3,'cash',$4,$5,'paid',now())",
        [i.id, req.customer.id, reference, amount, b.data.payer || i.parent_name || "Parent"]);
      await t.query("UPDATE school_fee_items SET paid = paid + $2 WHERE id = $1", [i.id, amount]);
    });
    return reply.code(201).send({ reference });
  });
  // Undo a mistake in the cash book. Online payments can't be removed.
  app.delete("/api/account/fees/payments/:id", { config: { customer: true } }, async (req, reply) => {
    if (!UUID.test(req.params.id)) return bad(reply, 404, "payment not found");
    const gone = await db.tx(async (t) => {
      const { rows: [p] } = await t.query("DELETE FROM school_fee_payments WHERE id = $1 AND customer_id = $2 AND method = 'cash' RETURNING item_id, amount", [req.params.id, req.customer.id]);
      if (p) await t.query("UPDATE school_fee_items SET paid = paid - $2 WHERE id = $1", [p.item_id, p.amount]);
      return p;
    });
    if (!gone) return bad(reply, 404, "only a payment you recorded yourself can be removed");
    return { ok: true };
  });
  app.delete("/api/account/fees/items/:id", { config: { customer: true } }, async (req, reply) => {
    const i = await myItem(req, req.params.id);
    if (!i) return bad(reply, 404, "student not found");
    if (await one("SELECT 1 FROM school_fee_payments WHERE item_id = $1 AND status <> 'expired' LIMIT 1", [i.id])) return bad(reply, 409, "this student has payments, so can't be removed");
    await db.query("DELETE FROM school_fee_items WHERE id = $1", [i.id]);
    return { ok: true };
  });

  // Email every parent who still owes and has an email address (at most once a day each).
  app.post("/api/account/fees/bills/:id/remind", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `fee-remind:${req.customer.id}`, 3))) return;
    const bill = await myBill(req, req.params.id);
    if (!bill) return bad(reply, 404, "fee not found");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    const { rows } = await db.query(`${ITEM_SQL} WHERE i.bill_id = $1 AND i.paid < i.amount AND i.parent_email <> '' AND (i.reminded_at IS NULL OR i.reminded_at < now() - interval '20 hours') LIMIT 500`, [bill.id]);
    let sent = 0;
    for (const i of rows) {
      try {
        const r = await ctx.mailer.sendNow({ to: i.parent_email, subject: `School fees reminder — ${i.student_name}`, text: `${message(i)}\n\nSent for ${i.school_name} by Royalman Cloud.` });
        if (r?.ok === false) continue;
        await db.query("UPDATE school_fee_items SET reminded_at = now() WHERE id = $1", [i.id]);
        sent++;
      } catch (e) { req.log.warn({ err: e.message }, "fee reminder"); }
    }
    return { sent };
  });

  // ---------- parents (public, by the private link) ----------
  const byCode = (code) => /^f[0-9a-f]{12}$/.test(code) ? one(`${ITEM_SQL} WHERE i.code = $1`, [code]) : null;
  app.get("/api/public/fees/:code", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `fee-view:${req.ip}`, 60))) return;
    const i = await byCode(req.params.code);
    if (!i) return bad(reply, 404, "this fee link doesn't exist");
    const s = await feeSettings(db);
    const { rows: pays } = await db.query("SELECT reference, amount, method, paid_at FROM school_fee_payments WHERE item_id = $1 AND status = 'paid' ORDER BY paid_at", [i.id]);
    const owing = Math.max(0, Number(i.amount) - Number(i.paid));
    return { school: { name: i.school_name, address: i.school_address, phone: i.school_phone, logoUrl: i.logo_url }, student: { name: i.student_name, admissionNo: i.admission_no, className: i.class_name },
      title: i.title, term: termName(i), due: i.due, amount: Number(i.amount), paid: Number(i.paid), owing, open: !!s.on_sale && !!ctx.payments,
      least: Math.min(owing, Number(s.min_part_kobo)), most: Math.min(owing, Number(s.max_payment_kobo)),
      payments: pays.map((p) => ({ reference: p.reference, amount: Number(p.amount), method: p.method, at: p.paid_at })) };
  });
  app.post("/api/public/fees/:code", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `fee-pay:${req.ip}`, 10))) return;
    const i = await byCode(req.params.code);
    if (!i) return bad(reply, 404, "this fee link doesn't exist");
    const b = z.object({ amountNaira: naira, name: z.string().trim().min(2).max(80), email: z.string().trim().email().max(160) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "enter your name, a valid email and the amount");
    try {
      return await startFeePayment(ctx, i, { amount: b.data.amountNaira * 100, name: b.data.name, email: b.data.email.toLowerCase(), callbackUrl: feeUrl(i.code) });
    } catch (e) { return bad(reply, e.statusCode ?? 500, e.message); }
  });
  app.get("/api/public/fees/status/:reference", { config: { public: true } }, async (req, reply) => {
    if (!/^sf-[0-9a-f]{18}$/.test(req.params.reference)) return bad(reply, 404, "payment not found");
    if (!(await take(reply, `fee-stat:${req.ip}`, 30))) return;
    const p = await confirmFeePayment(ctx, req.params.reference).catch(() => null);
    if (!p) return bad(reply, 404, "payment not found");
    return { status: p.status, amount: Number(p.amount) };
  });
}
