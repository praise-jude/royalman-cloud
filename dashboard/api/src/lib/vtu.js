// Airtime, data, TV and electricity (migration 033) through VTpass (https://www.vtpass.com/documentation).
// Money: the customer's naira wallet is charged before the purchase; a failed purchase is refunded at once;
// a pending one is re-checked by the admin worker (requery) until VTpass says delivered or failed.
import crypto from "node:crypto";

export const SERVICES = {
  airtime: [["mtn", "MTN"], ["airtel", "Airtel"], ["glo", "Glo"], ["etisalat", "9mobile"]],
  data: [["mtn-data", "MTN data"], ["airtel-data", "Airtel data"], ["glo-data", "Glo data"], ["etisalat-data", "9mobile data"]],
  tv: [["dstv", "DStv"], ["gotv", "GOtv"], ["startimes", "StarTimes"]],
  electricity: [["ikeja-electric", "Ikeja Electric (IKEDC)"], ["eko-electric", "Eko Electric (EKEDC)"], ["abuja-electric", "Abuja Electric (AEDC)"], ["kano-electric", "Kano Electric (KEDCO)"],
    ["portharcourt-electric", "Port Harcourt Electric (PHED)"], ["jos-electric", "Jos Electric (JED)"], ["kaduna-electric", "Kaduna Electric (KAEDCO)"], ["enugu-electric", "Enugu Electric (EEDC)"],
    ["ibadan-electric", "Ibadan Electric (IBEDC)"], ["benin-electric", "Benin Electric (BEDC)"], ["aba-electric", "Aba Power"], ["yola-electric", "Yola Electric (YEDC)"]],
};
export const kindOf = (serviceId) => Object.keys(SERVICES).find((k) => SERVICES[k].some(([id]) => id === serviceId)) ?? null;
export const serviceName = (serviceId) => Object.values(SERVICES).flat().find(([id]) => id === serviceId)?.[1] ?? serviceId;
export const PHONE_RE = /^0[789][01]\d{8}$/;

// VTpass request ids start with the Lagos date and time (YYYYMMDDHHmm).
export function requestId(now = new Date()) {
  const l = new Date(now.getTime() + 3600_000).toISOString(); // Africa/Lagos = UTC+1, no DST
  return `${l.slice(0, 4)}${l.slice(5, 7)}${l.slice(8, 10)}${l.slice(11, 13)}${l.slice(14, 16)}${crypto.randomBytes(6).toString("hex")}`;
}

function settle(j) {
  const tx = j?.content?.transactions ?? {};
  const st = String(tx.status || "").toLowerCase();
  const token = j?.purchased_code || j?.token || j?.mainToken || j?.Token || null;
  if (j?.code === "000" && st === "delivered") return { status: "delivered", txn: tx.transactionId ?? null, token, raw: j };
  if (j?.code === "000" && (st === "pending" || st === "initiated")) return { status: "pending", txn: tx.transactionId ?? null, token, raw: j };
  if (j?.code === "099" || j?.code === "001") return { status: "pending", txn: tx.transactionId ?? null, token, raw: j }; // processing
  return { status: "failed", txn: tx.transactionId ?? null, token: null, raw: j, reason: j?.response_description };
}

export function vtpass({ apiKey, secretKey, publicKey, live }) {
  const base = live ? "https://vtpass.com/api" : "https://sandbox.vtpass.com/api";
  const call = async (method, path, body) => {
    const res = await fetch(`${base}${path}`, {
      method, signal: AbortSignal.timeout(45000),
      headers: method === "GET" ? { "api-key": apiKey, "public-key": publicKey } : { "api-key": apiKey, "secret-key": secretKey, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    try { return JSON.parse(text); } catch { throw new Error(`VTpass ${path} → ${res.status} ${text.slice(0, 120)}`); }
  };
  const cache = new Map();
  return {
    name: live ? "vtpass" : "vtpass-sandbox",
    async variations(serviceId) {
      const hit = cache.get(serviceId);
      if (hit && Date.now() - hit.at < 3600_000) return hit.list;
      const j = await call("GET", `/service-variations?serviceID=${encodeURIComponent(serviceId)}`);
      const raw = j?.content?.varations ?? j?.content?.variations ?? [];
      const list = raw.map((v) => ({ code: v.variation_code, name: v.name, amount: Math.round(Number(v.variation_amount) * 100) })).filter((v) => v.code && v.amount > 0);
      cache.set(serviceId, { at: Date.now(), list });
      return list;
    },
    async verify(serviceId, billersCode, type) {
      const j = await call("POST", "/merchant-verify", { billersCode, serviceID: serviceId, ...(type ? { type } : {}) });
      const c = j?.content ?? {};
      if (j?.code !== "000" || c.error || c.WrongBillersCode) return { ok: false, error: c.error || "That number could not be verified — check it and try again" };
      return { ok: true, name: c.Customer_Name ?? c.customer_name ?? null, address: c.Address ?? null, current: c.Current_Bouquet ?? null };
    },
    async pay(o) { return settle(await call("POST", "/pay", o)); },
    async requery(request_id) { return settle(await call("POST", "/requery", { request_id })); },
  };
}

// Offline stand-in (demo and tests): numbers ending 0000 fail, 9999 stay pending until requeried.
export function mockVtu() {
  const pending = new Set();
  return {
    name: "mock",
    async variations(serviceId) {
      if (serviceId.endsWith("-data")) return [{ code: "data-1gb", name: "1GB – 30 days", amount: 100_000 }, { code: "data-5gb", name: "5GB – 30 days", amount: 350_000 }];
      return [{ code: "basic", name: "Basic bouquet", amount: 600_000 }, { code: "plus", name: "Plus bouquet", amount: 1_200_000 }];
    },
    async verify(_s, billersCode) { return billersCode.endsWith("0000") ? { ok: false, error: "That number could not be verified" } : { ok: true, name: "TEST CUSTOMER" }; },
    async pay(o) {
      const t = String(o.billersCode || o.phone);
      if (t.endsWith("0000")) return { status: "failed", reason: "test failure", raw: {} };
      if (t.endsWith("9999")) { pending.add(o.request_id); return { status: "pending", txn: `T${o.request_id}`, raw: {} }; }
      return { status: "delivered", txn: `T${o.request_id}`, token: o.serviceID.endsWith("-electric") ? "1234-5678-9012-3456-7890" : null, raw: {} };
    },
    async requery(id) { pending.delete(id); return { status: "delivered", txn: `T${id}`, raw: {} }; },
  };
}

export function createVtuProvider(cfg) {
  const v = cfg.vtpass ?? {};
  return v.apiKey && v.secretKey ? vtpass(v) : cfg.demo ? mockVtu() : null;
}

const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });

// Signed wallet movement inside a transaction; the balance CHECK (>= 0) refuses an overdraft.
export async function walletMove(t, customerId, amount, kind, description) {
  await t.query("INSERT INTO wallets (customer_id) VALUES ($1) ON CONFLICT DO NOTHING", [customerId]);
  const { rows: [w] } = await t.query("SELECT balance FROM wallets WHERE customer_id = $1 FOR UPDATE", [customerId]);
  const after = Number(w.balance) + Number(amount);
  if (after < 0) throw bad("not enough money in your wallet — top up first", 402);
  await t.query("UPDATE wallets SET balance = $2, updated_at = now() WHERE customer_id = $1", [customerId, after]);
  await t.query("INSERT INTO wallet_tx (customer_id, amount, kind, description, balance_after) VALUES ($1,$2,$3,$4,$5)", [customerId, amount, kind, description, after]);
  return after;
}

export async function vtuSettings(db) {
  return (await db.query("SELECT value FROM settings WHERE key = 'vtu'")).rows[0]?.value ?? { on_sale: false, bill_fee_kobo: 10000 };
}

// Works out what is being bought and what it costs, from the customer's request. Prices come from VTpass.
export async function quote(provider, settings, b) {
  const kind = kindOf(b.serviceId);
  if (!kind) throw bad("choose a network or biller");
  const phone = String(b.phone || "").replace(/\D/g, "").replace(/^234/, "0");
  if (!PHONE_RE.test(phone)) throw bad("enter a valid Nigerian phone number, e.g. 08031234567");
  const fee = kind === "tv" || kind === "electricity" ? Number(settings.bill_fee_kobo || 0) : 0;
  if (kind === "airtime") {
    const amount = Math.round(Number(b.amount) * 100);
    if (!(amount >= 5000 && amount <= 5_000_000)) throw bad("airtime is ₦50 to ₦50,000");
    return { kind, phone, target: phone, amount, fee, payload: { serviceID: b.serviceId, amount: amount / 100, phone }, description: `${serviceName(b.serviceId)} airtime ₦${(amount / 100).toLocaleString("en-NG")} → ${phone}` };
  }
  if (kind === "data" || kind === "tv") {
    const v = (await provider.variations(b.serviceId)).find((x) => x.code === b.variationCode);
    if (!v) throw bad("choose a plan");
    const target = kind === "data" ? phone : String(b.billersCode || "").replace(/\D/g, "");
    if (kind === "tv" && !/^\d{8,12}$/.test(target)) throw bad("enter the smartcard / IUC number");
    return { kind, phone, target, amount: v.amount, fee, variationCode: v.code,
      payload: { serviceID: b.serviceId, billersCode: target, variation_code: v.code, amount: v.amount / 100, phone, ...(kind === "tv" ? { subscription_type: "change", quantity: 1 } : {}) },
      description: `${serviceName(b.serviceId)} · ${v.name} → ${target}` };
  }
  const meter = String(b.billersCode || "").replace(/\D/g, "");
  const type = b.meterType === "postpaid" ? "postpaid" : "prepaid";
  if (!/^\d{6,13}$/.test(meter)) throw bad("enter the meter number");
  const amount = Math.round(Number(b.amount) * 100);
  if (!(amount >= 100_000 && amount <= 50_000_000)) throw bad("electricity is ₦1,000 to ₦500,000");
  return { kind, phone, target: meter, amount, fee, variationCode: type, payload: { serviceID: b.serviceId, billersCode: meter, variation_code: type, amount: amount / 100, phone },
    description: `${serviceName(b.serviceId)} ${type} ₦${(amount / 100).toLocaleString("en-NG")} → meter ${meter}` };
}

// Settles one order with the provider's answer: refunds failures, records tokens.
export async function applyResult(db, order, r) {
  if (r.status === "delivered") {
    await db.query("UPDATE vtu_orders SET status = 'delivered', provider_txn = COALESCE($2, provider_txn), token = COALESCE($3, token), response = $4, updated_at = now() WHERE id = $1 AND status = 'pending'",
      [order.id, r.txn ?? null, r.token ?? null, JSON.stringify(r.raw ?? {})]);
  } else if (r.status === "failed") {
    await db.tx(async (t) => {
      const { rows: [o] } = await t.query("UPDATE vtu_orders SET status = 'refunded', response = $2, updated_at = now() WHERE id = $1 AND status = 'pending' RETURNING *", [order.id, JSON.stringify(r.raw ?? {})]);
      if (o) await walletMove(t, o.customer_id, Number(o.amount) + Number(o.fee), "refund", `Refund: ${o.description} (not delivered)`);
    });
  }
  return (await db.query("SELECT * FROM vtu_orders WHERE id = $1", [order.id])).rows[0];
}

// Admin worker: re-check pending purchases (every minute for the first hour, then they are left for a person).
export function createVtuWorker(ctx) {
  return async () => {
    if (!ctx.vtuProvider) return [];
    const { rows } = await ctx.db.query("SELECT * FROM vtu_orders WHERE status = 'pending' AND created_at < now() - interval '30 seconds' AND checks < 60 ORDER BY created_at LIMIT 20");
    for (const o of rows) {
      await ctx.db.query("UPDATE vtu_orders SET checks = checks + 1 WHERE id = $1", [o.id]);
      try { await applyResult(ctx.db, o, await ctx.vtuProvider.requery(o.request_id)); }
      catch (e) { ctx.log?.warn?.({ err: e.message }, "vtu requery"); }
      if (o.checks + 1 === 60) await ctx.automation?.notify?.(`🟡 VTU purchase still pending after an hour: ${o.description} (${o.request_id}). Check it on VTpass.`)?.catch?.(() => {});
    }
    return [];
  };
}
