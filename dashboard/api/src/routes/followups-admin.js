// Admin "Follow-ups": customers worth a personal message — an order placed but not paid, or an account with no
// order yet — with a ready-written WhatsApp message (or email when there's no phone). Marking one as contacted
// hides it for 7 days.
import { audit } from "../lib/audit.js";
import { followupEmail, followupsOn } from "../lib/report-followups.js";
import { newCustomerPreview } from "../lib/customer-emails.js";
import { ensureWelcomeCode, welcomeOffer } from "../lib/welcome-offer.js";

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

  // Website Report leads: people who left their details on a free report. Automatic follow-up emails (two) are off
  // until the owner switches them on; the preview shows exactly what would be sent.
  app.get("/api/followups/report-leads", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query(`SELECT id, domain, score, name, email, phone, lead_at, followup1_at, followup2_at, followup_stop_at, result, owner_key
      FROM website_checks WHERE lead_at > now() - interval '60 days' ORDER BY lead_at DESC LIMIT 100`);
    const sample = rows[0] ?? { id: "00000000-0000-0000-0000-000000000000", domain: "adashop.com.ng", score: 72, name: "Ada Obi", owner_key: "x",
      result: { areas: [{ label: "Speed", score: 55, counts: { important: 2, minor: 1 }, issues: [1, 2, 3] }, { label: "Google, links & mobile (SEO)", score: 70, counts: { critical: 1, minor: 2 }, issues: [1, 2, 3] }] } };
    return {
      enabled: await followupsOn(db),
      preview: [followupEmail(sample, 1, site), followupEmail(sample, 2, site)],
      leads: rows.map((r) => {
        const wa = waNumber(r.phone);
        const msg = `Hi ${String(r.name || "").split(/\s+/)[0] || "there"}, this is Royalman Cloud. Thanks for checking ${r.domain} with our Website Report (${r.score}/100). Would you like us to go through it with you? Your report: ${site}/website-report?id=${r.id}`;
        return { id: r.id, domain: r.domain, score: r.score, name: r.name, email: r.email, phone: r.phone, at: r.lead_at,
          first: r.followup1_at, second: r.followup2_at, stopped: r.followup_stop_at,
          report: `${site}/website-report?id=${r.id}&key=${r.owner_key}`,
          whatsapp: wa ? `https://wa.me/${wa}?text=${encodeURIComponent(msg)}` : null };
      }),
    };
  });

  app.put("/api/followups/report-leads/settings", { config: { perm: "ai.manage" } }, async (req) => {
    const enabled = req.body?.enabled === true;
    await db.query("INSERT INTO settings (key, value) VALUES ('report_followups', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ enabled })]);
    await audit(db, req, "followup.report_emails", null, { enabled });
    return { enabled };
  });

  // The sales funnel's automatic parts: the three emails to new customers who haven't bought yet, the welcome offer
  // (its code in the third email and the bar for visitors from our post links), and Monday's funnel report on Telegram.
  app.get("/api/followups/funnel", { config: { perm: "read" } }, async () => {
    const offer = await welcomeOffer(db);
    const report = (await db.query("SELECT value FROM settings WHERE key = 'funnel_report'")).rows[0]?.value ?? {};
    const { rows: [n] } = await db.query(`SELECT count(*) FILTER (WHERE kind = 'new_customer')::int AS emails FROM notifications WHERE created_at > now() - interval '30 days'`);
    const { rows: [used] } = await db.query("SELECT uses FROM discount_codes WHERE code = $1", [offer.code]);
    return { offer: { enabled: offer.enabled, code: offer.code, percent: offer.percent, maxOff: offer.maxKobo, uses: used?.uses ?? 0 },
      emails: offer.emails !== false, report: report.enabled !== false, sent30: n.emails, preview: newCustomerPreview(site, offer) };
  });

  app.put("/api/followups/funnel/settings", { config: { perm: "ai.manage" } }, async (req) => {
    const b = req.body ?? {};
    const offer = await welcomeOffer(db);
    if (typeof b.offer === "boolean") offer.enabled = b.offer;
    if (typeof b.emails === "boolean") offer.emails = b.emails;
    await db.query("INSERT INTO settings (key, value) VALUES ('welcome_offer', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(offer)]);
    await ensureWelcomeCode(db, offer);
    // The code follows the switch, so WELCOME10 stops working at checkout too when the offer is off.
    await db.query("UPDATE discount_codes SET active = $2 WHERE code = $1", [offer.code, offer.enabled]);
    if (typeof b.report === "boolean") {
      await db.query("INSERT INTO settings (key, value) VALUES ('funnel_report', $1) ON CONFLICT (key) DO UPDATE SET value = settings.value || EXCLUDED.value", [JSON.stringify({ enabled: b.report })]);
    }
    await audit(db, req, "followup.funnel_settings", null, { offer: offer.enabled, emails: offer.emails, report: b.report });
    return { ok: true };
  });

  // Stop the emails for one lead (e.g. after a phone call).
  app.post("/api/followups/report-leads/:id/stop", { config: { perm: "support.reply" } }, async (req, reply) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return reply.code(404).send({ error: "Not found" });
    const { rowCount } = await db.query("UPDATE website_checks SET followup_stop_at = now() WHERE id = $1 AND followup_stop_at IS NULL", [req.params.id]);
    if (!rowCount) return reply.code(404).send({ error: "Not found or already stopped" });
    await audit(db, req, "followup.report_stop", req.params.id, {});
    return { ok: true };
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
