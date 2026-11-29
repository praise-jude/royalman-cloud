// Agency / reseller mode (lib/agency.js) — the agency's own settings, clients and earnings; the public brand for
// royalmancloud.com/a/<slug>; and, for a client, which agency they're with (so the cart can say so).
import { z } from "zod";
import { RESERVED_SLUGS, isSlug } from "../lib/agency.js";

export default async function agencyRoutes(app, { ctx }) {
  const { db } = ctx;
  const brand = (a) => ({ slug: a.slug, name: a.name, logoUrl: a.logo_url, color: a.color, whatsapp: a.whatsapp, email: a.email });
  const mine = async (customerId) => (await db.query("SELECT * FROM agencies WHERE customer_id = $1", [customerId])).rows[0] ?? null;

  app.get("/api/account/agency", { config: { customer: true } }, async (req) => {
    const a = await mine(req.customer.id);
    if (!a) return { agency: null };
    const { rows: clients } = await db.query(`SELECT c.id, c.name, c.email, c.created_at,
        (SELECT count(*)::int FROM hosting_services s WHERE s.customer_id = c.id AND s.status IN ('active','suspended')) AS hosting,
        (SELECT count(*)::int FROM customer_domains d WHERE d.customer_id = c.id) AS domains,
        (SELECT COALESCE(sum(o.agency_commission), 0) FROM orders o WHERE o.customer_id = c.id AND o.agency_id = $1 AND o.paid_at IS NOT NULL) AS earned
      FROM customers c WHERE c.agency_id = $1 ORDER BY c.created_at DESC LIMIT 500`, [a.id]);
    const { rows: [e] } = await db.query("SELECT COALESCE(sum(amount), 0) AS total, COALESCE(sum(amount) FILTER (WHERE created_at > date_trunc('month', now())), 0) AS month FROM wallet_tx WHERE customer_id = $1 AND agency_order_id IS NOT NULL", [req.customer.id]);
    return { agency: { ...brand(a), status: a.status, markupPct: a.markup_pct, link: `${ctx.cfg.portalUrl || ""}/a/${a.slug}` },
      clients: clients.map((c) => ({ id: c.id, name: c.name, email: c.email, since: c.created_at, hosting: c.hosting, domains: c.domains, earned: Number(c.earned) })),
      earnings: { total: Number(e.total), month: Number(e.month) } };
  });

  app.post("/api/account/agency", { config: { customer: true } }, async (req, reply) => {
    if (!req.customer.email_verified_at) return reply.code(403).send({ error: "verify your email first" });
    const b = z.object({
      slug: z.string().trim().toLowerCase().refine((s) => isSlug(s) && !RESERVED_SLUGS.has(s), "3–30 letters, numbers or dashes for your link"),
      name: z.string().trim().min(2).max(60), logoUrl: z.string().trim().url().refine((u) => u.startsWith("https://"), "the logo must be an https:// link").max(500).optional().or(z.literal("")),
      color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "a colour like #0b1d51").optional().or(z.literal("")),
      whatsapp: z.string().trim().regex(/^\+?[\d\s()-]{7,20}$/, "a phone number your clients can reach").optional().or(z.literal("")),
      email: z.string().trim().email().max(200).optional().or(z.literal("")), markupPct: z.number().int().min(0).max(100),
    }).parse(req.body);
    const had = await mine(req.customer.id);
    if (req.customer.agency_id) return reply.code(409).send({ error: "your account is a client of another agency, so it can't be an agency itself — use another account" });
    const taken = (await db.query("SELECT 1 FROM agencies WHERE slug = $1 AND customer_id <> $2", [b.slug, req.customer.id])).rows.length;
    if (taken) return reply.code(409).send({ error: `royalmancloud.com/a/${b.slug} is taken — choose another link` });
    if (had && had.slug !== b.slug && had.status === "active") return reply.code(400).send({ error: "your link can't change once your clients use it — contact us if you need a new one" });
    const vals = [req.customer.id, b.slug, b.name, b.logoUrl || null, b.color || null, b.whatsapp || null, b.email || null, b.markupPct];
    if (had) await db.query("UPDATE agencies SET slug = $2, name = $3, logo_url = $4, color = $5, whatsapp = $6, email = $7, markup_pct = $8 WHERE customer_id = $1", vals);
    else {
      await db.query("INSERT INTO agencies (customer_id, slug, name, logo_url, color, whatsapp, email, markup_pct) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", vals);
      await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('agency_request', $1, $2, 'staff')", [`New agency: ${b.name}`, `${req.customer.email} wants an agency account (royalmancloud.com/a/${b.slug}, ${b.markupPct}% markup). Approve it in Admin → Hosting → Agencies.`]);
    }
    return reply.code(had ? 200 : 201).send({ ok: true });
  });

  // The agency's public brand (only once approved).
  app.get("/api/public/agency/:slug", { config: { public: true } }, async (req, reply) => {
    const { rows: [a] } = await db.query("SELECT * FROM agencies WHERE slug = $1 AND status = 'active'", [String(req.params.slug).toLowerCase()]);
    return a ? brand(a) : reply.code(404).send({ error: "agency not found" });
  });
  // For a client: the agency they're with and its service fee.
  app.get("/api/account/my-agency", { config: { customer: true } }, async (req) => {
    const { rows: [a] } = await db.query("SELECT a.* FROM agencies a WHERE a.id = $1 AND a.status = 'active'", [req.customer.agency_id ?? null]);
    return a ? { ...brand(a), markupPct: a.markup_pct } : { slug: null };
  });
}
