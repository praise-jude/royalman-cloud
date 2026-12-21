// Papers for regulated numbers (migration 094). UK mobile numbers are handed out only to a named holder whose ID and
// address the carrier has checked. After payment the number waits in 'needs_docs'; the customer sends the papers
// ('docs_review'); this worker sends them to Telnyx for approval and, once approved, queues the number to be
// ordered (lib/numbers.js). Declined → back to 'needs_docs' with the reasons. Before the number is live the customer
// can cancel and get the money back in their wallet; unsent papers after 30 days are refunded the same way.
// The files are kept sealed only until the carrier approves them.
import { z } from "zod";
import { walletMove } from "./vtu.js";
import { notify } from "./numbers.js";

export const MAX_FILE = 4 * 1024 * 1024;
const COMPANY = "Royalman Digital Concepts (royalmancloud.com, Nigeria)";

// What the file really is, from its first bytes (the name and the browser's type can't be trusted).
function sniff(buf) {
  if (buf.subarray(0, 4).toString("latin1") === "%PDF") return { mime: "application/pdf", ext: "pdf" };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", ext: "png" };
  return null;
}

export function fileFrom(f, label) {
  const buf = Buffer.from(String(f?.data ?? "").replace(/^data:[^,]*,/, ""), "base64");
  if (buf.length < 1000) throw Object.assign(new Error(`add your ${label} (a photo or PDF)`), { statusCode: 400 });
  if (buf.length > MAX_FILE) throw Object.assign(new Error(`your ${label} is too big — keep it under 4 MB`), { statusCode: 400 });
  const kind = sniff(buf);
  if (!kind) throw Object.assign(new Error(`your ${label} must be a PDF, JPG or PNG`), { statusCode: 400 });
  const base = String(f?.name ?? label).replace(/\.[^.]*$/, "").replace(/[^\w-]+/g, "-").slice(0, 40) || "document";
  return { data: buf, mime: kind.mime, name: `${base}.${kind.ext}` };
}

export const intlPhone = (v) => {
  const d = String(v || "").replace(/[^\d+]/g, "");
  const n = d.startsWith("+") ? d : d.startsWith("234") ? `+${d}` : d.startsWith("0") ? `+234${d.slice(1)}` : `+${d}`;
  return /^\+\d{8,15}$/.test(n) ? n : null;
};

const text = (min, max) => z.string().trim().min(min).max(max);
export const docsSchema = z.object({
  holder: z.enum(["person", "business"]),
  firstName: text(1, 60), lastName: text(1, 60),
  businessName: z.string().trim().max(120).optional().default(""),
  contactPhone: text(7, 20),
  website: z.string().trim().max(200).optional().default(""),
  use: text(15, 400),
  street: text(3, 120), street2: z.string().trim().max(120).optional().default(""),
  city: text(2, 60), region: z.string().trim().max(60).optional().default(""), postcode: z.string().trim().max(20).optional().default(""),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "choose your country"),
  idDoc: z.object({ name: z.string().max(200).optional(), data: z.string().max(6_000_000) }),
  addressDoc: z.object({ name: z.string().max(200).optional(), data: z.string().max(6_000_000) }),
});

// The use-case note the carrier asks for: who holds it, what it's for, and that we resell it to that holder only.
export const useCaseText = (d) => {
  const who = d.holder === "business" ? `${d.businessName} (contact ${d.firstName} ${d.lastName})` : `${d.firstName} ${d.lastName}`;
  return `End user: ${who}. Use: ${d.use.replace(/\s+/g, " ")} Sub-allocation: yes. The number is provided by ${COMPANY}, a reseller, to the end user named here, who is its only user; it is not passed on to anyone else.`.slice(0, 1000);
};

export async function saveDocs(ctx, n, raw) {
  const b = docsSchema.parse(raw);
  const bad = (m) => Object.assign(new Error(m), { statusCode: 400 });
  if (b.holder === "business" && !b.businessName) throw bad("enter the business name");
  if (b.holder === "business" && !/^https?:\/\/[^\s/]+\.[^\s]+/.test(b.website)) throw bad("enter the business website, e.g. https://yourbusiness.com");
  const phone = intlPhone(b.contactPhone);
  if (!phone) throw bad("enter a phone number we can reach you on, e.g. 08031234567 or +44…");
  const id = fileFrom(b.idDoc, "ID document"), addr = fileFrom(b.addressDoc, "proof of address");
  const seal = (f) => ctx.sealer.seal(f.data.toString("base64"));
  await ctx.db.tx(async (t) => {
    const { rows: [mine] } = await t.query("UPDATE phone_numbers SET status = 'docs_review' WHERE id = $1 AND status = 'needs_docs' RETURNING id", [n.id]);
    if (!mine) throw Object.assign(new Error("this number isn't waiting for papers"), { statusCode: 409 });
    await t.query(
      `INSERT INTO number_docs (number_id, holder, first_name, last_name, business_name, contact_phone, website, use_case, street, street2, city, region, postcode, country,
         id_doc, id_doc_name, address_doc, address_doc_name, status, group_id, feedback, error, tries, submitted_at, sent_at, decided_at, checked_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'submitted',NULL,NULL,NULL,0,now(),NULL,NULL,NULL)
       ON CONFLICT (number_id) DO UPDATE SET holder = EXCLUDED.holder, first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, business_name = EXCLUDED.business_name,
         contact_phone = EXCLUDED.contact_phone, website = EXCLUDED.website, use_case = EXCLUDED.use_case, street = EXCLUDED.street, street2 = EXCLUDED.street2, city = EXCLUDED.city,
         region = EXCLUDED.region, postcode = EXCLUDED.postcode, country = EXCLUDED.country, id_doc = EXCLUDED.id_doc, id_doc_name = EXCLUDED.id_doc_name,
         address_doc = EXCLUDED.address_doc, address_doc_name = EXCLUDED.address_doc_name, status = 'submitted', group_id = NULL, feedback = NULL, error = NULL, tries = 0,
         submitted_at = now(), sent_at = NULL, decided_at = NULL, checked_at = NULL`,
      [n.id, b.holder, b.firstName, b.lastName, b.holder === "business" ? b.businessName : null, phone, b.holder === "business" ? b.website : null, useCaseText(b),
        b.street, b.street2 || null, b.city, b.region || null, b.postcode || null, b.country, await seal(id), id.name, await seal(addr), addr.name]);
  });
}

// Cancel a number that isn't live yet and put what was paid for it back in the wallet. Returns the amount, or null
// when there's nothing to cancel (already live, already cancelled, or not this customer's).
export async function refundNumber(ctx, numberId, { customerId = null, reason }) {
  const { db } = ctx;
  const done = await db.tx(async (t) => {
    const { rows: [n] } = await t.query(
      `SELECT n.*, oi.amount, oi.order_id FROM phone_numbers n LEFT JOIN order_items oi ON oi.id = n.order_item_id
       WHERE n.id = $1 AND ($2::uuid IS NULL OR n.customer_id = $2) AND n.status IN ('needs_docs', 'docs_review') FOR UPDATE OF n`, [numberId, customerId]);
    if (!n) return null;
    const amount = Number(n.amount ?? 0);
    await t.query("UPDATE phone_numbers SET status = 'cancelled', error = $2 WHERE id = $1", [n.id, reason]);
    await t.query("UPDATE number_docs SET id_doc = NULL, address_doc = NULL WHERE number_id = $1", [n.id]);
    if (n.order_item_id) await t.query("UPDATE order_items SET status = 'refunded', result = $2 WHERE id = $1", [n.order_item_id, JSON.stringify({ refunded: amount, reason })]);
    if (amount > 0) await walletMove(t, n.customer_id, amount, "refund", `Refund: UK number cancelled (${reason})`);
    return { amount, orderId: n.order_id, customerId: n.customer_id };
  });
  if (done?.orderId) await ctx.billing?.refreshOrderStatus?.(done.orderId).catch(() => {});
  return done;
}

export function createNumberDocs(ctx) {
  const { db, log } = ctx;
  const portalUrl = ctx.cfg.portalUrl || "";
  const telegram = (m) => ctx.automation?.notify?.(m)?.catch?.(() => {});
  const gap = ctx.cfg.env === "test" ? "0 seconds" : "10 minutes";

  async function send(d) {
    const p = ctx.numberProvider;
    try {
      if (!p?.submitDocs) throw new Error("phone numbers are not configured (TELNYX_API_KEY)");
      const open = async (sealed, name) => {
        const data = Buffer.from(await ctx.sealer.open(sealed), "base64");
        return { data, name, mime: name.endsWith(".pdf") ? "application/pdf" : name.endsWith(".png") ? "image/png" : "image/jpeg" };
      };
      const { groupId } = await p.submitDocs({
        country: d.country_code, type: d.number_type || "mobile", holder: d.holder, reference: `rc-number-${d.number_id}`,
        fields: { firstName: d.first_name, lastName: d.last_name, businessName: d.business_name, contactPhone: d.contact_phone, website: d.website, useCase: d.use_case,
          street: d.street, street2: d.street2, city: d.city, region: d.region, postcode: d.postcode, country: d.country },
        files: { id: await open(d.id_doc, d.id_doc_name), address: await open(d.address_doc, d.address_doc_name) },
      });
      await db.query("UPDATE number_docs SET status = 'pending', group_id = $2, sent_at = now(), checked_at = now(), error = NULL WHERE number_id = $1", [d.number_id, groupId]);
      await telegram(`📄 Papers for a UK number sent to Telnyx for approval (${d.holder === "business" ? d.business_name : `${d.first_name} ${d.last_name}`}).`);
    } catch (e) {
      const { rows: [r] } = await db.query("UPDATE number_docs SET tries = tries + 1, error = $2, checked_at = now() WHERE number_id = $1 RETURNING tries", [d.number_id, e.message.slice(0, 500)]);
      if (r?.tries === 5) await telegram(`🔴 Couldn't send a customer's UK number papers to Telnyx after 5 tries: ${e.message.slice(0, 300)}\nOpen Admin → Business → Phone numbers.`);
      log?.warn?.({ err: e.message }, "number papers send");
    }
  }

  async function check(d) {
    let r;
    try { r = await ctx.numberProvider.docsStatus(d.group_id); } catch (e) { log?.warn?.({ err: e.message }, "number papers status"); return; }
    if (r.status === "pending") return void (await db.query("UPDATE number_docs SET checked_at = now() WHERE number_id = $1", [d.number_id]));
    if (r.status === "approved") {
      await db.tx(async (t) => {
        await t.query("UPDATE number_docs SET status = 'approved', decided_at = now(), checked_at = now(), id_doc = NULL, address_doc = NULL WHERE number_id = $1", [d.number_id]);
        // The days spent waiting for approval aren't lost: the paid time starts now.
        await t.query("UPDATE phone_numbers SET status = 'queued', paid_until = now() + (paid_until - created_at) WHERE id = $1 AND status = 'docs_review'", [d.number_id]);
      });
      await notify(ctx, d.customer_id, "number_docs", "Your papers are approved — your UK number is being set up",
        `Good news: your papers for the UK number were approved. Your number is being set up now and you'll get another email when it's ready.\n\n${portalUrl}/account/numbers`, `number_docs_ok:${d.number_id}:${d.group_id}`);
      return;
    }
    const feedback = r.status === "expired" ? "The approval ran out. Please send your papers again." : r.feedback || null;
    await db.tx(async (t) => {
      await t.query("UPDATE number_docs SET status = 'declined', feedback = $2, decided_at = now(), checked_at = now(), id_doc = NULL, address_doc = NULL WHERE number_id = $1", [d.number_id, feedback]);
      await t.query("UPDATE phone_numbers SET status = 'needs_docs' WHERE id = $1 AND status = 'docs_review'", [d.number_id]);
    });
    await notify(ctx, d.customer_id, "number_docs", "Your papers for the UK number need another look",
      `The UK carrier couldn't accept the papers you sent${feedback ? `:\n\n${feedback}` : "."}\n\nPlease send them again (a clear photo or PDF; the proof of address must be from the last 3 months and show your name and address), or cancel and get your money back in your wallet: ${portalUrl}/account/numbers`,
      `number_docs_no:${d.number_id}:${d.group_id}`);
    await telegram(`🟡 Telnyx declined a customer's UK number papers${feedback ? `: ${feedback.slice(0, 200)}` : ""}. They've been asked to send them again.`);
  }

  async function tick() {
    const base = `SELECT d.*, n.customer_id, p.country AS country_code, p.number_type FROM number_docs d
      JOIN phone_numbers n ON n.id = d.number_id JOIN number_products p ON p.id = n.product_id WHERE n.status = 'docs_review'`;
    const { rows: toSend } = await db.query(`${base} AND d.status = 'submitted' AND d.tries < 5 AND (d.checked_at IS NULL OR d.checked_at < now() - interval '${gap}') ORDER BY d.submitted_at LIMIT 3`);
    for (const d of toSend) await send(d);
    const { rows: waiting } = await db.query(`${base} AND d.status = 'pending' AND (d.checked_at IS NULL OR d.checked_at < now() - interval '${gap}') ORDER BY d.checked_at NULLS FIRST LIMIT 10`);
    for (const d of waiting) await check(d);

    // Paid but no papers yet: one reminder after 2 days; refunded to the wallet after 30.
    const { rows: idle } = await db.query(
      `SELECT n.id, n.customer_id, n.created_at, d.decided_at FROM phone_numbers n LEFT JOIN number_docs d ON d.number_id = n.id
       WHERE n.status = 'needs_docs' AND GREATEST(n.created_at, coalesce(d.decided_at, n.created_at)) < now() - interval '2 days'`);
    for (const n of idle) {
      const since = new Date(Math.max(new Date(n.created_at).getTime(), new Date(n.decided_at ?? 0).getTime()));
      if (Date.now() - since.getTime() > 30 * 86400_000) {
        const r = await refundNumber(ctx, n.id, { reason: "papers not sent within 30 days" });
        if (r) await notify(ctx, n.customer_id, "number_docs", "Your UK number order was cancelled and refunded",
          `We didn't receive the papers for your UK number within 30 days, so the order was cancelled and ₦${(r.amount / 100).toLocaleString("en-NG")} was put back in your Royalman wallet. You can use it for anything on royalmancloud.com.`, `number_docs_refund:${n.id}`);
        continue;
      }
      await notify(ctx, n.customer_id, "number_docs", "Send your papers to get your UK number",
        `Your UK number is paid for. UK rules say we need your ID and a proof of address before the number can be given to you — it takes 2 minutes: ${portalUrl}/account/numbers\n\nIf you don't send them within 30 days, the order is cancelled and the money goes back to your wallet.`, `number_docs_remind:${n.id}:${since.toISOString().slice(0, 10)}`);
    }
    return [];
  }
  return { tick };
}

