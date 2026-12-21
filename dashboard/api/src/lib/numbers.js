// Virtual phone numbers (migration 029). The carrier is Telnyx: numbers are searched and ordered by the admin
// service (it holds TELNYX_API_KEY); texts arrive at the portal's webhook (signed with Telnyx's ed25519 key),
// are stored for the customer's inbox and emailed to them.
//   paid order → 'queued' → worker orders a number → 'active'
//   reminder 5 days before paid_until → 3-day grace → 'suspended' (texts not delivered) → released 14 days later
import crypto from "node:crypto";
import { cleanUpVoicemail } from "./voicemail.js";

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
    // Prepaid credit left in the Telnyx account, in US dollars.
    async balance() { return Number((await api("/balance")).data?.balance); },
    // Any SMS-capable local number, in the area code when one is asked for (falls back to anywhere in the country).
    async search(country, areaCode, type = "local") {
      const q = (ndc) => `/available_phone_numbers?filter[country_code]=${country}&filter[features][]=sms&filter[phone_number_type]=${type}&filter[limit]=1${ndc ? `&filter[national_destination_code]=${ndc}` : ""}`;
      const r = (areaCode && (await api(q(areaCode))).data?.[0]) || (await api(q(null))).data?.[0];
      if (!r) throw new Error(`no ${country} numbers available right now`);
      return r.phone_number;
    },
    // Numbers that need papers (UK) are ordered with the approved requirement group; the order then completes
    // within minutes, so the number may not be in the account yet when this returns (lookup() finds it later).
    async order(e164, { requirementGroupId } = {}) {
      await api("/number_orders", { method: "POST", body: { phone_numbers: [{ phone_number: e164, ...(requirementGroupId ? { requirement_group_id: requirementGroupId } : {}) }], ...(messagingProfileId ? { messaging_profile_id: messagingProfileId } : {}), ...(connectionId ? { connection_id: connectionId } : {}) } });
      // The number appears in the account within seconds.
      for (let i = 0; i < 6; i++) {
        const found = (await api(`/phone_numbers?filter[phone_number]=${encodeURIComponent(e164)}`)).data?.[0];
        if (found) return { providerId: String(found.id) };
        await new Promise((r) => setTimeout(r, 2000));
      }
      return { providerId: null };
    },
    async lookup(e164) {
      const found = (await api(`/phone_numbers?filter[phone_number]=${encodeURIComponent(e164)}`)).data?.[0];
      return found ? String(found.id) : null;
    },
    // The holder's papers for a regulated number (lib/number-docs.js): the two files are uploaded, the address
    // saved, every requirement the carrier lists for that country and number type filled in, and the group sent
    // for approval. Files must be attached within 30 minutes of upload, so it all happens in one go.
    async submitDocs({ country, type, holder, fields, files, reference }) {
      const reqs = (await api(`/requirements?filter[country_code]=${country}&filter[phone_number_type]=${type}&filter[action]=ordering`)).data?.[0]?.requirement_types ?? [];
      const upload = async (f) => {
        const form = new FormData();
        form.append("file", new Blob([f.data], { type: f.mime }), f.name);
        form.append("customer_reference", reference);
        const res = await fetch("https://api.telnyx.com/v2/documents", { method: "POST", headers: { authorization: `Bearer ${apiKey}` }, body: form, signal: AbortSignal.timeout(60000) });
        const text = await res.text();
        if (!res.ok) throw new Error(`Telnyx POST /documents → ${res.status} ${text.slice(0, 200)}`);
        return JSON.parse(text).data.id;
      };
      // Work out what each requirement is first, so nothing is uploaded when one can't be filled.
      const kindOf = (r) => {
        const name = String(r.name || "").toLowerCase();
        if (r.type === "address") return "address";
        if (r.type === "document") return /address/.test(name) ? "addressDoc" : "idDoc";
        if (/website/.test(name)) return "website";
        if (/contact/.test(name)) return "contact";
        if (/use case/.test(name)) return "useCase";
        throw new Error(`the carrier asks for something new for ${country} numbers: "${r.name}" — the form needs updating`);
      };
      const plan = reqs.map((r) => [r, kindOf(r)]).filter(([, k]) => k !== "website" || (holder === "business" && fields.website));
      const values = [];
      for (const [r, kind] of plan) {
        let value;
        if (kind === "address") {
          value = (await api("/addresses", { method: "POST", body: {
            first_name: fields.firstName, last_name: fields.lastName, business_name: fields.businessName || `${fields.firstName} ${fields.lastName}`,
            street_address: fields.street, extended_address: fields.street2 || undefined, locality: fields.city, administrative_area: fields.region || undefined,
            postal_code: fields.postcode || undefined, country_code: fields.country, phone_number: fields.contactPhone, customer_reference: reference } })).data.id;
        } else if (kind === "addressDoc") value = await upload(files.address);
        else if (kind === "idDoc") value = await upload(files.id);
        else if (kind === "website") value = fields.website;
        else if (kind === "contact") value = `Contact: ${fields.firstName} ${fields.lastName} | Business: ${fields.businessName || "N/A"} | Phone: ${fields.contactPhone}`;
        else value = fields.useCase;
        values.push({ requirement_id: r.id, field_value: String(value) });
      }
      const group = (await api("/requirement_groups", { method: "POST", body: { country_code: country, phone_number_type: type, action: "ordering",
        end_user_type: holder === "business" ? "company" : "individual", customer_reference: reference, regulatory_requirements: values } })).data;
      await api(`/requirement_groups/${group.id}/submit_for_approval`, { method: "POST" });
      return { groupId: String(group.id) };
    },
    // 'approved' | 'declined' | 'pending' | 'expired', with the carrier's reasons when it declined.
    async docsStatus(groupId) {
      const g = (await api(`/requirement_groups/${groupId}`)).data ?? {};
      const status = g.status === "approved" ? "approved" : g.status === "declined" ? "declined" : ["expired", "no-longer-eligible"].includes(g.status) ? "expired" : "pending";
      let feedback = null;
      if (status === "declined") {
        try {
          const c = (await api(`/comments?filter[comment_record_type]=requirement_group&filter[comment_record_id]=${groupId}`)).data ?? [];
          feedback = c.map((x) => x.body).filter(Boolean).join("\n").slice(0, 1000) || null;
        } catch { /* reasons are a bonus */ }
      }
      return { status, feedback };
    },
    async release(providerId, e164) {
      let id = providerId;
      if (!id && e164) id = (await api(`/phone_numbers?filter[phone_number]=${encodeURIComponent(e164)}`)).data?.[0]?.id;
      if (id) await api(`/phone_numbers/${id}`, { method: "DELETE" });
    },
    // Call forwarding: the number must sit on a voice connection whose outbound profile allows the destination.
    async setForwarding(providerId, to) {
      if (connectionId) await api(`/phone_numbers/${providerId}`, { method: "PATCH", body: { connection_id: connectionId } });
      await api(`/phone_numbers/${providerId}/voice`, { method: "PATCH", body: { call_forwarding: to
        ? { call_forwarding_enabled: true, forwards_to: to, forwarding_type: "always" }
        : { call_forwarding_enabled: false } } });
    },
    // Voicemail: the number is answered by our call script (a TeXML application) instead of the plain connection.
    // The application is created once, the first time anyone switches voicemail on.
    async setVoicemail(providerId, on, voiceUrl) {
      if (!on) return void (await api(`/phone_numbers/${providerId}`, { method: "PATCH", body: { connection_id: connectionId || null } }));
      const app = (await api("/texml_applications?page[size]=50")).data?.find((a) => a.friendly_name === "royalman-voicemail");
      const profile = app ? null : (await api("/outbound_voice_profiles?page[size]=1")).data?.[0]?.id;
      const settings = { friendly_name: "royalman-voicemail", voice_url: voiceUrl, voice_method: "post" };
      let appId = app?.id;
      if (!app) appId = (await api("/texml_applications", { method: "POST", body: { ...settings, ...(profile ? { outbound: { outbound_voice_profile_id: profile } } : {}) } })).data.id;
      else if (app.voice_url !== voiceUrl) await api(`/texml_applications/${app.id}`, { method: "PATCH", body: settings });
      await api(`/phone_numbers/${providerId}/voice`, { method: "PATCH", body: { call_forwarding: { call_forwarding_enabled: false } } });
      await api(`/phone_numbers/${providerId}`, { method: "PATCH", body: { connection_id: String(appId) } });
    },
    // Finished calls since `since` (ISO), as { id, to, from, startedAt, seconds } — `to` is our number.
    async callRecords(since) {
      // A forwarded call gives two records (the leg into our number and the leg out to Nigeria) with the same
      // session id and the same `cld` (our number), so they're merged into one call. Unanswered calls bill 0 s.
      const calls = new Map();
      for (let page = 1; page <= 20; page++) {
        const j = await api(`/detail_records?filter[record_type]=sip-trunking&filter[started_at][gte]=${encodeURIComponent(since)}&page[number]=${page}&page[size]=50`);
        for (const r of j.data ?? []) {
          const to = r.cld ?? r.to ?? r.destination_number;
          if (!to) continue;
          const id = String(r.telnyx_session_id || r.sip_call_id || r.id);
          const seconds = Number(r.billed_sec ?? r.call_sec ?? r.duration ?? 0);
          const prev = calls.get(id);
          if (prev) { prev.seconds = Math.max(prev.seconds, seconds); prev.talkSeconds = Math.max(prev.talkSeconds, Number(r.call_sec ?? 0)); continue; }
          calls.set(id, { id, to: to.startsWith("+") ? to : `+${to}`, from: r.cli ?? r.from ?? r.originating_number ?? null,
            startedAt: r.started_at ?? r.start_time ?? null, seconds, talkSeconds: Number(r.call_sec ?? 0), direction: r.direction ?? null });
        }
        if (!j.meta || page >= Number(j.meta.total_pages ?? 1)) break;
      }
      return [...calls.values()];
    },
  };
}

export function mockNumbers() {
  let n = 1000;
  return {
    name: "mock",
    async search(country, areaCode) { return country === "GB" ? `+447700${String(900000 + n++).slice(-6)}` : `+1${areaCode || "302"}555${String(n++).slice(-4)}`; },
    orders: [],
    async order(e164, opts = {}) { this.orders.push({ e164, ...opts }); return { providerId: crypto.randomUUID() }; },
    async lookup() { return crypto.randomUUID(); },
    async release() {},
    groups: {}, submitted: [],
    async submitDocs(d) { const groupId = `grp-${n++}`; this.submitted.push({ ...d, groupId }); this.groups[groupId] = { status: "pending" }; return { groupId }; },
    async docsStatus(id) { return this.groups[id] ?? { status: "pending" }; },
    forwarding: {}, calls: [], credit: 50,
    async balance() { return this.credit; },
    async setForwarding(id, to) { this.forwarding[id] = to; },
    async callRecords() { return this.calls; },
    voicemail: {},
    async setVoicemail(id, on, url) { this.voicemail[id] = on ? url : null; },
    async downloadRecording() { return Buffer.from("ID3 pretend recording"); },
  };
}

export function createNumberProvider(cfg) {
  const t = cfg.telnyx ?? {};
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
export const prettyNumber = (e) => (!e ? "" : /^\+1\d{10}$/.test(e) ? `+1 (${e.slice(2, 5)}) ${e.slice(5, 8)}-${e.slice(8)}`
  : /^\+44\d{10}$/.test(e) ? `+44 ${e.slice(3, 7)} ${e.slice(7)}` : e);

export async function notify(ctx, customerId, kind, subject, body, key) {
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
    // Regulated numbers (UK) are only ordered with the holder's approved papers.
    const docs = prod.needs_docs ? (await db.query("SELECT group_id FROM number_docs WHERE number_id = $1 AND status = 'approved'", [n.id])).rows[0] : null;
    if (prod.needs_docs && !docs?.group_id) return fail("the holder's papers aren't approved yet");
    try {
      e164 = await p.search(prod.country, ['US', 'CA'].includes(prod.country) ? n.area_code : null, prod.number_type || 'local');
      ordered = await p.order(e164, docs ? { requirementGroupId: docs.group_id } : {});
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
    await cleanUpVoicemail(db).catch((e) => log?.warn?.({ err: e.message }, "voicemail cleanup"));
    await ctx.numberDocs?.tick().catch((e) => log?.warn?.({ err: e.message }, "number papers pass"));
    const { rows: queued } = await db.query("SELECT * FROM phone_numbers WHERE status = 'queued' ORDER BY created_at LIMIT 5");
    for (const n of queued) await provisionOne(n).catch((e) => log?.warn?.({ err: e.message }, "number provision pass"));

    // Orders that finish after a few minutes (UK): note the carrier's id once the number shows up in the account,
    // so forwarding, voicemail and release can find it.
    if (ctx.numberProvider?.lookup) {
      const { rows: missing } = await db.query("SELECT id, e164 FROM phone_numbers WHERE status = 'active' AND provider_id IS NULL AND e164 IS NOT NULL LIMIT 5");
      for (const m of missing) {
        const id = await ctx.numberProvider.lookup(m.e164).catch(() => null);
        if (id) await db.query("UPDATE phone_numbers SET provider_id = $2 WHERE id = $1 AND provider_id IS NULL", [m.id, id]);
      }
    }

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

// ---------- call forwarding (migration 035) ----------
export const NG_MOBILE_RE = /^\+234[789][01]\d{8}$/;
export const toNgE164 = (v) => { const d = String(v || "").replace(/\D/g, ""); const n = d.startsWith("234") ? d : d.startsWith("0") ? `234${d.slice(1)}` : d; return `+${n}`; };
export async function callSettings(db) {
  return (await db.query("SELECT value FROM settings WHERE key = 'number_calls'")).rows[0]?.value ?? { on_sale: false, per_minute_kobo: 50000 };
}

// Records a finished forwarded call once (by its id) and takes the minutes from the wallet. When the wallet can't
// pay for another minute, forwarding is switched off.
export async function chargeCall(ctx, n, r, price) {
  const { db } = ctx;
  const minutes = Math.ceil(r.seconds / 60);
  const fresh = await db.query("INSERT INTO number_calls (id, number_id, from_number, started_at, seconds, minutes) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id",
    [r.id, n.id, r.from, r.startedAt, r.seconds, minutes]);
  if (!fresh.rows.length || n.customer_id === null) return;
  const { walletMove } = await import("./vtu.js");
  const cost = minutes * price;
  const charged = await db.tx(async (t) => {
    const { rows: [w] } = await t.query("SELECT balance FROM wallets WHERE customer_id = $1 FOR UPDATE", [n.customer_id]);
    const amount = Math.min(cost, Number(w?.balance ?? 0));
    if (amount > 0) await walletMove(t, n.customer_id, -amount, "charge", `Forwarded call to ${prettyNumber(n.e164)} · ${minutes} min`);
    await t.query("UPDATE number_calls SET charged = $2 WHERE id = $1", [r.id, amount]);
    return amount;
  });
  const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [n.customer_id]);
  if (charged < cost || Number(w?.balance ?? 0) < price) {
    // With voicemail on, the call script decides what happens, so the carrier's own forwarding is left alone.
    if (!n.voicemail) { try { await ctx.numberProvider.setForwarding(n.provider_id, null); } catch { /* retried next pass */ } }
    await db.query("UPDATE phone_numbers SET forwarding = false WHERE id = $1", [n.id]);
    await notify(ctx, n.customer_id, "number_forwarding_off", `Call forwarding paused on ${prettyNumber(n.e164)}`,
      `Your wallet doesn't have enough for more forwarded call minutes, so calls to ${prettyNumber(n.e164)} are no longer forwarded. Top up and switch forwarding back on at ${ctx.cfg.portalUrl}/account/numbers`, `fwd_off:${n.id}:${r.id}`);
  }
}

// Calls answered by the voicemail script are charged as they end; the carrier's records must not charge them again.
const scripted = (n, startedAt) => {
  if (!n.voicemail_on_at || !startedAt) return !!n.voicemail;
  const at = new Date(startedAt).getTime();
  return at >= new Date(n.voicemail_on_at).getTime() - 60_000 && (n.voicemail || at <= new Date(n.voicemail_off_at ?? 0).getTime() + 60_000);
};

// Admin worker: bill finished forwarded calls from the carrier's records; switch forwarding off when the wallet
// can't pay. Runs at most every 10 minutes; remembers where it got to.
export function createCallBilling(ctx) {
  let last = 0;
  return async () => {
    const p = ctx.numberProvider;
    if (!p?.callRecords || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 600_000)) return [];
    last = Date.now();
    const { db } = ctx;
    const { rows: live } = await db.query("SELECT n.*, c.email FROM phone_numbers n JOIN customers c ON c.id = n.customer_id WHERE n.forward_to IS NOT NULL OR n.forwarding");
    if (!live.length) return [];
    const cursor = (await db.query("SELECT value FROM settings WHERE key = 'number_calls_cursor'")).rows[0]?.value?.since ?? new Date(Date.now() - 86400_000).toISOString();
    let records;
    // Records can arrive minutes after a call ends, so look back 2 hours past the cursor; ids stop double charges.
    const since = new Date(new Date(cursor).getTime() - 2 * 3600_000).toISOString();
    try { records = await p.callRecords(since); } catch (e) { ctx.log?.warn?.({ err: e.message }, "call records"); return []; }
    const price = Number((await callSettings(db)).per_minute_kobo);
    const byNumber = new Map(live.map((n) => [n.e164, n]));
    for (const r of records) {
      const n = byNumber.get(r.to);
      if (n && r.seconds && !scripted(n, r.startedAt)) await chargeCall(ctx, n, r, price);
    }
    const newest = records.reduce((m, r) => (r.startedAt && r.startedAt > m ? r.startedAt : m), cursor);
    await db.query("INSERT INTO settings (key, value) VALUES ('number_calls_cursor', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ since: newest })]);
    return [];
  };
}

// Telegram alert when the Telnyx credit runs low (calls and texts stop at $0). Checked every 30 minutes; alerts
// once when it falls below the warning level and again below the critical level, and resets after a top-up.
export function createCarrierBalanceAlert(ctx, { warnUsd = 5, criticalUsd = 2 } = {}) {
  let last = 0;
  return async () => {
    const p = ctx.numberProvider;
    if (!p?.balance || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 1_800_000)) return [];
    last = Date.now();
    let usd;
    try { usd = await p.balance(); } catch (e) { ctx.log?.warn?.({ err: e.message }, "carrier balance"); return []; }
    if (!Number.isFinite(usd)) return [];
    const { db } = ctx;
    const prev = (await db.query("SELECT value FROM settings WHERE key = 'carrier_balance'")).rows[0]?.value ?? {};
    const rank = { ok: 0, warn: 1, critical: 2 };
    const level = usd < criticalUsd ? "critical" : usd < warnUsd ? "warn" : "ok";
    const before = prev.alerted ?? "ok";
    if (rank[level] > rank[before]) {
      await ctx.automation?.notify?.(level === "critical"
        ? `🔴 Telnyx credit is $${usd.toFixed(2)} — customer calls and texts stop at $0. Top up now: portal.telnyx.com → Billing.`
        : `🟡 Telnyx credit is low: $${usd.toFixed(2)}. Auto-recharge should top it up; if not, add credit at portal.telnyx.com → Billing.`);
    }
    const alerted = level === "ok" ? "ok" : rank[level] > rank[before] ? level : before;
    await db.query("INSERT INTO settings (key, value) VALUES ('carrier_balance', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [JSON.stringify({ usd, checkedAt: new Date().toISOString(), alerted })]);
    return [];
  };
}
