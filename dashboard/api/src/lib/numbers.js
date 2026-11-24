// Virtual phone numbers (migration 029). The carrier is Telnyx: numbers are searched and ordered by the admin
// service (it holds TELNYX_API_KEY); texts arrive at the portal's webhook (signed with Telnyx's ed25519 key),
// are stored for the customer's inbox and emailed to them.
//   paid order → 'queued' → worker orders a number → 'active'
//   reminder 5 days before paid_until → 3-day grace → 'suspended' (texts not delivered) → released 14 days later
import crypto from "node:crypto";

export const AREA_CODE_RE = /^[2-9]\d{2}$/;

async function jfetch(url, { method = "GET", token, body } = {}) {
  const res = await fetch(url, {
    method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Telnyx ${method} ${new URL(url).pathname} → ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

export function telnyx({ apiKey, messagingProfileId, connectionId }) {
  const api = (p, o = {}) => jfetch(`https://api.telnyx.com/v2${p}`, { ...o, token: apiKey });
  return {
    name: "telnyx",
    // Any SMS-capable local number, in the area code when one is asked for (falls back to anywhere in the country).
    async search(country, areaCode) {
      const q = (ndc) => `/available_phone_numbers?filter[country_code]=${country}&filter[features][]=sms&filter[phone_number_type]=local&filter[limit]=1${ndc ? `&filter[national_destination_code]=${ndc}` : ""}`;
      const r = (areaCode && (await api(q(areaCode))).data?.[0]) || (await api(q(null))).data?.[0];
      if (!r) throw new Error(`no ${country} numbers available right now`);
      return r.phone_number;
    },
    async order(e164) {
      await api("/number_orders", { method: "POST", body: { phone_numbers: [{ phone_number: e164 }], ...(messagingProfileId ? { messaging_profile_id: messagingProfileId } : {}), ...(connectionId ? { connection_id: connectionId } : {}) } });
      // The number appears in the account within seconds.
      for (let i = 0; i < 6; i++) {
        const found = (await api(`/phone_numbers?filter[phone_number]=${encodeURIComponent(e164)}`)).data?.[0];
        if (found) return { providerId: String(found.id) };
        await new Promise((r) => setTimeout(r, 2000));
      }
      return { providerId: null };
    },
    async release(providerId, e164) {
      let id = providerId;
      if (!id && e164) id = (await api(`/phone_numbers?filter[phone_number]=${encodeURIComponent(e164)}`)).data?.[0]?.id;
      if (id) await api(`/phone_numbers/${id}`, { method: "DELETE" });
    },
  };
}

export function mockNumbers() {
  let n = 1000;
  return {
    name: "mock",
    async search(_country, areaCode) { return `+1${areaCode || "302"}555${String(n++).slice(-4)}`; },
    async order() { return { providerId: crypto.randomUUID() }; },
    async release() {},
  };
}

export function createNumberProvider(cfg) {
  const t = cfg.providers?.telnyx ?? {};
  return t.apiKey ? telnyx(t) : cfg.demo ? mockNumbers() : null;
}

// Telnyx signs `${timestamp}|${rawBody}` with ed25519; the public key (Mission Control → Keys) is base64 of 32 raw bytes.
export function verifyTelnyx(rawBody, signatureB64, timestamp, publicKeyB64, now = Date.now()) {
  if (!publicKeyB64 || !signatureB64 || !timestamp) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKeyB64, "base64")]), format: "der", type: "spki" });
    return crypto.verify(null, Buffer.concat([Buffer.from(`${timestamp}|`), Buffer.from(rawBody)]), key, Buffer.from(signatureB64, "base64"));
  } catch { return false; }
}

const fmtDate = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
export const prettyNumber = (e) => (e && /^\+1\d{10}$/.test(e) ? `+1 (${e.slice(2, 5)}) ${e.slice(5, 8)}-${e.slice(8)}` : e ?? "");

async function notify(ctx, customerId, kind, subject, body, key) {
  const { rows } = await ctx.db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id", [customerId, kind, subject, body, key]);
  if (rows.length) await ctx.mailer?.deliver(rows[0].id).catch(() => {});
}

// Inbound text (portal webhook). Kept once per carrier message id; emailed when the customer wants that.
export async function receiveText(ctx, { to, from, text, messageId }) {
  const { rows: [n] } = await ctx.db.query("SELECT * FROM phone_numbers WHERE e164 = $1 AND status = 'active'", [to]);
  if (!n) return { ignored: "no active number" };
  const body = String(text ?? "").slice(0, 2000);
  const { rows } = await ctx.db.query("INSERT INTO number_messages (number_id, from_number, body, provider_msg_id) VALUES ($1,$2,$3,$4) ON CONFLICT (provider_msg_id) DO NOTHING RETURNING id",
    [n.id, String(from ?? "unknown").slice(0, 40), body, messageId ?? null]);
  if (rows.length && n.email_sms) {
    await notify(ctx, n.customer_id, "number_sms", `New text to ${prettyNumber(n.e164)} from ${from}`,
      `${body}\n\n— received on your Royalman number ${prettyNumber(n.e164)}. See all texts: ${ctx.cfg.portalUrl}/account/numbers`, `sms:${rows[0].id}`);
  }
  return { stored: rows.length > 0 };
}

// Admin-service worker: order queued numbers, remind, suspend and release unpaid ones, re-activate renewed ones.
export function createNumberSales(ctx) {
  const { db, log } = ctx;
  const portalUrl = ctx.cfg.portalUrl || "";
  const telegram = (m) => ctx.automation?.notify?.(m)?.catch?.(() => {});

  async function provisionOne(n) {
    const { rows: [mine] } = await db.query("UPDATE phone_numbers SET status = 'provisioning' WHERE id = $1 AND status = 'queued' RETURNING *", [n.id]);
    if (!mine) return;
    const fail = async (msg) => {
      await db.query("UPDATE phone_numbers SET status = 'failed', error = $2 WHERE id = $1", [n.id, msg.slice(0, 500)]);
      if (n.order_item_id) await db.query("UPDATE order_items SET status = 'failed', result = $2 WHERE id = $1", [n.order_item_id, JSON.stringify({ error: "number could not be set up" })]);
      await telegram(`🔴 Phone number for a paid order could not be set up: ${msg}\nFix and retry, or refund.`);
      log?.error?.({ err: msg }, "number provision failed");
    };
    const p = ctx.numberProvider;
    if (!p) return fail("phone numbers are not configured (TELNYX_API_KEY)");
    const { rows: [prod] } = await db.query("SELECT * FROM number_products WHERE id = $1", [n.product_id]);
    let e164, ordered;
    try {
      e164 = await p.search(prod.country, n.area_code);
      ordered = await p.order(e164);
    } catch (e) { return fail(e.message); }
    await db.query("UPDATE phone_numbers SET e164 = $2, provider_id = $3, provider = $4, status = 'active', error = NULL WHERE id = $1", [n.id, e164, ordered.providerId, p.name]);
    if (n.order_item_id) {
      await db.query("UPDATE order_items SET status = 'done', result = $2 WHERE id = $1", [n.order_item_id, JSON.stringify({ numberId: n.id, number: e164 })]);
      const { rows: [it] } = await db.query("SELECT order_id FROM order_items WHERE id = $1", [n.order_item_id]);
      if (it) await ctx.billing?.refreshOrderStatus?.(it.order_id).catch(() => {});
    }
    await notify(ctx, n.customer_id, "number_ready", `Your number ${prettyNumber(e164)} is ready`,
      `Your ${prod.name} is active: ${prettyNumber(e164)}\n\nTexts sent to it appear in your account (${portalUrl}/account/numbers) and are emailed to you. Paid until ${fmtDate(n.paid_until)}.`, `number_ready:${n.id}`);
    await telegram(`📱 Phone number ${e164} set up for a customer.`);
  }

  async function tick() {
    const { rows: queued } = await db.query("SELECT * FROM phone_numbers WHERE status = 'queued' ORDER BY created_at LIMIT 5");
    for (const n of queued) await provisionOne(n).catch((e) => log?.warn?.({ err: e.message }, "number provision pass"));

    // Renewed after a suspension: texts flow again.
    const { rows: back } = await db.query("UPDATE phone_numbers SET status = 'active', suspended_at = NULL WHERE status = 'suspended' AND paid_until > now() RETURNING *");
    for (const n of back) await notify(ctx, n.customer_id, "number_resumed", `${prettyNumber(n.e164)} is back on`, `Thank you for renewing. Texts to ${prettyNumber(n.e164)} are delivered again, until ${fmtDate(n.paid_until)}.`, `number_resumed:${n.id}:${new Date(n.paid_until).toISOString()}`);

    const { rows: soon } = await db.query(
      `SELECT n.*, p.price_ngn FROM phone_numbers n JOIN number_products p ON p.id = n.product_id
       WHERE n.status = 'active' AND n.paid_until > now() AND n.paid_until <= now() + interval '5 days' AND (n.reminded_for IS NULL OR n.reminded_for <> n.paid_until)`);
    for (const n of soon) {
      await db.query("UPDATE phone_numbers SET reminded_for = paid_until WHERE id = $1", [n.id]);
      await notify(ctx, n.customer_id, "number_renewal", `Renew ${prettyNumber(n.e164)} before ${fmtDate(n.paid_until)}`,
        `Your number ${prettyNumber(n.e164)} is paid until ${fmtDate(n.paid_until)}. Renew for ₦${Number(n.price_ngn).toLocaleString("en-NG")} a month: ${portalUrl}/account/numbers\n\nIf it isn't renewed, texts stop 3 days after that date and the number is given up 14 days later — once given up it usually can't be got back.`,
        `number_renewal:${n.id}:${new Date(n.paid_until).toISOString()}`);
    }

    const { rows: overdue } = await db.query("UPDATE phone_numbers SET status = 'suspended', suspended_at = now() WHERE status = 'active' AND paid_until < now() - interval '3 days' RETURNING *");
    for (const n of overdue) await notify(ctx, n.customer_id, "number_suspended", `${prettyNumber(n.e164)} is paused`, `${prettyNumber(n.e164)} wasn't renewed, so texts to it are no longer delivered. Renew within 14 days at ${portalUrl}/account/numbers to keep the number.`, `number_suspended:${n.id}:${new Date(n.paid_until).toISOString()}`);

    const { rows: gone } = await db.query("SELECT * FROM phone_numbers WHERE status = 'suspended' AND suspended_at < now() - interval '14 days'");
    for (const n of gone) {
      try {
        await ctx.numberProvider?.release(n.provider_id, n.e164);
        await db.query("UPDATE phone_numbers SET status = 'released', released_at = now() WHERE id = $1", [n.id]);
      } catch (e) { log?.warn?.({ err: e.message }, "number release"); }
    }
    return [];
  }
  return { tick, provisionOne };
}
