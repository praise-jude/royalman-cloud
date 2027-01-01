// Billing engine: server-side pricing, idempotent orders/invoices, payment confirmation, and the provisioning
// worker that turns paid order items into real registrar actions. A payment never means "registered": a domain
// becomes active only after the registrar confirms it, and uncertain outcomes are reconciled before any retry.
import crypto from "node:crypto";
import { applyDiscount, findDiscount } from "./discounts.js";
import { boxSettings, isBox } from "./business-box.js";
import { agencyOf, applyMarkup, payCommission } from "./agency.js";
import { payReferral } from "./referrals.js";
import { VPS_OSES, VPS_LOCATIONS, SSH_KEY_RE, vpsName } from "./vps-sale.js";
import { AREA_CODE_RE, prettyNumber } from "./numbers.js";
import { makePins } from "./results.js";
import { RegistrarError, UncertainError, registrarName } from "./registrar.js";
import { sitePrices } from "./sites.js";
import { receiptData, receiptEmail, receiptPdf } from "./receipts.js";
import { enforceCronLimits, enforceMonitoringLimits } from "./dev-plans.js";
import { MAX_TOPUP, MIN_TOPUP, creditTopup } from "./wallet.js";

// Wallet top-ups by card: Korapay's fee (1.5% + 7.5% VAT = 1.6125%, settings.topup_fees) is added for the customer to pay.
export async function topupFee(db, amount) {
  const f = { card_percent: 1.6125, cap_kobo: null, ...((await db.query("SELECT value FROM settings WHERE key = 'topup_fees'")).rows[0]?.value ?? {}) };
  const fee = Math.ceil((amount * Number(f.card_percent || 0)) / 100);
  return wholeNaira(f.cap_kobo ? Math.min(fee, Number(f.cap_kobo)) : fee);
}

// Korapay only takes whole naira, so every amount a customer is asked to pay is rounded up to the next naira.
export const wholeNaira = (kobo) => Math.ceil(kobo / 100) * 100;

// Wholesale costs are stored in kobo. Convert to the registrar balance's currency for float checks.
export function koboToBalanceCurrency(kobo, currency, fx) {
  if (String(currency).toUpperCase() === "NGN") return kobo / 100;
  return fx ? kobo / 100 / fx : null;
}

export const naira = (kobo) => "₦" + (Number(kobo) / 100).toLocaleString("en-NG", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const DOMAIN_RE = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.((?:[a-z]{2,24}\.)?[a-z]{2,24})$/;

export function parseDomain(input) {
  const d = String(input || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  const m = DOMAIN_RE.exec(d);
  return m ? { domain: d, label: m[1], tld: m[2] } : null;
}
export const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });
export const isDomainItem = (i) => i.kind === "domain_register" || i.kind === "domain_renew" || i.kind === "domain_transfer";

// What the customer tells us when ordering a done-for-you service. Plain text only, trimmed and capped.
export function serviceDetails(d = {}) {
  const s = (v, n) => String(v ?? "").trim().slice(0, n);
  const out = { business: s(d.business, 120), whatsapp: s(d.whatsapp, 30), notes: s(d.notes, 2000) };
  if (out.business.length < 2) throw bad("tell us your business name");
  if (!/^\+?[\d\s()-]{7,20}$/.test(out.whatsapp)) throw bad("enter a WhatsApp or phone number we can reach you on");
  // SSL certificates: CAC number and registered address (needed for OV/EV checks), and an optional CSR the
  // customer generated on their own server (otherwise we generate the key for them).
  if (d.cac) out.cac = s(d.cac, 40);
  if (d.address) out.address = s(d.address, 300);
  // Competitor report: up to 3 competitors' websites.
  if (Array.isArray(d.competitors)) {
    out.competitors = [...new Set(d.competitors.map((c) => s(c, 200).toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "")).filter(Boolean))].slice(0, 3);
    if (out.competitors.some((c) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(c))) throw bad("enter each competitor's website like theirbusiness.com");
  }
  if (d.csr) {
    out.csr = String(d.csr).trim().slice(0, 6000);
    if (!/^-----BEGIN (NEW )?CERTIFICATE REQUEST-----[\s\S]+-----END (NEW )?CERTIFICATE REQUEST-----$/.test(out.csr)) throw bad("the CSR should start with -----BEGIN CERTIFICATE REQUEST----- (or leave it empty and we'll create it)");
  }
  return out;
}

// Retail price must keep at least min_markup_pct over wholesale; a promo may cut margin but never below wholesale.
export function validatePriceRow(p) {
  const errs = [];
  for (const k of ["register", "renew", "transfer"]) {
    const w = Number(p[`wholesale_${k}`]), r = Number(p[`retail_${k}`]);
    if (r < Math.ceil(w * (1 + Number(p.min_markup_pct) / 100))) errs.push(`${k}: retail ${naira(r)} is below wholesale ${naira(w)} + ${p.min_markup_pct}% minimum markup`);
  }
  if (p.promo_register !== null && p.promo_register !== undefined && Number(p.promo_register) < Number(p.wholesale_register)) errs.push("promo price is below wholesale cost");
  return errs;
}

export function promoActive(p, now = new Date()) {
  return p.promo_register !== null && p.promo_register !== undefined && (!p.promo_ends_at || new Date(p.promo_ends_at) > now);
}

// First year may be on promo; additional years always at the renewal price (shown to the customer separately).
export function domainPrice(p, kind, years) {
  if (kind === "domain_register") {
    const first = promoActive(p) ? Number(p.promo_register) : Number(p.retail_register);
    return { amount: first + Number(p.retail_renew) * (years - 1), wholesale: Number(p.wholesale_register) + Number(p.wholesale_renew) * (years - 1) };
  }
  if (kind === "domain_renew") return { amount: Number(p.retail_renew) * years, wholesale: Number(p.wholesale_renew) * years };
  return { amount: Number(p.retail_transfer), wholesale: Number(p.wholesale_transfer) };
}

export function createBilling(ctx) {
  const { db } = ctx;

  async function priceRow(tld, q = db) {
    const { rows: [p] } = await q.query(
      "SELECT p.*, e.enabled, e.min_years, e.max_years, e.transfer_supported FROM domain_prices p JOIN domain_extensions e ON e.tld = p.tld WHERE p.tld = $1 AND p.currency = 'NGN'", [tld]);
    return p ?? null;
  }

  async function createOrder(customer, items, idempotencyKey, { discountCode: rawCode } = {}) {
    if (!/^[\w-]{8,80}$/.test(idempotencyKey || "")) throw bad("idempotencyKey required");
    const { rows: [existing] } = await db.query("SELECT * FROM orders WHERE idempotency_key = $1", [idempotencyKey]);
    if (existing) {
      if (existing.customer_id !== customer.id) throw bad("idempotency key already used", 409);
      return getOrder(customer.id, existing.id);
    }
    if (!items.length || items.length > 20) throw bad("1–20 items per order");
    if (items.some(isDomainItem)) {
      if (ctx.cfg.registrar.purchasesOff) throw bad("ordering opens soon — we are not taking domain orders yet", 503);
      const paused = (await db.query("SELECT value FROM settings WHERE key = 'domain_sales_paused'")).rows[0]?.value;
      if (paused?.paused) throw bad("domain registration is briefly unavailable — please try again later", 503);
    }
    const lines = [];
    for (const it of items) {
      if (it.kind === "domain_register" || it.kind === "domain_transfer") {
        const d = parseDomain(it.domain);
        if (!d) throw bad(`invalid domain ${it.domain}`);
        const p = await priceRow(d.tld);
        if (!p || !p.enabled) throw bad(`.${d.tld} is not offered`);
        if (it.kind === "domain_transfer" && !p.transfer_supported) throw bad(`.${d.tld} transfers are not supported`);
        const years = it.kind === "domain_transfer" ? 1 : Number(it.years || 1);
        if (!Number.isInteger(years) || years < p.min_years || years > p.max_years) throw bad(`.${d.tld}: ${p.min_years}–${p.max_years} years`);
        const { rows: [taken] } = await db.query("SELECT 1 FROM customer_domains WHERE name = $1 AND status NOT IN ('failed')", [d.domain]);
        if (taken) throw bad(`${d.domain} is already registered here`);
        if (it.kind === "domain_register") {
          if (!ctx.registrar) throw bad("domain registration is temporarily unavailable", 503);
          const [r] = await ctx.registrar.check(d.label, [d.tld]);
          if (!r.available) throw bad(`${d.domain} is not available`);
        } else if (!/^[\x21-\x7e]{4,64}$/.test(it.authCode || "")) throw bad("transfer authorization (EPP) code required");
        const price = domainPrice(p, it.kind, years);
        const tax = Math.round((price.amount * Number(p.tax_pct)) / 100);
        lines.push({ kind: it.kind, description: `${it.kind === "domain_register" ? "Register" : "Transfer"} ${d.domain}${it.kind === "domain_register" ? ` · ${years} year${years > 1 ? "s" : ""}` : " (+1 year)"}`,
          ref: { domain: d.domain, tld: d.tld, years, ...(it.authCode ? { authCodeProvided: true } : {}) }, secret: it.authCode, amount: price.amount, wholesale: price.wholesale, tax });
      } else if (it.kind === "domain_renew") {
        const { rows: [dom] } = await db.query("SELECT * FROM customer_domains WHERE name = $1 AND customer_id = $2", [String(it.domain).toLowerCase(), customer.id]);
        if (!dom || !["active", "renewal_due", "expired"].includes(dom.status)) throw bad("you can only renew your own active or recently expired domains");
        const p = await priceRow(dom.tld);
        const years = Number(it.years || 1);
        if (!Number.isInteger(years) || years < 1 || years > (p?.max_years ?? 10)) throw bad("invalid years");
        const price = domainPrice(p, "domain_renew", years);
        lines.push({ kind: "domain_renew", description: `Renew ${dom.name} · ${years} year${years > 1 ? "s" : ""}`, ref: { domain: dom.name, domainId: dom.id, years }, amount: price.amount, wholesale: price.wholesale, tax: Math.round((price.amount * Number(p.tax_pct)) / 100) });
      } else if (it.kind === "hosting") {
        // A renewal (renewOf = the customer's hosting) keeps its plan and adds time from the current end date.
        let renew = null;
        if (it.renewOf) {
          const { rows: [svc] } = await db.query("SELECT * FROM hosting_services WHERE id = $1 AND customer_id = $2 AND status NOT IN ('terminated', 'failed')", [it.renewOf, customer.id]).catch(() => ({ rows: [] }));
          if (!svc) throw bad("you can only renew your own hosting");
          renew = svc;
        }
        const { rows: [plan] } = await db.query(renew ? "SELECT * FROM hosting_plans WHERE id = $1" : "SELECT * FROM hosting_plans WHERE id = $1 AND active", [renew ? renew.plan_id : it.planId]);
        if (!plan) throw bad("unknown hosting plan");
        const cycle = it.cycle === "annual" ? "annual" : "monthly";
        const amount = Number(cycle === "annual" ? plan.price_annual : plan.price_monthly);
        const d = it.domain ? parseDomain(it.domain) : null;
        if (it.domain && !d) throw bad("invalid domain for hosting");
        lines.push({ kind: "hosting", description: `${renew ? "Renew " : ""}${plan.name} hosting · ${cycle}${d ? ` · ${d.domain}` : ""}`, ref: { planId: plan.id, cycle, domain: d?.domain ?? null, ...(renew ? { renewOf: renew.id } : {}) }, amount, wholesale: null, tax: 0 });
      } else if (it.kind === "service") {
        const { rows: [pkg] } = await db.query("SELECT * FROM service_packages WHERE id = $1 AND active", [it.packageId]);
        if (!pkg) throw bad("that service isn't available");
        let renewOf = null;
        if (it.renewOf) {
          const { rows: [r] } = await db.query("SELECT * FROM service_requests WHERE id = $1 AND customer_id = $2", [it.renewOf, customer.id]).catch(() => ({ rows: [] }));
          if (!r || r.package_id !== pkg.id || !["yearly", "monthly"].includes(pkg.billing)) throw bad("you can only renew your own yearly or monthly service");
          renewOf = r;
        }
        const d = renewOf ? parseDomain(renewOf.domain_name) : it.domain ? parseDomain(it.domain) : null;
        if (it.domain && !d && !renewOf) throw bad(`invalid domain ${it.domain}`);
        if (pkg.needs_domain && !d) throw bad(`${pkg.name} needs a domain — add one from our shop or enter the one you already own`);
        const details = renewOf ? {} : serviceDetails(it.details);
        // Business-validated certificates: the certificate authority checks the company, so we need its CAC details.
        if (!renewOf && (pkg.id === "ssl-ov" || pkg.id === "ssl-ev") && (!details.cac || !details.address)) throw bad("OV and EV certificates need your CAC registration number and registered address");
        if (!renewOf && pkg.id === "competitor-report" && !details.competitors?.length) throw bad("enter at least one competitor's website");
        lines.push({ kind: "service", description: `${renewOf ? "Renew " : ""}${pkg.name}${pkg.billing === "yearly" ? " · 1 year" : pkg.billing === "monthly" ? " · 1 month" : ""}${d ? ` · ${d.domain}` : ""}`,
          ref: { packageId: pkg.id, domain: d?.domain ?? null, details, ...(renewOf ? { renewOf: renewOf.id } : {}) }, amount: Number(pkg.price), wholesale: null, tax: 0 });
      } else if (it.kind === "site_pro") {
        // Website Pro for one of the customer's own Site Builder sites; a renewal is just another purchase.
        const { rows: [site] } = await db.query("SELECT id, slug, status FROM sites WHERE id = $1 AND customer_id = $2", [it.siteId, customer.id]).catch(() => ({ rows: [] }));
        if (!site) throw bad("website not found");
        if (site.status === "suspended") throw bad("this website is suspended — contact support");
        const cycle = it.cycle === "annual" ? "annual" : "monthly";
        const host = `${site.slug}.${ctx.cfg.appsBaseDomain || "royalmancloud.com"}`;
        lines.push({ kind: "site_pro", description: `Website Pro · ${host} · ${cycle === "annual" ? "1 year" : "1 month"}`, ref: { siteId: site.id, cycle, host }, amount: sitePrices()[cycle], wholesale: null, tax: 0 });
      } else if (it.kind === "dev_plan") {
        // Developer products (Monitoring Pro, …): on sale only once the owner switches them on; someone who already
        // has the plan can always renew it.
        const { rows: [p] } = await db.query("SELECT * FROM dev_products WHERE id = $1", [String(it.productId || "")]);
        const { rows: [had] } = p ? await db.query("SELECT 1 FROM dev_subscriptions WHERE customer_id = $1 AND product_id = $2", [customer.id, p.id]) : { rows: [] };
        if (!p || (!p.on_sale && !had)) throw bad("that plan isn't on sale yet");
        const cycle = it.cycle === "annual" ? "annual" : "monthly";
        lines.push({ kind: "dev_plan", description: `${had ? "Renew " : ""}${p.name} · ${cycle === "annual" ? "1 year" : "1 month"}`, ref: { productId: p.id, cycle },
          amount: Number(cycle === "annual" ? p.price_annual : p.price_monthly), wholesale: null, tax: 0 });
      } else if (it.kind === "vps") {
        // Cloud VPS, monthly. New servers only from plans switched on; the owner of a server can always renew it.
        let renew = null;
        if (it.renewOf) {
          const { rows: [v] } = await db.query("SELECT * FROM vps WHERE id = $1 AND customer_id = $2 AND owner = 'customer' AND deleted_at IS NULL AND status NOT IN ('failed', 'deleted')", [String(it.renewOf), customer.id]).catch(() => ({ rows: [] }));
          if (!v) throw bad("you can only renew your own server");
          renew = v;
        }
        const { rows: [plan] } = await db.query("SELECT * FROM vps_plans WHERE id = $1", [renew ? renew.plan_id : String(it.planId || "")]);
        if (!plan || (!renew && !(plan.active && plan.on_sale))) throw bad("that server plan isn't on sale yet");
        const months = Number(it.months || 1);
        if (![1, 3, 6, 12].includes(months)) throw bad("pay for 1, 3, 6 or 12 months");
        const per = months > 1 ? "s" : "";
        if (renew) {
          lines.push({ kind: "vps", description: `Renew ${plan.name} · ${renew.name} · ${months} month${per}`, ref: { planId: plan.id, renewOf: renew.id, months }, amount: plan.price_ngn * 100 * months, wholesale: null, tax: 0 });
        } else {
          if (!VPS_OSES.includes(it.os)) throw bad("choose Ubuntu 24.04, Debian 12 or Rocky 9");
          // Lagos plans are only in Lagos (set up by hand); the other plans only in the automatic locations.
          const location = plan.location || it.location;
          if (!VPS_LOCATIONS[location] || (!plan.location && VPS_LOCATIONS[location].manual)) throw bad("choose a server location");
          const manual = !!VPS_LOCATIONS[location].manual;
          const sshKey = it.sshKey ? String(it.sshKey).trim() : null;
          if (sshKey && !SSH_KEY_RE.test(sshKey)) throw bad("that doesn't look like an SSH public key (it starts with ssh-ed25519 or ssh-rsa)");
          lines.push({ kind: "vps", description: `${plan.name} · ${it.os} · ${VPS_LOCATIONS[location].label} · ${months} month${per}`,
            ref: { planId: plan.id, os: it.os, location, sshKey, months, ...(manual ? { manual: true } : {}) }, amount: plan.price_ngn * 100 * months, wholesale: null, tax: 0 });
        }
      } else if (it.kind === "number") {
        // Virtual phone number, monthly. New ones only while on sale; the owner of a number can always renew it.
        let renew = null;
        if (it.renewOf) {
          const { rows: [n] } = await db.query("SELECT * FROM phone_numbers WHERE id = $1 AND customer_id = $2 AND status IN ('active', 'suspended', 'queued', 'provisioning')", [String(it.renewOf), customer.id]).catch(() => ({ rows: [] }));
          if (!n) throw bad("you can only renew your own number");
          renew = n;
        }
        const { rows: [prod] } = await db.query("SELECT * FROM number_products WHERE id = $1", [renew ? renew.product_id : String(it.productId || "")]);
        if (!prod || (!renew && !prod.on_sale)) throw bad("phone numbers aren't on sale yet");
        const months = Number(it.months || 1);
        if (![1, 3, 6, 12].includes(months)) throw bad("pay for 1, 3, 6 or 12 months");
        const areaCode = it.areaCode ? String(it.areaCode).trim() : null;
        if (!renew && areaCode && !AREA_CODE_RE.test(areaCode)) throw bad("an area code is 3 digits, e.g. 212");
        const per = months > 1 ? "s" : "";
        lines.push({ kind: "number", description: renew ? `Renew ${prettyNumber(renew.e164) || prod.name} · ${months} month${per}` : `${prod.name}${areaCode ? ` (area ${areaCode})` : ""} · ${months} month${per}`,
          ref: renew ? { productId: prod.id, renewOf: renew.id, months } : { productId: prod.id, areaCode, months }, amount: prod.price_ngn * 100 * months, wholesale: null, tax: 0 });
      } else if (it.kind === "result_pins") {
        // Result-checker PINs for one of the customer's schools, at the owner's per-PIN price.
        const { rows: [school] } = await db.query("SELECT id, name FROM result_schools WHERE id = $1 AND customer_id = $2", [String(it.schoolId || ""), customer.id]).catch(() => ({ rows: [] }));
        if (!school) throw bad("choose one of your schools");
        const price = (await db.query("SELECT value FROM settings WHERE key = 'result_pin_price'")).rows[0]?.value ?? {};
        if (!price.on_sale) throw bad("result PINs aren't on sale yet");
        const qty = Number(it.quantity);
        if (!Number.isInteger(qty) || qty < Number(price.min || 1) || qty > 5000) throw bad(`buy between ${price.min || 1} and 5,000 PINs`);
        lines.push({ kind: "result_pins", description: `${qty} result-checker PINs · ${school.name}`, ref: { schoolId: school.id, quantity: qty }, amount: Number(price.kobo) * qty, wholesale: null, tax: 0 });
      } else if (it.kind === "wallet_topup") {
        // Developer wallet (Domain API): open once the owner puts the API on sale; an existing wallet can always top up.
        const amount = Number(it.amount);
        if (!Number.isInteger(amount) || amount < MIN_TOPUP || amount > MAX_TOPUP) throw bad(`top up between ₦${(MIN_TOPUP / 100).toLocaleString("en-NG")} and ₦${(MAX_TOPUP / 100).toLocaleString("en-NG")}`);
        // Open once the Domain API, airtime & bills, bulk SMS or call forwarding is on sale; an existing wallet can always top up.
        const { rows: [p] } = await db.query("SELECT on_sale FROM dev_products WHERE id = 'domain_api'");
        const vtuOpen = (await db.query("SELECT key FROM settings WHERE key IN ('vtu', 'sms', 'number_calls', 'check_api', 'otp_api', 'wa_api', 'ai_api', 'agency_reports') AND (value->>'on_sale')::boolean")).rows.length > 0;
        const { rows: [w] } = await db.query("SELECT 1 FROM wallets WHERE customer_id = $1", [customer.id]);
        if (!p?.on_sale && !vtuOpen && !w) throw bad("the wallet isn't open yet");
        // The payment partner's fee is the customer's: the wallet gets exactly the amount chosen, the fee is added on top.
        const fee = await topupFee(db, amount);
        const naira = (k) => (k / 100).toLocaleString("en-NG", { minimumFractionDigits: k % 100 ? 2 : 0, maximumFractionDigits: 2 });
        lines.push({ kind: "wallet_topup", description: `Wallet top-up · ₦${naira(amount)}${fee ? ` + ₦${naira(fee)} payment fee` : ""}`, ref: { amount, fee }, amount: amount + fee, wholesale: null, tax: 0 });
      } else throw bad(`unknown item kind ${it.kind}`);
    }
    // Live: refuse before payment if the registrar balance (last checked by the admin service) can't cover this
    // order's wholesale cost — the general pause only knows about the cheapest domain on sale.
    const wholesaleKobo = lines.reduce((s, l) => s + (l.kind === "hosting" ? 0 : Number(l.wholesale || 0)), 0);
    if (wholesaleKobo && (ctx.registrar?.mode ?? ctx.cfg.registrar.mode) === "live") {
      const bal = (await db.query("SELECT value FROM settings WHERE key = 'registrar_balance'")).rows[0]?.value;
      const needed = bal && !bal.error ? koboToBalanceCurrency(wholesaleKobo, bal.currency, ctx.cfg.pricing?.fx) : null;
      if (needed !== null && bal.available < needed) throw bad("domain registration is briefly unavailable — please try again later", 503);
    }
    let discount = 0, discountCode = null;
    // The owner's own account: everything free (no discount code used up), except wallet top-ups, which are real money.
    const ownerFree = customer.owner_free === true;
    if (ownerFree) {
      for (const l of lines) if (l.kind !== "wallet_topup") { discount += l.amount + l.tax; l.amount = 0; l.tax = 0; }
    } else if (rawCode) {
      const d = await findDiscount(db, customer.id, rawCode);
      discount = applyDiscount(lines, d.percent, d.max_off ?? Infinity);
      if (!discount) throw bad(`the code ${d.code} doesn't apply to these items`);
      discountCode = d.code;
    } else if (isBox(lines)) {
      // Business-in-a-box: the whole bundle in one order → the owner's bundle discount, by itself.
      const box = await boxSettings(db);
      if (box.enabled && box.discountPct > 0) discount = applyDiscount(lines, box.discountPct);
    }
    // An agency's client pays the agency's price; the markup is the agency's commission (paid out once paid).
    const agency = await agencyOf(db, customer.id);
    const agencyCommission = agency ? applyMarkup(lines, agency.markup_pct) : 0;
    // Percentages (discounts, tax, an agency's markup) can leave kobo behind, which card checkout refuses.
    for (const l of lines) {
      const amount = wholeNaira(l.amount);
      if (discount) discount = Math.max(0, discount - (amount - l.amount));
      l.amount = amount;
      l.tax = wholeNaira(l.tax);
    }
    const subtotal = lines.reduce((s, l) => s + l.amount, 0);
    const tax = lines.reduce((s, l) => s + l.tax, 0);
    const orderId = await db.tx(async (t) => {
      if (discountCode) {
        const { rows: used } = await t.query("UPDATE discount_codes SET uses = uses + 1 WHERE code = $1 AND active AND (max_uses IS NULL OR uses < max_uses) RETURNING code", [discountCode]);
        if (!used.length) throw bad(`the code ${discountCode} has just been fully used`);
      }
      const { rows: [{ n }] } = await t.query("SELECT nextval('order_number_seq') AS n");
      const { rows: [o] } = await t.query("INSERT INTO orders (number, customer_id, subtotal, tax, total, idempotency_key, discount, discount_code, agency_id, agency_commission) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
        [`RC-${n}`, customer.id, subtotal, tax, subtotal + tax, idempotencyKey, discount, discountCode, agency?.id ?? null, agencyCommission]);
      for (const l of lines) {
        await t.query("INSERT INTO order_items (order_id, kind, description, ref, unit_price, amount, wholesale_cost) VALUES ($1,$2,$3,$4,$5,$5,$6)",
          [o.id, l.kind, l.description, JSON.stringify({ ...l.ref, ...(l.secret ? { authCodeEnc: await ctx.sealer.seal(l.secret) } : {}) }), l.amount, l.wholesale]);
      }
      const { rows: [{ n: inv }] } = await t.query("SELECT nextval('invoice_number_seq') AS n");
      await t.query("INSERT INTO invoices (customer_id, order_id, number, amount_kobo, tax_kobo, reference, due_at) VALUES ($1,$2,$3,$4,$5,$6, now() + interval '3 days')",
        [customer.id, o.id, `INV-${inv}`, subtotal + tax, tax, `rc_${crypto.randomBytes(10).toString("hex")}`]);
      return o.id;
    });
    // Nothing to pay on the owner's account: confirmed here like a payment of ₦0, so it is delivered the usual way.
    if (ownerFree && subtotal + tax === 0) {
      const { rows: [inv] } = await db.query("SELECT reference, currency FROM invoices WHERE order_id = $1", [orderId]);
      await confirmPayment({ reference: inv.reference, amount: 0, currency: inv.currency ?? "NGN", providerTxnId: `owner:${orderId}`, source: "owner", raw: { owner: true } });
    }
    return getOrder(customer.id, orderId);
  }

  async function getOrder(customerId, orderId) {
    const { rows: [o] } = await db.query("SELECT * FROM orders WHERE id = $1 AND ($2::uuid IS NULL OR customer_id = $2)", [orderId, customerId]).catch(() => ({ rows: [] }));
    if (!o) throw bad("order not found", 404);
    const { rows: items } = await db.query("SELECT id, kind, description, ref - 'authCodeEnc' AS ref, amount, status, result FROM order_items WHERE order_id = $1 ORDER BY description", [o.id]);
    const { rows: [invoice] } = await db.query("SELECT id, number, amount_kobo, tax_kobo, status, reference, due_at, paid_at, created_at FROM invoices WHERE order_id = $1", [o.id]);
    return { ...o, items, invoice };
  }

  // Called by the verified webhook AND by the server-side verify after redirect. Idempotent: first one wins.
  async function confirmPayment({ reference, amount, currency, providerTxnId, source, raw }) {
    let services = false;
    const proActivated = [];
    const devActivated = [];
    const out = await db.tx(async (t) => {
      const { rows: [inv] } = await t.query("SELECT * FROM invoices WHERE reference = $1 FOR UPDATE", [reference]);
      if (!inv) return { ignored: "unknown reference" };
      if (inv.status === "paid") return { duplicate: true, invoice: inv };
      if (Number(amount) !== Number(inv.amount_kobo) || (currency && currency !== inv.currency)) {
        await t.query("INSERT INTO payments (invoice_id, event, reference, amount_kobo, raw, status) VALUES ($1,$2,$3,$4,$5,'amount_mismatch') ON CONFLICT DO NOTHING",
          [inv.id, `${source}:mismatch`, reference, amount, JSON.stringify(raw ?? {})]);
        return { error: "amount mismatch", invoice: inv };
      }
      await t.query("UPDATE invoices SET status = 'paid', paid_at = now() WHERE id = $1", [inv.id]);
      await t.query("INSERT INTO payments (invoice_id, event, reference, amount_kobo, raw, status, provider_txn_id, verified_at) VALUES ($1,$2,$3,$4,$5,'verified',$6, now()) ON CONFLICT DO NOTHING",
        [inv.id, `${source}:charge.success`, reference, amount, JSON.stringify(raw ?? {}), providerTxnId ?? null]);
      if (inv.order_id) {
        await t.query("UPDATE orders SET status = 'paid', paid_at = now() WHERE id = $1 AND status IN ('pending_payment', 'cancelled')", [inv.order_id]);
        await payCommission(t, inv.order_id);
        await payReferral(t, inv.order_id);
        const { rows: items } = await t.query("SELECT i.*, o.customer_id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.order_id = $1", [inv.order_id]);
        for (const it of items) {
          if (it.kind === "domain_register" || it.kind === "domain_transfer") {
            await t.query(`INSERT INTO customer_domains (customer_id, name, tld, provider_id, status) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (name) DO NOTHING`,
              [it.customer_id, it.ref.domain, it.ref.tld, ctx.cfg.registrar.provider, it.kind === "domain_register" ? "registration_pending" : "transfer_pending"]);
          }
          if (it.kind === "hosting" && it.ref.renewOf) {
            // Renewal: more paid time; an account paused for non-payment is switched back on by the hosting worker.
            services = true;
            await t.query(`UPDATE hosting_services SET paid_until = GREATEST(COALESCE(paid_until, now()), now()) + interval '${it.ref.cycle === "annual" ? "12 months" : "1 month"}' WHERE id = $1 AND customer_id = $2`, [it.ref.renewOf, it.customer_id]);
            await t.query("UPDATE order_items SET status = 'done' WHERE id = $1", [it.id]);
            continue;
          }
          if (it.kind === "hosting") {
            const { rows: [svc] } = await t.query("INSERT INTO hosting_services (customer_id, plan_id, domain_name, status, billing_cycle) VALUES ($1,$2,$3,'pending_provisioning',$4) RETURNING id",
              [it.customer_id, it.ref.planId, it.ref.domain, it.ref.cycle]);
            await t.query("UPDATE order_items SET ref = ref || $2 WHERE id = $1", [it.id, JSON.stringify({ serviceId: svc.id })]);
          }
          // Cloud VPS: a renewal adds paid time (a server switched off for non-payment is turned back on by the
          // admin service); a new one is queued and created at Hetzner by lib/vps-sale.js
          // (a Lagos one waits for the owner to set it up by hand).
          if (it.kind === "vps") {
            services = true;
            const iv = `${Number(it.ref.months || 1)} months`;
            if (it.ref.renewOf) {
              const { rows: [v] } = await t.query(`UPDATE vps SET paid_until = GREATEST(COALESCE(paid_until, now()), now()) + $3::interval WHERE id = $1 AND customer_id = $2 RETURNING paid_until`, [it.ref.renewOf, it.customer_id, iv]);
              await t.query("UPDATE order_items SET status = $2, result = $3 WHERE id = $1", [it.id, v ? "done" : "failed", JSON.stringify(v ? { paidUntil: v.paid_until } : { error: "server was deleted" })]);
            } else {
              // A Lagos server waits as 'setup' for the owner to buy it from the supplier (lib/vps-sale.js tells them).
              const loc = VPS_LOCATIONS[it.ref.location];
              const manual = !!loc.manual;
              const { rows: [v] } = await t.query(
                `INSERT INTO vps (name, provider, pool, plan_id, customer_id, owner, os, status, location, order_item_id, ssh_key, paid_until)
                 VALUES ($1, $10, $2, $3, $4, 'customer', $5, $11, $6, $7, $8, now() + $9::interval) ON CONFLICT (order_item_id) DO NOTHING RETURNING id`,
                [vpsName(), loc.pool, it.ref.planId, it.customer_id, it.ref.os, it.ref.location, it.id, it.ref.sshKey ?? null, iv, manual ? "manual" : "hetzner", manual ? "setup" : "queued"]);
              if (v) await t.query("UPDATE order_items SET status = 'provisioning', ref = ref || $2 WHERE id = $1", [it.id, JSON.stringify({ vpsId: v.id })]);
            }
            continue;
          }
          // Result PINs: made at once (once per order line, even if the payment is confirmed twice).
          if (it.kind === "result_pins") {
            services = true;
            if (it.status !== "done") {
              const batch = await makePins(t, it.ref.schoolId, Number(it.ref.quantity));
              await t.query("UPDATE order_items SET status = 'done', result = $2 WHERE id = $1", [it.id, JSON.stringify({ batch, count: Number(it.ref.quantity) })]);
            }
            continue;
          }
          // Phone number: a renewal adds paid time (a paused number comes back on in the next worker pass);
          // a new one is queued and ordered from the carrier by lib/numbers.js.
          if (it.kind === "number") {
            services = true;
            const iv = `${Number(it.ref.months || 1)} months`;
            if (it.ref.renewOf) {
              const { rows: [n] } = await t.query("UPDATE phone_numbers SET paid_until = GREATEST(COALESCE(paid_until, now()), now()) + $3::interval WHERE id = $1 AND customer_id = $2 RETURNING paid_until", [it.ref.renewOf, it.customer_id, iv]);
              await t.query("UPDATE order_items SET status = $2, result = $3 WHERE id = $1", [it.id, n ? "done" : "failed", JSON.stringify(n ? { paidUntil: n.paid_until } : { error: "number was released" })]);
            } else {
              const { rows: [n] } = await t.query(
                // Numbers that need the holder's papers (UK) wait for them before the carrier is asked.
                `INSERT INTO phone_numbers (customer_id, product_id, order_item_id, area_code, paid_until, status)
                 VALUES ($1,$2,$3,$4, now() + $5::interval, CASE WHEN (SELECT needs_docs FROM number_products WHERE id = $2) THEN 'needs_docs' ELSE 'queued' END)
                 ON CONFLICT (order_item_id) DO NOTHING RETURNING id`,
                [it.customer_id, it.ref.productId, it.id, it.ref.areaCode ?? null, iv]);
              if (n) await t.query("UPDATE order_items SET status = 'provisioning', ref = ref || $2 WHERE id = $1", [it.id, JSON.stringify({ numberId: n.id })]);
            }
            continue;
          }
          // Wallet top-up: credited at once (once per order line, even if the payment is confirmed twice).
          if (it.kind === "wallet_topup") {
            services = true;
            const after = await creditTopup(t, it.customer_id, Number(it.ref.amount), it.id, `Top-up (order item ${String(it.id).slice(0, 8)})`);
            await t.query("UPDATE order_items SET status = 'done', result = $2 WHERE id = $1", [it.id, JSON.stringify({ balance: after })]);
            continue;
          }
          // Developer plans start (or extend) at once: from now, or from the current end if still running.
          if (it.kind === "dev_plan") {
            services = true;
            const iv = it.ref.cycle === "annual" ? "1 year" : "1 month";
            const { rows: [s] } = await t.query(
              `INSERT INTO dev_subscriptions (customer_id, product_id, paid_until) VALUES ($1, $2, now() + interval '${iv}')
               ON CONFLICT (customer_id, product_id) DO UPDATE SET paid_until = GREATEST(dev_subscriptions.paid_until, now()) + interval '${iv}'
               RETURNING paid_until`, [it.customer_id, it.ref.productId]);
            await t.query("UPDATE order_items SET status = 'done', result = $2 WHERE id = $1", [it.id, JSON.stringify({ paidUntil: s.paid_until })]);
            devActivated.push({ customerId: it.customer_id, productId: it.ref.productId, until: s.paid_until, itemId: it.id });
            continue;
          }
          // Website Pro starts (or extends) at once: from now, or from the current end if it's still running.
          if (it.kind === "site_pro") {
            services = true;
            const { rows: [site] } = await t.query(
              `UPDATE sites SET plan = 'pro', pro_until = GREATEST(COALESCE(pro_until, now()), now()) + interval '${it.ref.cycle === "annual" ? "1 year" : "1 month"}', updated_at = now()
               WHERE id = $1 AND customer_id = $2 RETURNING pro_until`, [it.ref.siteId, it.customer_id]);
            await t.query("UPDATE order_items SET status = $2, result = $3 WHERE id = $1", [it.id, site ? "done" : "failed", JSON.stringify(site ? { proUntil: site.pro_until } : { error: "website was deleted" })]);
            if (site) proActivated.push({ customerId: it.customer_id, host: it.ref.host, until: site.pro_until, itemId: it.id });
            continue;
          }
          // Services are done by the team, not the provisioning worker: a renewal extends the existing request,
          // anything else becomes a new request in Admin → Client services.
          if (it.kind === "service") {
            services = true;
            if (it.ref.renewOf) {
              const { rows: [rp] } = await t.query("SELECT p.billing FROM service_requests r JOIN service_packages p ON p.id = r.package_id WHERE r.id = $1", [it.ref.renewOf]);
              await t.query(`UPDATE service_requests SET renews_at = GREATEST(COALESCE(renews_at, now()), now()) + interval '${rp?.billing === "monthly" ? "1 month" : "1 year"}', updated_at = now() WHERE id = $1 AND customer_id = $2`, [it.ref.renewOf, it.customer_id]);
              await t.query("UPDATE order_items SET status = 'done' WHERE id = $1", [it.id]);
            } else {
              const { rows: [pkg] } = await t.query("SELECT billing, hosting_plan FROM service_packages WHERE id = $1", [it.ref.packageId]);
              const { rows: [req] } = await t.query(`INSERT INTO service_requests (customer_id, package_id, order_item_id, domain_name, details, renews_at) VALUES ($1,$2,$3,$4,$5, ${pkg?.billing === "yearly" ? "now() + interval '1 year'" : pkg?.billing === "monthly" ? "now() + interval '1 month'" : "NULL"}) ON CONFLICT (order_item_id) DO NOTHING RETURNING id`,
                [it.customer_id, it.ref.packageId, it.id, it.ref.domain, JSON.stringify(it.ref.details ?? {})]);
              // A package with hosting also opens a monthly hosting account (first month included); the hosting worker
              // sets it up like any paid hosting, and from then on it renews, reminds and pauses like any other.
              if (req && pkg?.hosting_plan) {
                const { rows: [svc] } = await t.query("INSERT INTO hosting_services (customer_id, plan_id, domain_name, status, billing_cycle) VALUES ($1,$2,$3,'pending_provisioning','monthly') RETURNING id",
                  [it.customer_id, pkg.hosting_plan, it.ref.domain]);
                await t.query("UPDATE order_items SET ref = ref || $2 WHERE id = $1", [it.id, JSON.stringify({ hostingServiceId: svc.id })]);
              }
            }
            continue;
          }
          // Hosting is set up by the hosting worker from hosting_services, not the job queue (which skips it).
          if (it.kind === "hosting") continue;
          await t.query("INSERT INTO provisioning_jobs (order_item_id, kind) VALUES ($1, $2) ON CONFLICT (order_item_id) DO NOTHING", [it.id, it.kind]);
        }
      }
      return { ok: true, invoice: inv };
    });
    if (out.ok && services) await refreshOrderStatus(out.invoice.order_id);
    for (const d of devActivated) {
      if (d.productId === "monitoring_pro") await enforceMonitoringLimits(db, d.customerId).catch(() => {}); // un-pauses monitors
      if (d.productId === "cron_pro") await enforceCronLimits(db, d.customerId).catch(() => {}); // un-pauses jobs
      if (d.productId.startsWith("postgres_") && ctx.customerPg?.configured) await (await import("./customer-pg.js")).enforcePostgres(db, ctx.customerPg).catch(() => {}); // new limits now
      const { rows: [p] } = await db.query("SELECT name FROM dev_products WHERE id = $1", [d.productId]);
      await notify(d.customerId, "dev_plan", `${p?.name ?? "Your plan"} is on`,
        `Thank you! ${p?.name ?? "Your plan"} is active until ${new Date(d.until).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. Open your account to use it: ${ctx.cfg.portalUrl}/account/${d.productId === "cron_pro" ? "cron" : d.productId === "chatbot_pro" ? "shop" : d.productId.startsWith("postgres_") ? "databases" : d.productId.startsWith("doctor_") ? "doctor" : "monitoring"}`, `dev_plan:${d.itemId}`);
    }
    for (const p of proActivated) {
      await notify(p.customerId, "site_pro", `Website Pro is on for ${p.host}`,
        `Thank you! ${p.host} is now on Website Pro until ${new Date(p.until).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}: no badge, extra pages, a bigger gallery and photos on your items. Open the editor to add them, then press Publish.`, `site_pro:${p.itemId}`);
    }
    if (out.ok && out.invoice.vps_id) await ctx.hooks?.onVpsPaid?.(out.invoice);
    if (out.ok && out.invoice.order_id) {
      // Itemised receipt by email with the PDF attached (and under the bell in their account).
      const d = await receiptData(db, out.invoice.id);
      await notify(out.invoice.customer_id, "payment_receipt", `Receipt ${out.invoice.number ?? out.invoice.reference} · payment received`,
        receiptEmail(d, ctx.cfg.portalUrl), `receipt:${out.invoice.id}`, [{ filename: `Receipt-${d.invoice.number}.pdf`, content: receiptPdf(d, ctx.cfg.mail?.contactAddress) }]);
    }
    return out;
  }

  async function notify(customerId, kind, subject, body, dedupeKey, attachments) {
    const { rows } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id", [customerId, kind, subject, body, dedupeKey ?? null]);
    if (rows.length) await ctx.mailer?.deliver(rows[0].id, { attachments }).catch(() => {});
  }

  async function refreshOrderStatus(orderId) {
    const { rows } = await db.query("SELECT status FROM order_items WHERE order_id = $1", [orderId]);
    const s = rows.map((r) => r.status);
    const status = s.every((x) => x === "done") ? "completed" : s.every((x) => x === "failed" || x === "refunded") ? "failed"
      : s.some((x) => x === "failed" || x === "refunded") && s.every((x) => ["done", "failed", "refunded"].includes(x)) ? "partially_failed" : "fulfilling";
    await db.query("UPDATE orders SET status = $2 WHERE id = $1 AND status NOT IN ('cancelled','refunded')", [orderId, status]);
  }

  async function failItem(job, item, order, reason) {
    await db.query("UPDATE provisioning_jobs SET status = 'failed', last_error = $2, updated_at = now() WHERE id = $1", [job.id, reason]);
    await db.query("UPDATE order_items SET status = 'failed', result = $2 WHERE id = $1", [item.id, JSON.stringify({ error: reason })]);
    if (item.ref.domain) await db.query("UPDATE customer_domains SET status = 'failed', updated_at = now() WHERE name = $1 AND customer_id = $2 AND status IN ('registration_pending','transfer_pending')", [item.ref.domain, order.customer_id]);
    const { rows: [inv] } = await db.query("SELECT id FROM invoices WHERE order_id = $1", [order.id]);
    const { rows: [rf] } = await db.query("INSERT INTO refunds (order_item_id, invoice_id, amount, reason, requested_by) VALUES ($1,$2,$3,$4,'automation') RETURNING id", [item.id, inv.id, item.amount, reason]);
    await ctx.automation?.request({ kind: "billing.refund", title: `Refund ${naira(item.amount)} · ${item.description}`, summary: `${order.number}: ${reason}. Refunds go back to the customer's original payment method via Korapay.`, payload: { refundId: rf.id }, dedupeKey: `billing.refund:${item.id}`, source: "automation" });
    await notify(order.customer_id, "provisioning_failed", `Problem with ${item.description}`, `We couldn't complete "${item.description}": ${reason}. Our team has been notified and a refund has been requested.`, `failed:${item.id}`);
    await refreshOrderStatus(order.id);
  }

  async function domainContact(order) {
    const { rows: [c] } = await db.query("SELECT * FROM domain_contacts WHERE customer_id = $1 ORDER BY is_default DESC, created_at LIMIT 1", [order.customer_id]);
    if (!c) throw new RegistrarError("no registrant contact on file");
    const { rows: [cust] } = await db.query("SELECT * FROM customers WHERE id = $1", [order.customer_id]);
    const providerCustomerId = await ctx.registrar.ensureCustomer({ ...cust, address: cust.address ?? c.address, phone: cust.phone ?? c.phone });
    // A contact id belongs to the registrar that issued it; after switching registrars a new one is created.
    let providerContactId = c.provider_id === ctx.cfg.registrar.provider ? c.provider_contact_id : null;
    if (!providerContactId) {
      providerContactId = await ctx.registrar.ensureContact(c, providerCustomerId);
      await db.query("UPDATE domain_contacts SET provider_contact_id = $2, provider_id = $3 WHERE id = $1", [c.id, providerContactId, ctx.cfg.registrar.provider]);
    }
    return { providerCustomerId, providerContactId, contactId: c.id };
  }

  async function activateDomain(item, order, st, contactId) {
    await db.query(
      `UPDATE customer_domains SET status = 'active', provider_order_id = $3, registered_at = COALESCE(registered_at, now()), expires_at = $4, nameservers = $5, locked = COALESCE($6, locked), contact_id = COALESCE($7, contact_id), updated_at = now()
       WHERE name = $1 AND customer_id = $2`, [item.ref.domain, order.customer_id, st.orderId, st.expiresAt, st.nameservers ?? [], st.locked, contactId ?? null]);
    const { rows: [dom] } = await db.query("SELECT id FROM customer_domains WHERE name = $1", [item.ref.domain]);
    await db.query(`INSERT INTO subscriptions (customer_id, kind, ref_id, period_start, period_end, status) VALUES ($1,'domain',$2, now(), $3, 'active')
                    ON CONFLICT (kind, ref_id) DO UPDATE SET period_end = EXCLUDED.period_end, status = 'active'`, [order.customer_id, dom.id, st.expiresAt]);
  }

  // The registrar charges our prepaid balance at registration time. If it can't cover this item, wait for a
  // top-up instead of failing the customer's order (they've paid; the admin is alerted).
  async function ensureFloat(item) {
    // Test mode spends no money at the registrar, so the float only matters live.
    if (!ctx.registrar?.balance || !item.wholesale_cost || ctx.registrar.mode !== "live") return;
    const b = await ctx.registrar.balance().catch(() => null);
    const needed = b ? koboToBalanceCurrency(Number(item.wholesale_cost), b.currency, ctx.cfg.pricing?.fx) : null;
    if (needed === null) return;
    if (b.available < needed) {
      const e = new Error(`waiting for a reseller balance top-up: need ${needed.toFixed(2)} ${b.currency}, available ${b.available.toFixed(2)}`);
      e.wait = true;
      throw e;
    }
  }

  // New domains get the registrar transfer lock on by default (customers can unlock to transfer away).
  async function protect(st, domain) {
    if (st.locked === false && st.orderId) {
      await ctx.registrar.lock(st.orderId, true, domain).then(() => db.query("UPDATE customer_domains SET locked = true WHERE name = $1", [domain]), () => {});
    }
  }

  // One provisioning pass. Hosting items wait for the hosting provisioner (phase H7) and are skipped here.
  async function runJobs(limit = 10) {
    if (!ctx.registrar) return { skipped: "registrar not configured" };
    const { rows: jobs } = await db.query(
      `UPDATE provisioning_jobs SET status = 'running', attempts = attempts + 1, updated_at = now()
       WHERE id IN (SELECT id FROM provisioning_jobs WHERE status IN ('queued','uncertain') AND next_run_at <= now() AND kind <> 'hosting' ORDER BY next_run_at LIMIT $1 FOR UPDATE SKIP LOCKED)
       RETURNING *`, [limit]);
    const results = [];
    for (const job of jobs) {
      const { rows: [item] } = await db.query("SELECT * FROM order_items WHERE id = $1", [job.order_item_id]);
      const { rows: [order] } = await db.query("SELECT * FROM orders WHERE id = $1", [item.order_id]);
      await db.query("UPDATE order_items SET status = 'provisioning' WHERE id = $1 AND status IN ('pending','uncertain')", [item.id]);
      try {
        const r = await runOne(job, item, order);
        await db.query("UPDATE provisioning_jobs SET status = 'done', last_error = NULL, updated_at = now() WHERE id = $1", [job.id]);
        await db.query("UPDATE order_items SET status = 'done', result = $2 WHERE id = $1", [item.id, JSON.stringify(r)]);
        await notify(order.customer_id, "provisioned", `${item.description} — done`, `${item.description} is complete.${r.expiresAt ? ` It now expires on ${new Date(r.expiresAt).toDateString()}.` : ""}`, `done:${item.id}`);
        await refreshOrderStatus(order.id);
        results.push({ job: job.id, status: "done" });
      } catch (e) {
        if (e.wait) {
          await db.query("UPDATE provisioning_jobs SET status = 'queued', attempts = GREATEST(attempts - 1, 0), last_error = $2, next_run_at = now() + interval '15 minutes', updated_at = now() WHERE id = $1", [job.id, e.message]);
          await db.query("UPDATE order_items SET status = 'pending' WHERE id = $1", [item.id]);
          await ctx.automation?.notify?.(`🟠 Paid order waiting: ${item.description} (${order.number}). ${e.message}. Top up your ${registrarName(ctx.cfg.registrar.provider)} balance.`);
          results.push({ job: job.id, status: "waiting", error: e.message });
        } else if (e instanceof UncertainError || e.uncertain) {
          const wait = Math.min(60, 2 * job.attempts);
          await db.query("UPDATE provisioning_jobs SET status = 'uncertain', last_error = $2, next_run_at = now() + make_interval(mins => $3), updated_at = now() WHERE id = $1", [job.id, e.message, wait]);
          await db.query("UPDATE order_items SET status = 'uncertain' WHERE id = $1", [item.id]);
          if (job.attempts === 6) await ctx.automation?.notify?.(`🟠 Registrar outcome still unknown after 6 checks: ${item.description} (${order.number}). It keeps reconciling every hour — check the registrar panel.`);
          results.push({ job: job.id, status: "uncertain" });
        } else if (e instanceof RegistrarError) {
          await failItem(job, item, order, e.message);
          results.push({ job: job.id, status: "failed", error: e.message });
        } else {
          // Our own bug or DB problem: don't guess — retry later, keep the error visible to admins.
          await db.query("UPDATE provisioning_jobs SET status = 'queued', last_error = $2, next_run_at = now() + interval '10 minutes', updated_at = now() WHERE id = $1", [job.id, e.message]);
          results.push({ job: job.id, status: "retry", error: e.message });
        }
      }
    }
    return { processed: results.length, results };
  }

  async function runOne(job, item, order) {
    const reg = ctx.registrar;
    const { domain, tld, years } = item.ref;
    const label = domain?.slice(0, -(tld?.length ?? 0) - 1);
    const { rows: [owned] } = domain ? await db.query("SELECT * FROM customer_domains WHERE name = $1", [domain]) : { rows: [] };
    if (domain && owned && owned.customer_id !== order.customer_id) throw new RegistrarError(`${domain} belongs to another account`);

    if (item.kind === "domain_register") {
      // Any earlier attempt for this item? Then the registrar is the source of truth: reconcile before retrying.
      const { rows: [prior] } = await db.query("SELECT 1 FROM provider_transactions WHERE idempotency_key = $1 AND op LIKE '%register%' LIMIT 1", [item.id]);
      if (prior || job.attempts > 1) {
        const st = await reg.status(domain);
        if (st.exists && st.active) { await activateDomain(item, order, st); await protect(st, domain); return { orderId: st.orderId, expiresAt: st.expiresAt, reconciled: true }; }
        if (st.exists) throw new UncertainError("registered, waiting for the registry to confirm");
      }
      const [avail] = await reg.check(label, [tld]);
      if (!avail.available) throw new RegistrarError(`${domain} is no longer available (${avail.status})`);
      await ensureFloat(item);
      const who = await domainContact(order);
      await db.query("INSERT INTO provider_transactions (provider_id, op, idempotency_key, subject, ok) VALUES ($1,'register:attempt',$2,$3,true)", [ctx.cfg.registrar.provider, item.id, domain]);
      const r = await reg.register({ domain, years, nameservers: [], ...who, idemKey: item.id });
      // Accepted is not the same as active: only the registrar's status says "active". Expiry may arrive later.
      const st = await reg.status(domain).catch(() => null);
      if (!st?.exists || !st.active) throw new UncertainError(`registration accepted (order ${r.orderId}), waiting for the registry to confirm`);
      await activateDomain(item, order, st, who.contactId);
      await protect(st, domain);
      return { orderId: r.orderId, expiresAt: st.expiresAt ?? null };
    }

    if (item.kind === "domain_renew") {
      const st = await reg.status(domain);
      if (!st.exists) throw new RegistrarError(`${domain} not found at the registrar`);
      const from = item.result?.fromExpiry ?? st.expiresAt;
      if (!item.result?.fromExpiry) await db.query("UPDATE order_items SET result = $2 WHERE id = $1", [item.id, JSON.stringify({ fromExpiry: from })]);
      else if (new Date(st.expiresAt) > new Date(from)) { await activateDomain(item, order, st); return { expiresAt: st.expiresAt, reconciled: true }; }
      await reg.renew({ orderId: st.orderId, years, expiresAt: from, idemKey: item.id, domain });
      const after = await reg.status(domain);
      if (!(new Date(after.expiresAt) > new Date(from))) throw new UncertainError("renewal sent but expiry date has not moved yet");
      await activateDomain(item, order, after);
      return { expiresAt: after.expiresAt };
    }

    if (item.kind === "domain_transfer") {
      const st = await reg.status(domain);
      if (st.exists) { await db.query("UPDATE customer_domains SET provider_order_id = $2, updated_at = now() WHERE name = $1", [domain, st.orderId]); return { orderId: st.orderId, note: "transfer in progress at the registrar" }; }
      const who = await domainContact(order);
      const authCode = await ctx.sealer.open(item.ref.authCodeEnc);
      const r = await reg.transferIn({ domain, authCode, ...who, idemKey: item.id });
      await db.query("UPDATE customer_domains SET provider_order_id = $2, contact_id = $3, updated_at = now() WHERE name = $1", [domain, r.orderId, who.contactId]);
      return { orderId: r.orderId, note: "transfer started — usually completes in 5–7 days" };
    }
    throw new Error(`no provisioner for ${item.kind}`);
  }

  return { createOrder, getOrder, confirmPayment, runJobs, refreshOrderStatus, notify, priceRow };
}
