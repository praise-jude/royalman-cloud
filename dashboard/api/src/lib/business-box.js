// Business-in-a-box: a whole business online in one Naira checkout — CAC business name, a .com.ng domain, a one-page
// website on our hosting (free HTTPS), business email, and a US number. The items are the normal products (each
// delivered the normal way); when one order has all of them, the bundle discount the owner set (settings.business_box)
// comes off by itself. A discount code the customer types wins instead (they never stack).
export const BOX = {
  services: ["cac-business-name", "website-starter", "business-email"],
  hosting: { planId: "starter", cycle: "annual" },
  number: "us-local",
};
export const MAX_DISCOUNT = 30;

export async function boxSettings(db) {
  const v = (await db.query("SELECT value FROM settings WHERE key = 'business_box'")).rows[0]?.value ?? {};
  const pct = Math.max(0, Math.min(MAX_DISCOUNT, Math.round(Number(v.discountPct) || 0)));
  return { enabled: v.enabled !== false, discountPct: pct };
}

// Does this order hold the whole box (new purchases, not renewals)?
export function isBox(lines) {
  const fresh = lines.filter((l) => !l.ref?.renewOf);
  return fresh.some((l) => l.kind === "domain_register")
    && fresh.some((l) => l.kind === "hosting")
    && fresh.some((l) => l.kind === "number")
    && BOX.services.every((id) => fresh.some((l) => l.kind === "service" && l.ref?.packageId === id));
}

// What the bundle page shows: each part with today's price (the domain is priced by the search).
export async function boxSummary(db) {
  const s = await boxSettings(db);
  const { rows: pk } = await db.query("SELECT id, name, price, active FROM service_packages WHERE id = ANY($1)", [BOX.services]);
  const { rows: [plan] } = await db.query("SELECT id, name, price_annual FROM hosting_plans WHERE id = $1", [BOX.hosting.planId]);
  const { rows: [num] } = await db.query("SELECT id, name, price_ngn, on_sale FROM number_products WHERE id = $1", [BOX.number]);
  const hostingOpen = (await db.query("SELECT value FROM settings WHERE key = 'hosting_sales_open'")).rows[0]?.value === true;
  const parts = [
    ...BOX.services.map((id) => { const p = pk.find((x) => x.id === id); return { key: id, name: p?.name ?? id, naira: p ? Number(p.price) / 100 : null, available: !!p?.active }; }),
    { key: "hosting", name: plan ? `${plan.name} hosting · 1 year (free HTTPS/SSL, global CDN)` : "Hosting", naira: plan ? Number(plan.price_annual) / 100 : null, available: !!plan && hostingOpen },
    { key: "number", name: num ? `${num.name} · 1 month` : "US number", naira: num ? Number(num.price_ngn) : null, available: !!num?.on_sale },
  ];
  return { ...s, available: s.enabled && parts.every((p) => p.available), parts, hosting: BOX.hosting, numberProduct: BOX.number };
}
