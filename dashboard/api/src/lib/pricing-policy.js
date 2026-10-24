// Pricing policy: retail = provider cost × exchange rate × (1 + markup), rounded UP to `roundTo` naira.
// Costs always come from the registrar's own price API. The exchange rate is an explicit, visible setting —
// never hidden — and every application is recorded in settings.pricing_policy and the audit log.
import { validatePriceRow } from "./billing.js";

export function retailFrom(costMajor, { fx, markupPct, roundTo = 100 }) {
  const wholesaleKobo = Math.round(costMajor * fx * 100);
  const retailNaira = Math.ceil((costMajor * fx * (1 + markupPct / 100)) / roundTo) * roundTo;
  return { wholesale: wholesaleKobo, retail: retailNaira * 100 };
}

export async function applyPricingPolicy(db, registrar, provider, policy, actor = "pricing-policy") {
  const { fx, markupPct, roundTo = 100 } = policy;
  if (!(fx > 0) || !(markupPct >= 0)) throw Object.assign(new Error("pricing policy needs fx > 0 and markupPct ≥ 0"), { statusCode: 400 });
  const costs = await registrar.costPrices();
  const { rows: exts } = await db.query("SELECT tld, provider_product_key FROM domain_extensions WHERE provider_id = $1 AND provider_product_key IS NOT NULL", [provider]);
  const applied = [], skipped = [];
  for (const e of exts) {
    const c = costs[e.provider_product_key];
    if (!c?.register) { skipped.push({ tld: e.tld, reason: `no price for product ${e.provider_product_key}` }); continue; }
    const reg = retailFrom(c.register, policy), ren = retailFrom(c.renew ?? c.register, policy), tr = retailFrom(c.transfer ?? c.register, policy);
    const row = { wholesale_register: reg.wholesale, wholesale_renew: ren.wholesale, wholesale_transfer: tr.wholesale, retail_register: reg.retail, retail_renew: ren.retail, retail_transfer: tr.retail, min_markup_pct: Math.min(10, markupPct), promo_register: null };
    const errs = validatePriceRow(row);
    if (errs.length) { skipped.push({ tld: e.tld, reason: errs.join("; ") }); continue; }
    await db.query(
      `INSERT INTO domain_prices (tld, wholesale_register, wholesale_renew, wholesale_transfer, retail_register, retail_renew, retail_transfer, min_markup_pct, promo_register, promo_ends_at, source, wholesale_synced_at, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL,NULL,'sync', now(), $9)
       ON CONFLICT (tld, currency) DO UPDATE SET wholesale_register=EXCLUDED.wholesale_register, wholesale_renew=EXCLUDED.wholesale_renew, wholesale_transfer=EXCLUDED.wholesale_transfer,
         retail_register=EXCLUDED.retail_register, retail_renew=EXCLUDED.retail_renew, retail_transfer=EXCLUDED.retail_transfer, min_markup_pct=EXCLUDED.min_markup_pct,
         promo_register=NULL, promo_ends_at=NULL, source='sync', wholesale_synced_at=now(), updated_at=now(), updated_by=EXCLUDED.updated_by`,
      [e.tld, row.wholesale_register, row.wholesale_renew, row.wholesale_transfer, row.retail_register, row.retail_renew, row.retail_transfer, row.min_markup_pct, actor]);
    applied.push({ tld: e.tld, costUsd: { register: c.register, renew: c.renew, transfer: c.transfer }, retailNgn: { register: reg.retail / 100, renew: ren.retail / 100, transfer: tr.retail / 100 } });
  }
  await db.query("INSERT INTO settings (key, value) VALUES ('pricing_policy', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [JSON.stringify({ fx, markupPct, roundTo, provider, appliedAt: new Date().toISOString(), by: actor, applied, skipped })]);
  return { applied, skipped };
}
