// Admin "Follow-ups": customers worth a personal message — an order placed but not paid, or an account with no
// order yet — with a ready-written WhatsApp message (or email when there's no phone). Marking one as contacted
// hides it for 7 days.
import { audit } from "../lib/audit.js";

const naira = (kobo) => `₦${(Number(kobo) / 100).toLocaleString("en-NG")}`;

// 0803 123 4567 / +234 803… / 234803… → 2348031234567 (wa.me format). Other countries: digits with country code.
export function waNumber(raw) {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (/^0[789][01]\d{8}$/.test(d)) return `234${d.slice(1)}`;
  if (/^234[789][01]\d{8}$/.test(d)) return d;
  if (/^[789][01]\d{8}$/.test(d)) return `234${d}`;
  return d.length >= 10 && d.length <= 15 && !d.startsWith("0") ? d : null;
}

export default async function followupsAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const site = (cfg.portalUrl || "https://royalmancloud.com").replace(/\/$/, "");

  app.get("/api/followups", { config: { perm: "read" } }, async () => {
    // A first-order code to offer, if one is running.
    const { rows: [promo] } = await db.query(
      `SELECT code, percent FROM discount_codes WHERE active AND first_order_only AND (expires_at IS NULL OR expires_at > now())
         AND (max_uses IS NULL OR uses < max_uses) ORDER BY created_at DESC LIMIT 1`).catch(() => ({ rows: [] }));
    const phoneOf = `COALESCE(NULLIF(c.phone, ''), (SELECT dc.phone FROM domain_contacts dc WHERE dc.customer_id = c.id LIMIT 1))`;

    const { rows: unpaid } = await db.query(
      `SELECT DISTINCT ON (c.id) c.id, c.name, c.email, ${phoneOf} AS phone, o.number, o.total, o.created_at,
              (SELECT string_agg(i.description, ', ') FROM order_items i WHERE i.order_id = o.id) AS items
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.status = 'pending_payment' AND o.created_at > now() - interval '14 days'
         AND NOT EXISTS (SELECT 1 FROM orders p WHERE p.customer_id = c.id AND p.paid_at > o.created_at)
         AND NOT EXISTS (SELECT 1 FROM followups f WHERE f.customer_id = c.id AND f.kind = 'unpaid' AND f.contacted_at > now() - interval '7 days')
       ORDER BY c.id, o.created_at DESC`);
    const { rows: carts } = await db.query(
      `SELECT c.id, c.name, c.email, ${phoneOf} AS phone, s.labels, s.estimate_kobo, s.updated_at
       FROM saved_carts s JOIN customers c ON c.id = s.customer_id
       WHERE s.updated_at > now() - interval '14 days' AND s.updated_at < now() - interval '30 minutes'
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id AND o.created_at > s.updated_at)
         AND NOT EXISTS (SELECT 1 FROM followups f WHERE f.customer_id = c.id AND f.kind = 'cart' AND f.contacted_at > now() - interval '7 days')
       ORDER BY s.updated_at DESC LIMIT 100`).catch(() => ({ rows: [] }));
    const { rows: noOrder } = await db.query(
      `SELECT c.id, c.name, c.email, ${phoneOf} AS phone, c.created_at
       FROM customers c
       WHERE c.created_at > now() - interval '30 days' AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = c.id)
         AND NOT EXISTS (SELECT 1 FROM followups f WHERE f.customer_id = c.id AND f.kind = 'no_order' AND f.contacted_at > now() - interval '7 days')
       ORDER BY c.created_at DESC LIMIT 100`);

    const first = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
    const offer = promo ? ` Use code ${promo.code} for ${promo.percent}% off your first order.` : "";
    const card = (c, kind, message, extra) => {
      const wa = waNumber(c.phone);
      return {
        id: c.id, kind, name: c.name, email: c.email, phone: c.phone || null, ...extra, message,
        whatsapp: wa ? `https://wa.me/${wa}?text=${encodeURIComponent(message)}` : null,
        mail: `mailto:${c.email}?subject=${encodeURIComponent("Royalman Cloud — can we help?")}&body=${encodeURIComponent(message)}`,
      };
    };
    return {
      promo: promo ?? null,
      unpaid: unpaid.map((c) => card(c, "unpaid",
        `Hi ${first(c.name)}, this is Royalman Cloud. We saw you started an order (${c.items}, ${naira(c.total)}) but it wasn't paid yet. Did anything go wrong? You can finish it here: ${site}/account/invoices — or reply and we'll help.`,
        { order: c.number, totalKobo: Number(c.total), items: c.items, at: c.created_at })),
      cart: carts.map((c) => card(c, "cart",
        `Hi ${first(c.name)}, this is Royalman Cloud. We saw you left ${c.labels.join(", ")} in your cart. Can we help you finish? It's still waiting for you here: ${site}/cart — or reply and we'll help.`,
        { items: c.labels.join(", "), totalKobo: Number(c.estimate_kobo), at: c.updated_at })),
      noOrder: noOrder.map((c) => card(c, "no_order",
        `Hi ${first(c.name)}, welcome to Royalman Cloud! Thanks for creating an account. Is there anything we can help you set up — a domain, website, US number or the Royal-VPN app?${offer} Just reply here.`,
        { at: c.created_at })),
    };
  });

  app.post("/api/followups/:customerId/done", { config: { perm: "support.reply" } }, async (req) => {
    const kind = ["no_order", "cart"].includes(req.body?.kind) ? req.body.kind : "unpaid";
    await db.query(
      `INSERT INTO followups (customer_id, kind, contacted_by) VALUES ($1,$2,$3)
       ON CONFLICT (customer_id, kind) DO UPDATE SET contacted_at = now(), contacted_by = EXCLUDED.contacted_by`,
      [req.params.customerId, kind, req.user?.email ?? null]);
    await audit(db, req, "followup.done", req.params.customerId, { kind });
    return { ok: true };
  });
}
