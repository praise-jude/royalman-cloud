// Bulk SMS (migration 034) through Termii (https://developers.termii.com). The wallet is charged for every page ×
// recipient before sending; anything Termii refuses is refunded straight away.
import { walletMove } from "./vtu.js";

export const SENDER_RE = /^[A-Za-z0-9][A-Za-z0-9 ]{1,9}[A-Za-z0-9]$/;   // 3–11 characters, as the networks require
const BLOCKED = ["bank", "gtb", "firstbank", "zenith", "access", "uba", "opay", "palmpay", "moniepoint", "kuda", "cbn", "efcc", "police", "army", "nnpc", "jamb", "waec", "mtn", "airtel", "glo", "9mobile", "royalman", "termii", "whatsapp", "facebook", "google", "apple", "dhl", "fedex", "inec"];
export const senderProblem = (s) => (!SENDER_RE.test(s) ? "3 to 11 letters or numbers" : BLOCKED.some((b) => s.toLowerCase().replace(/\s/g, "").includes(b)) ? "that name belongs to another organisation" : null);

// GSM-7 messages: 160 characters (153 per page when longer); anything else (emoji, some accents): 70 (67).
const GSM = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;
export function pages(message) {
  const m = String(message);
  const gsm = GSM.test(m);
  const len = gsm ? m.length + (m.match(/[\^{}\\[~\]|€]/g)?.length ?? 0) : [...m].length;
  return gsm ? (len <= 160 ? 1 : Math.ceil(len / 153)) : (len <= 70 ? 1 : Math.ceil(len / 67));
}

// Any mix of commas, spaces and new lines; 080…, +234…, 234… → 234XXXXXXXXXX. Duplicates removed.
export function readNumbers(text) {
  const out = new Set();
  let bad = 0;
  const norm = (raw) => {
    const d = raw.replace(/[^\d]/g, "");
    const n = d.startsWith("234") ? d : d.startsWith("0") ? `234${d.slice(1)}` : d.length === 10 ? `234${d}` : d;
    return /^234[789][01]\d{8}$/.test(n) ? n : null;
  };
  // Lines/commas separate numbers; spaces inside a number ("0803 123 4567") are allowed.
  for (const piece of String(text).split(/[\n\r,;]+/).map((x) => x.trim()).filter(Boolean)) {
    const whole = norm(piece);
    if (whole) { out.add(whole); continue; }
    for (const part of piece.split(/\s+/).filter(Boolean)) { const n = norm(part); if (n) out.add(n); else bad++; }
  }
  return { numbers: [...out], invalid: bad };
}

export function termii({ apiKey, baseUrl }) {
  const post = async (path, body) => {
    const res = await fetch(`${baseUrl}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ api_key: apiKey, ...body }), signal: AbortSignal.timeout(30000) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.message || `Termii ${path} → ${res.status}`);
    return j;
  };
  return {
    name: "termii",
    async balance() {
      const res = await fetch(`${baseUrl}/api/get-balance?api_key=${encodeURIComponent(apiKey)}`, { signal: AbortSignal.timeout(20000) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || j.balance === undefined) throw new Error(j.message || `Termii balance → ${res.status}`);
      return { amount: Number(j.balance), currency: j.currency || "NGN" };
    },
    async send({ to, from, sms, channel }) { const j = await post("/api/sms/send/bulk", { to, from, sms, type: "plain", channel }); return { id: j.message_id ?? null }; },
    // Termii v4 keeps a request without a country as a draft that is never reviewed, so name Nigeria.
    async requestSender({ senderId, usecase, company }) { await post("/api/sender-id/request", { sender_id: senderId, usecase, company, countries: ["NG"] }); },
    async senderStatuses() {
      // v3 answered { data: [...] }; v4 answers a page { content: [...], last, totalPages } — read every page.
      const out = {};
      for (let page = 0; page < 50; page++) {
        const res = await fetch(`${baseUrl}/api/sender-id?api_key=${encodeURIComponent(apiKey)}&page=${page}`, { signal: AbortSignal.timeout(30000) });
        const j = await res.json().catch(() => ({}));
        for (const s of j.content ?? j.data ?? []) {
          const name = s.sender_id ?? s.senderId ?? s.sender_name ?? s.name;
          if (name) out[String(name).toLowerCase()] = String(s.status ?? "").toLowerCase();
        }
        if (!j.content || j.last !== false) break;
      }
      return out;
    },
  };
}

// Offline stand-in: any batch containing a number ending 0000 is refused; senders are approved at once.
export function mockSms() {
  const senders = {};
  return {
    name: "mock", sent: [], credit: 5000,
    async balance() { return { amount: this.credit, currency: "NGN" }; },
    async send(o) { if (o.to.some((n) => n.endsWith("0000"))) throw new Error("test refusal"); this.sent.push(o); return { id: `M${this.sent.length}` }; },
    async requestSender({ senderId }) { senders[senderId.toLowerCase()] = "active"; },
    async senderStatuses() { return senders; },
  };
}

export function createSmsProvider(cfg) {
  const t = cfg.termii ?? {};
  return t.apiKey ? termii(t) : cfg.demo ? mockSms() : null;
}

export async function smsSettings(db) {
  return (await db.query("SELECT value FROM settings WHERE key = 'sms'")).rows[0]?.value ?? { on_sale: false, price_kobo_per_page: 500, channel: "dnd" };
}

const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });

// Networks drop bulk SMS sent between 8pm and 8am Lagos time. Returns when the quiet hours end (8am), or null now.
export function quietUntil(now = new Date()) {
  const lagos = new Date(now.getTime() + 3_600_000); // Lagos is UTC+1 all year
  const h = lagos.getUTCHours();
  if (h >= 8 && h < 20) return null;
  const at = new Date(Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate(), 7)); // 08:00 Lagos
  if (h >= 20) at.setUTCDate(at.getUTCDate() + 1);
  return at;
}

const chargeText = (sender, n, p) => `Bulk SMS from ${sender} to ${n} number${n === 1 ? "" : "s"} (${p} page${p === 1 ? "" : "s"})`;

// Charge, send in batches of 100, refund what was refused. Returns the campaign row. A send to more than one number
// during quiet hours is kept as 'scheduled' (not charged yet) and sent at 8am by createScheduledSmsWorker.
export async function sendCampaign(ctx, customerId, { sender, message, numbers, idemKey }) {
  const { db } = ctx;
  const s = await smsSettings(db);
  const { rows: [prior] } = await db.query("SELECT * FROM sms_campaigns WHERE customer_id = $1 AND idem_key = $2", [customerId, idemKey]);
  if (prior) return prior;
  const p = pages(message);
  if (p > 6) throw bad("that message is too long — keep it under 6 pages (about 900 characters)");
  const cost = p * numbers.length * Number(s.price_kobo_per_page);
  const at = numbers.length > 1 ? quietUntil(ctx.now?.() ?? new Date()) : null;
  if (at) {
    const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [customerId]);
    if (Number(w?.balance ?? 0) < cost) throw bad("not enough money in your wallet — top up first", 402);
    const { rows: [c] } = await db.query(`INSERT INTO sms_campaigns (customer_id, idem_key, sender, message, recipients, pages, cost, status, send_at, numbers)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'scheduled',$8,$9) RETURNING *`, [customerId, idemKey, sender, message, numbers.length, p, cost, at, numbers]);
    return c;
  }
  const campaign = await db.tx(async (t) => {
    const { rows: [c] } = await t.query("INSERT INTO sms_campaigns (customer_id, idem_key, sender, message, recipients, pages, cost) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
      [customerId, idemKey, sender, message, numbers.length, p, cost]);
    await walletMove(t, customerId, -cost, "charge", chargeText(sender, numbers.length, p));
    return c;
  });
  return deliver(ctx, campaign, numbers, s);
}

// Send an already-paid campaign in batches of 100 and refund the numbers refused.
async function deliver(ctx, campaign, numbers, s) {
  const { db } = ctx;
  let sent = 0, failed = 0;
  for (let i = 0; i < numbers.length; i += 100) {
    const to = numbers.slice(i, i + 100);
    try { await ctx.smsProvider.send({ to, from: campaign.sender, sms: campaign.message, channel: s.channel || "dnd" }); sent += to.length; }
    catch (e) { failed += to.length; ctx.log?.warn?.({ err: e.message }, "sms batch refused"); }
  }
  const refund = Math.round(failed * (Number(campaign.cost) / campaign.recipients));
  return db.tx(async (t) => {
    if (refund) await walletMove(t, campaign.customer_id, refund, "refund", `Refund: ${failed} SMS not sent`);
    const { rows: [c] } = await t.query("UPDATE sms_campaigns SET sent = $2, failed = $3, refunded = $4, status = $5, numbers = NULL WHERE id = $1 RETURNING *",
      [campaign.id, sent, failed, refund, !failed ? "sent" : sent ? "partial" : "failed"]);
    return c;
  });
}

// Cancel a scheduled send (nothing was charged). Returns the row, or null if it isn't waiting any more.
export async function cancelScheduled(db, customerId, id) {
  const { rows: [c] } = await db.query("UPDATE sms_campaigns SET status = 'cancelled', numbers = NULL WHERE id = $1 AND customer_id = $2 AND status = 'scheduled' RETURNING *", [id, customerId])
    .catch(() => ({ rows: [] }));
  return c ?? null;
}

// Admin worker: at 8am, charge and send what waited through the night. Not enough in the wallet then → not sent.
export function createScheduledSmsWorker(ctx) {
  return async () => {
    if (!ctx.smsProvider || quietUntil(ctx.now?.() ?? new Date())) return [];
    const { rows } = await ctx.db.query("SELECT id FROM sms_campaigns WHERE status = 'scheduled' AND send_at <= now() ORDER BY send_at LIMIT 20");
    if (!rows.length) return [];
    const s = await smsSettings(ctx.db);
    for (const { id } of rows) {
      let c;
      try {
        c = await ctx.db.tx(async (t) => {
          const { rows: [x] } = await t.query("SELECT * FROM sms_campaigns WHERE id = $1 AND status = 'scheduled' FOR UPDATE", [id]);
          if (!x) return null;
          await walletMove(t, x.customer_id, -Number(x.cost), "charge", chargeText(x.sender, x.recipients, x.pages));
          return (await t.query("UPDATE sms_campaigns SET status = 'sending' WHERE id = $1 RETURNING *", [id])).rows[0];
        });
      } catch (e) {
        await ctx.db.query("UPDATE sms_campaigns SET status = 'failed', failed = recipients, numbers = NULL, note = $2 WHERE id = $1 AND status = 'scheduled'",
          [id, e.statusCode === 402 ? "Not sent: not enough in your wallet at 8am — nothing was charged" : "Not sent — nothing was charged"]);
        continue;
      }
      if (c) await deliver(ctx, c, c.numbers ?? [], s);
    }
    return [];
  };
}

// Telegram alert when the Termii (SMS) credit runs low — sends stop at ₦0. Checked every 30 minutes; alerts once per
// level (below ₦2,000, below ₦500) and resets after a top-up. The last reading is kept for the admin overview.
export function createSmsBalanceAlert(ctx, { warn = 2000, critical = 500 } = {}) {
  let last = 0;
  return async () => {
    const p = ctx.smsProvider;
    if (!p?.balance || Date.now() - last < (ctx.cfg.env === "test" ? 0 : 1_800_000)) return [];
    last = Date.now();
    let b;
    try { b = await p.balance(); } catch (e) { ctx.log?.warn?.({ err: e.message }, "sms balance"); return []; }
    if (!Number.isFinite(b.amount)) return [];
    const { db } = ctx;
    const prev = (await db.query("SELECT value FROM settings WHERE key = 'sms_balance'")).rows[0]?.value ?? {};
    const rank = { ok: 0, warn: 1, critical: 2 };
    const level = b.amount < critical ? "critical" : b.amount < warn ? "warn" : "ok";
    const before = prev.alerted ?? "ok";
    // Always sent, whether SMS sales are open or not: the owner wants every supplier balance watched on Telegram.
    if (rank[level] > rank[before]) {
      await ctx.automation?.notify?.(`${level === "critical" ? "🔴" : "🟡"} Termii (SMS) credit is ₦${b.amount.toLocaleString("en-NG")} — SMS stop at ₦0. Top up at app.termii.ai → Wallet.`);
    }
    const alerted = level === "ok" ? "ok" : rank[level] > rank[before] ? level : before;
    await db.query("INSERT INTO settings (key, value) VALUES ('sms_balance', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [JSON.stringify({ amount: b.amount, currency: b.currency, checkedAt: new Date().toISOString(), alerted })]);
    return [];
  };
}

// Admin worker: ask Termii about sender names still waiting (at most every 10 minutes each).
export function createSenderWorker(ctx) {
  return async () => {
    if (!ctx.smsProvider) return [];
    const { rows } = await ctx.db.query("SELECT * FROM sms_senders WHERE status = 'pending' AND (checked_at IS NULL OR checked_at < now() - interval '10 minutes') LIMIT 50");
    if (!rows.length) return [];
    let statuses;
    try { statuses = await ctx.smsProvider.senderStatuses(); } catch { return []; }
    for (const s of rows) {
      const st = statuses[s.sender_id.toLowerCase()];
      const next = st === "active" || st === "approved" ? "approved" : st === "rejected" || st === "blocked" ? "rejected" : "pending";
      await ctx.db.query("UPDATE sms_senders SET status = $2, checked_at = now() WHERE id = $1", [s.id, next]);
    }
    return [];
  };
}
