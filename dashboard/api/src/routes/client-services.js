// Admin side of the done-for-you services: the packages on sale, the paid requests the team works through, and the
// "Recommended tools" partner links shown on the public Services page.
import { z } from "zod";
import { reportAfterWork } from "../lib/client-reports.js";
import { audit } from "../lib/audit.js";
import { getSetting, setSetting } from "./overview.js";

const STATUSES = ["new", "in_progress", "waiting_customer", "done", "cancelled"];
const TELL_CUSTOMER = {
  in_progress: (n) => [`We've started on ${n}`, `Our team has started working on ${n}.`],
  waiting_customer: (n) => [`We need something from you for ${n}`, `To finish ${n} we need a little more from you.`],
  done: (n) => [`${n} is ready`, `Good news — ${n} is complete.`],
};

export default async function clientServiceRoutes(app, { ctx }) {
  const { db, billing } = ctx;

  app.get("/api/client-services", { config: { perm: "read" } }, async (req) => {
    const open = req.query.status !== "closed";
    const { rows: requests } = await db.query(
      `SELECT r.*, p.name AS package, p.billing, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone, o.number AS order_number, oi.amount
       FROM service_requests r JOIN service_packages p ON p.id = r.package_id JOIN customers c ON c.id = r.customer_id
       LEFT JOIN order_items oi ON oi.id = r.order_item_id LEFT JOIN orders o ON o.id = oi.order_id
       WHERE ${open ? "r.status NOT IN ('done','cancelled')" : "r.status IN ('done','cancelled')"}
       ORDER BY ${open ? "(r.status = 'new') DESC, r.created_at" : "r.updated_at DESC"} LIMIT 200`);
    const { rows: packages } = await db.query("SELECT * FROM service_packages ORDER BY sort, name");
    const { rows: renewals } = await db.query(
      `SELECT r.id, p.name AS package, r.domain_name, r.renews_at, c.name AS customer_name, c.email AS customer_email
       FROM service_requests r JOIN service_packages p ON p.id = r.package_id JOIN customers c ON c.id = r.customer_id
       WHERE r.renews_at IS NOT NULL AND r.status = 'done' AND r.renews_at < now() + interval '30 days' ORDER BY r.renews_at`);
    return {
      requests: requests.map((r) => ({ ...r, amount: r.amount === null ? null : Number(r.amount) })),
      packages: packages.map((p) => ({ ...p, price: Number(p.price) })),
      renewals,
      partners: await getSetting(db, "partner_links", []),
    };
  });

  // Status changes the customer should know about are emailed to them, with the note written for them.
  app.patch("/api/client-services/:id", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ status: z.enum(STATUSES).optional(), customerNote: z.string().max(2000).nullable().optional(), internalNote: z.string().max(4000).nullable().optional() }).parse(req.body ?? {});
    const { rows: [r] } = await db.query("SELECT r.*, p.name AS package FROM service_requests r JOIN service_packages p ON p.id = r.package_id WHERE r.id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!r) return reply.code(404).send({ error: "request not found" });
    const status = b.status ?? r.status;
    await db.query(`UPDATE service_requests SET status = $2, customer_note = $3, internal_note = $4, updated_at = now(),
      completed_at = CASE WHEN $2 = 'done' THEN COALESCE(completed_at, now()) ELSE NULL END WHERE id = $1`,
    [r.id, status, b.customerNote === undefined ? r.customer_note : b.customerNote, b.internalNote === undefined ? r.internal_note : b.internalNote]);
    if (r.order_item_id && status !== r.status) {
      const item = { done: "done", cancelled: "failed", new: "pending" }[status] ?? "provisioning";
      const { rows: [oi] } = await db.query("UPDATE order_items SET status = $2 WHERE id = $1 RETURNING order_id", [r.order_item_id, item]);
      if (oi) await billing.refreshOrderStatus(oi.order_id);
    }
    // An SEO job marked done: the client gets a fresh before-and-after report by itself.
    if (status === "done" && r.status !== "done" && /^seo-/.test(r.package_id) && r.domain_name) {
      const { rows: [c] } = await db.query("SELECT email, name FROM customers WHERE id = $1", [r.customer_id]);
      const job = reportAfterWork(ctx, { domain: r.domain_name.toLowerCase(), email: c.email, name: c.name }).catch((e) => ctx.log?.warn?.({ err: e.message }, "report after SEO work"));
      if (ctx.cfg.env === "test") await job;
    }
    const tell = status !== r.status && TELL_CUSTOMER[status];
    if (tell) {
      const name = `${r.package}${r.domain_name ? ` for ${r.domain_name}` : ""}`;
      const [subject, intro] = tell(name);
      const note = b.customerNote ?? r.customer_note;
      await billing.notify(r.customer_id, "service_update", subject, `${intro}${note ? `\n\n${note}` : ""}\n\nYou can see the details under My account → Services, or reply on WhatsApp.`, `service:${r.id}:${status}`);
    }
    await audit(db, req, "services.request", r.id, { status });
    return { ok: true };
  });

  app.put("/api/client-services/packages/:id", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({ name: z.string().trim().min(2).max(60), tagline: z.string().max(140), description: z.string().max(600), features: z.array(z.string().trim().min(1).max(120)).max(12),
      price: z.number().int().min(0).max(1e11), billing: z.enum(["once", "monthly", "yearly"]), needs_domain: z.boolean(), delivery_days: z.number().int().min(1).max(90), active: z.boolean(), sort: z.number().int().default(100),
      hosting_plan: z.string().max(40).nullable().optional() }).parse(req.body);
    const id = z.string().regex(/^[a-z0-9-]{2,40}$/).parse(req.params.id);
    // hosting_plan: left out = keep what the package has; null = no hosting; a plan id = paying also opens that hosting.
    if (b.hosting_plan && !(await db.query("SELECT 1 FROM hosting_plans WHERE id = $1", [b.hosting_plan])).rowCount) return reply.code(400).send({ error: "unknown hosting plan" });
    await db.query(`INSERT INTO service_packages (id, name, tagline, description, features, price, billing, needs_domain, delivery_days, active, sort, hosting_plan) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, tagline=EXCLUDED.tagline, description=EXCLUDED.description, features=EXCLUDED.features, price=EXCLUDED.price,
      billing=EXCLUDED.billing, needs_domain=EXCLUDED.needs_domain, delivery_days=EXCLUDED.delivery_days, active=EXCLUDED.active, sort=EXCLUDED.sort,
      hosting_plan=${b.hosting_plan === undefined ? "service_packages.hosting_plan" : "EXCLUDED.hosting_plan"}`,
    [id, b.name, b.tagline, b.description, b.features, b.price, b.billing, b.needs_domain, b.delivery_days, b.active, b.sort, b.hosting_plan ?? null]);
    await audit(db, req, "services.package", id, { price: b.price, active: b.active, ...(b.hosting_plan !== undefined ? { hosting_plan: b.hosting_plan } : {}) });
    return { ok: true };
  });

  // Affiliate / partner links ("Recommended tools"). Only https links, so nothing odd ends up on the public page.
  app.put("/api/client-services/partners", { config: { perm: "billing.manage" } }, async (req) => {
    const b = z.array(z.object({ name: z.string().trim().min(2).max(60), url: z.string().url().max(500).refine((u) => u.startsWith("https://"), "links must start with https://"), note: z.string().max(200).default("") })).max(12).parse(req.body);
    await setSetting(db, "partner_links", b);
    await audit(db, req, "services.partners", null, { count: b.length });
    return { ok: true };
  });
}
