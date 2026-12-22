// More domain extensions from the registrar (Admin → Pricing → "Add more extensions").
// The registrar's own price list says what can be sold; adding one prices it with the saved pricing policy
// (cost × exchange rate × (1 + margin)), checks it with the registrar, and puts it on sale only if that check worked.
import { retailFrom } from "./pricing-policy.js";
import { validatePriceRow } from "./billing.js";

// Good picks for Nigerian businesses, churches and schools; open to anyone (no residency rules).
export const RECOMMENDED = ["co", "io", "app", "online", "store", "shop", "tech", "site", "xyz", "info", "biz", "me", "live", "blog", "agency",
  "digital", "business", "company", "services", "solutions", "church", "school", "academy", "media", "cloud", "website", "space", "art",
  "design", "studio", "pro", "tv", "uk", "co.uk"];
// Only people or businesses in that country may register these.
export const RESTRICTED = { us: "US residents or US businesses only", ca: "Canadian residents or businesses only", eu: "EU residents only", nyc: "New York addresses only", quebec: "Quebec connection required" };
// Notes shown to the owner and the buyer.
const NOTES = { app: "Websites on it must use HTTPS (our hosting includes a free certificate)", dev: "Websites on it must use HTTPS (our hosting includes a free certificate)", uk: "Transfers in are done by the old registrar (IPS tag), not by code", "co.uk": "Transfers in are done by the old registrar (IPS tag), not by code" };
// Never offered: adult names and non-Latin scripts.
const HIDDEN = new Set(["xxx", "porn", "adult", "sex", "sexy", "sucks", "webcam", "dating", "singles", "casino", "poker", "bet", "bingo"]);
export const hiddenTld = (tld) => HIDDEN.has(tld) || tld.startsWith("xn--") || tld.includes(".xn--");

export const priceRow = (c, policy) => {
  const reg = retailFrom(c.register, policy), ren = retailFrom(c.renew ?? c.register, policy), tr = retailFrom(c.transfer ?? c.register, policy);
  return { wholesale_register: reg.wholesale, wholesale_renew: ren.wholesale, wholesale_transfer: tr.wholesale, retail_register: reg.retail, retail_renew: ren.retail, retail_transfer: tr.retail, min_markup_pct: Math.min(10, policy.markupPct), promo_register: null };
};

// Everything the registrar sells that we don't sell yet, priced with the policy. Recommended ones first.
export function catalog(costs, existing, policy) {
  const have = new Set(existing);
  const rec = new Map(RECOMMENDED.map((t, i) => [t, i]));
  return Object.entries(costs)
    .filter(([tld, c]) => !have.has(tld) && !hiddenTld(tld) && Number(c?.register) > 0)
    .map(([tld, c]) => {
      const p = policy ? priceRow(c, policy) : null;
      const renewJump = c.renew && c.register ? Math.round((c.renew / c.register) * 10) / 10 : 1;
      return {
        tld, costUsd: { register: c.register, renew: c.renew ?? c.register, transfer: c.transfer ?? null },
        price: p && { register: p.retail_register, renew: p.retail_renew, transfer: p.retail_transfer },
        renewJump, recommended: rec.has(tld), restricted: RESTRICTED[tld] ?? null, note: NOTES[tld] ?? null, transfer: c.transfer != null,
      };
    })
    .sort((a, b) => (a.recommended !== b.recommended ? (a.recommended ? -1 : 1) : a.recommended ? rec.get(a.tld) - rec.get(b.tld) : a.tld.localeCompare(b.tld)));
}

// Adds extensions: price (policy), check with the registrar, and on sale when asked for and the check worked.
export async function addExtensions(db, registrar, provider, policy, tlds, { sell = true, live = false, actor = "admin" } = {}) {
  const costs = await registrar.costPrices();
  const { rows } = await db.query("SELECT tld FROM domain_extensions");
  const have = new Set(rows.map((r) => r.tld));
  const { rows: [{ max }] } = await db.query("SELECT coalesce(max(sort), 0)::int AS max FROM domain_extensions");
  let sort = Math.max(max, 20);
  const results = [];
  for (const tld of [...new Set(tlds)]) {
    const c = costs[tld];
    if (have.has(tld)) { results.push({ tld, ok: false, reason: "already added" }); continue; }
    if (!c?.register || hiddenTld(tld)) { results.push({ tld, ok: false, reason: "not sold by the registrar" }); continue; }
    const row = priceRow(c, policy);
    const errs = validatePriceRow(row);
    if (errs.length) { results.push({ tld, ok: false, reason: errs.join("; ") }); continue; }
    let verified = false, status = "unknown";
    try { [{ status } = {}] = await registrar.check(`royalman-check-${Date.now().toString(36)}`, [tld]); verified = !!status && status !== "unknown"; }
    catch (err) { status = String(err.message).slice(0, 120); }
    const onSale = sell && (verified || !live);
    const requirements = [RESTRICTED[tld], NOTES[tld]].filter(Boolean).join(". ") || null;
    await db.tx(async (t) => {
      await t.query(`INSERT INTO domain_extensions (tld, provider_id, enabled, transfer_supported, provider_product_key, verified_at, sort, requirements)
        VALUES ($1, $2, $3, $4, $1, $5, $6, $7)`, [tld, provider, onSale, c.transfer != null, verified ? new Date().toISOString() : null, ++sort, requirements]);
      await t.query(`INSERT INTO domain_prices (tld, wholesale_register, wholesale_renew, wholesale_transfer, retail_register, retail_renew, retail_transfer, min_markup_pct, source, wholesale_synced_at, updated_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'sync', now(), $9)`,
        [tld, row.wholesale_register, row.wholesale_renew, row.wholesale_transfer, row.retail_register, row.retail_renew, row.retail_transfer, row.min_markup_pct, actor]);
    });
    results.push({ tld, ok: true, verified, onSale, status, register: row.retail_register, renew: row.retail_renew });
  }
  return results;
}
