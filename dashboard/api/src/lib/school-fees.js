// School fees: a school bills its students (result_students) for a term. Parents pay from a private link by card or
// bank transfer through Korapay — the money less our fee goes to the school's wallet and can be withdrawn like payment
// link money. Cash or bank payments made to the school directly are recorded by the school. Online payment is off
// until the owner switches it on (settings.school_fees); keeping the records works either way.
import crypto from "node:crypto";
import { creditWallet } from "./wallet.js";
import { notifier } from "./virtual-accounts.js";
import { ngn } from "./payment-links.js";

export const FEE_DEFAULTS = { on_sale: false, fee_pct: 2, fee_min_kobo: 10000, fee_cap_kobo: 0, max_payment_kobo: 50_000_000, min_part_kobo: 100_000 };
export async function feeSettings(db) {
  return { ...FEE_DEFAULTS, ...((await db.query("SELECT value FROM settings WHERE key = 'school_fees'")).rows[0]?.value ?? {}) };
}
// Our fee in whole naira; a cap of 0 means no cap.
export const schoolFee = (amount, s) => {
  const f = Math.max(Number(s.fee_min_kobo), Math.ceil((amount * Number(s.fee_pct)) / 100 / 100) * 100);
  return Number(s.fee_cap_kobo) > 0 ? Math.min(f, Number(s.fee_cap_kobo)) : f;
};
const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });
export const newCode = () => `f${crypto.randomBytes(6).toString("hex")}`;
export const termName = (b) => `${["", "1st", "2nd", "3rd"][b.term]} term ${b.session}`;

const money = (s) => { const t = String(s ?? "").replace(/[₦,\s]/g, ""); return t === "" ? null : Number(t); };
const ALIASES = { admission_no: ["admission_no", "admission_number", "adm_no", "reg_no", "student_id"], name: ["name", "student_name", "full_name"], class: ["class", "class_name", "arm"],
  amount: ["amount", "fees", "fee"], parent_name: ["parent_name", "parent", "guardian"], parent_phone: ["parent_phone", "phone", "whatsapp"], parent_email: ["parent_email", "email"] };
const pick = (row, key) => { for (const k of ALIASES[key]) if (row[k] !== undefined && row[k] !== "") return row[k]; return ""; };

// Validates the school's file (rows from results.parseCsv). amount is in naira; empty means the bill's usual amount.
export function readStudents(rows, usualKobo) {
  const errors = [];
  const students = new Map();
  rows.forEach((r, i) => {
    const line = i + 2;
    const adm = pick(r, "admission_no"), name = pick(r, "name");
    if (!adm || !name) return errors.push(`line ${line}: admission_no and name are required`);
    const a = money(pick(r, "amount"));
    const amount = a === null ? usualKobo : Math.round(a) * 100;
    if (!Number.isFinite(amount) || amount < 10000 || amount > 1_000_000_000) return errors.push(`line ${line}: the amount should be in naira, ₦100 or more`);
    const email = pick(r, "parent_email").toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return errors.push(`line ${line}: ${email.slice(0, 40)} is not an email address`);
    if (students.has(adm)) return errors.push(`line ${line}: ${adm} appears twice`);
    students.set(adm, { admissionNo: adm.slice(0, 40), name: name.slice(0, 120), className: pick(r, "class").slice(0, 40), amount,
      parentName: pick(r, "parent_name").slice(0, 80), parentPhone: pick(r, "parent_phone").replace(/[^\d+]/g, "").slice(0, 20), parentEmail: email.slice(0, 160) });
  });
  if (rows.length > 5000) errors.push("too many rows — split the file by class");
  return { students, errors };
}

// Adds or updates students on a bill. What has already been paid is never changed.
export async function addStudents(db, schoolId, billId, students) {
  await db.tx(async (t) => {
    for (const s of students.values()) {
      const { rows: [st] } = await t.query(
        "INSERT INTO result_students (school_id, admission_no, name) VALUES ($1,$2,$3) ON CONFLICT (school_id, admission_no) DO UPDATE SET name = EXCLUDED.name RETURNING id",
        [schoolId, s.admissionNo, s.name]);
      await t.query(`INSERT INTO school_fee_items (bill_id, student_id, code, class_name, amount, parent_name, parent_phone, parent_email) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (bill_id, student_id) DO UPDATE SET class_name = EXCLUDED.class_name, amount = EXCLUDED.amount, parent_name = EXCLUDED.parent_name,
          parent_phone = EXCLUDED.parent_phone, parent_email = EXCLUDED.parent_email`,
        [billId, st.id, newCode(), s.className, s.amount, s.parentName, s.parentPhone, s.parentEmail]);
    }
  });
  return students.size;
}

export const ITEM_SQL = `SELECT i.*, b.title, b.session, b.term, b.lock_results, to_char(b.due_date, 'YYYY-MM-DD') AS due, st.name AS student_name, st.admission_no,
  s.name AS school_name, s.address AS school_address, s.phone AS school_phone, s.logo_url, s.customer_id
  FROM school_fee_items i JOIN school_fee_bills b ON b.id = i.bill_id JOIN result_students st ON st.id = i.student_id JOIN result_schools s ON s.id = b.school_id`;

export async function startFeePayment(ctx, item, { amount, name, email, callbackUrl }) {
  const s = await feeSettings(ctx.db);
  if (!s.on_sale || !ctx.payments) throw bad("online payment isn't open yet — please pay the school directly", 503);
  const owing = Number(item.amount) - Number(item.paid);
  if (owing <= 0) throw bad("these fees are already paid", 409);
  const least = Math.min(owing, Number(s.min_part_kobo));
  const most = Math.min(owing, Number(s.max_payment_kobo));
  if (!Number.isInteger(amount) || amount % 100 !== 0 || amount < least) throw bad(`the least you can pay is ${ngn(least)}`);
  if (amount > most) throw bad(`the most you can pay now is ${ngn(most)}`);
  const reference = `sf-${crypto.randomBytes(9).toString("hex")}`;
  await ctx.db.query(`INSERT INTO school_fee_payments (item_id, customer_id, reference, method, amount, fee, payer_name, payer_email) VALUES ($1,$2,$3,'online',$4,$5,$6,$7)`,
    [item.id, item.customer_id, reference, amount, schoolFee(amount, s), name, email]);
  const r = await ctx.payments.initialize({ email, amount, reference, callbackUrl: `${callbackUrl}?reference=${reference}`, metadata: { kind: "school_fees" } });
  return { reference, checkoutUrl: r.authorizationUrl };
}

// Korapay says it's paid (asked by us — a redirect is never proof): credit the school once, mark the student, send
// the parent their receipt.
export async function confirmFeePayment(ctx, reference) {
  const { db } = ctx;
  const find = async () => (await db.query("SELECT * FROM school_fee_payments WHERE reference = $1", [reference])).rows[0] ?? null;
  const p = await find();
  if (!p) return null;
  if (p.status === "paid" || p.method !== "online") return p;
  const v = await ctx.payments.verify(reference);
  if (!v.paid) return p;
  if (Number(v.amount) !== Number(p.amount) || (v.currency && v.currency !== "NGN")) {
    ctx.log?.warn?.({ reference, want: p.amount, got: v.amount }, "school fee amount mismatch");
    return p;
  }
  const { rows: [item] } = await db.query(`${ITEM_SQL} WHERE i.id = $1`, [p.item_id]);
  const net = Number(p.amount) - Number(p.fee);
  await creditWallet(db, p.customer_id, net, `School fees · ${item.student_name} (${item.admission_no}) ${ngn(p.amount)} (fee ${ngn(p.fee)})`, { transferRef: `fees:${reference}`, kind: "credit" });
  const done = await db.tx(async (t) => {
    const { rows: [d] } = await t.query("UPDATE school_fee_payments SET status = 'paid', paid_at = now() WHERE id = $1 AND status <> 'paid' RETURNING *", [p.id]);
    if (d) await t.query("UPDATE school_fee_items SET paid = paid + $2 WHERE id = $1", [p.item_id, p.amount]);
    return d;
  });
  if (!done) return find();
  const left = Math.max(0, Number(item.amount) - Number(item.paid) - Number(p.amount));
  const balance = left ? `Balance left: ${ngn(left)}.` : "The fees are now fully paid.";
  await notifier(ctx)(p.customer_id, "school_fees", `${ngn(p.amount)} school fees — ${item.student_name}`,
    `${p.payer_name} paid ${ngn(p.amount)} for ${item.student_name} (${item.admission_no}), ${item.title}, ${termName(item)}. ${balance} After the ${ngn(p.fee)} fee, ${ngn(net)} is in your wallet.`, `school_fees:${reference}`);
  if (p.payer_email) {
    try {
      await ctx.mailer?.sendNow?.({ to: p.payer_email, subject: `Receipt: ${ngn(p.amount)} school fees for ${item.student_name}`,
        text: `${item.school_name}\n\nReceived ${ngn(p.amount)} from ${p.payer_name} for ${item.student_name} (${item.admission_no}).\n${item.title}, ${termName(item)}\nReceipt number: ${reference}\n${balance}\n\nPaid through Royalman Cloud.` });
    } catch (e) { ctx.log?.warn?.({ err: e.message }, "school fee receipt"); }
  }
  return done;
}

// Worker: parents who never came back to the page.
export function createFeePoller(ctx) {
  let last = 0;
  return async () => {
    if (!ctx.payments || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 120_000)) return [];
    last = Date.now();
    const { rows } = await ctx.db.query("SELECT reference FROM school_fee_payments WHERE status = 'pending' AND created_at > now() - interval '24 hours' ORDER BY created_at DESC LIMIT 40");
    for (const r of rows) await confirmFeePayment(ctx, r.reference).catch((e) => ctx.log?.warn?.({ err: e.message }, "school fee check"));
    await ctx.db.query("UPDATE school_fee_payments SET status = 'expired' WHERE status = 'pending' AND created_at < now() - interval '24 hours'");
    return [];
  };
}
