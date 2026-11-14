// Site Builder — customer API (lib/sites.js, migration 012_sites.sql). Every query is scoped to req.customer.id.
import { z } from "zod";
import { createCustomDomains, hostnameProblem } from "../lib/custom-domains.js";
import { FREE_LIMITS, MAX_IMAGES_PER_CUSTOMER, MAX_IMAGE_BYTES, MAX_SITES_PER_CUSTOMER, PRO_LIMITS, TEMPLATES, contentSchema, imageIds, imageType, isPro, pageSlugs, renderSite, sitePrices, slugProblem, starterContent } from "../lib/sites.js";

export default async function siteRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const domains = ctx.customDomains ?? createCustomDomains(cfg);
  const base = cfg.appsBaseDomain || "royalmancloud.com";
  const siteUrl = (slug) => `https://${slug}.${base}`;
  const limit = async (req, reply, key, perMin) => {
    const r = await limiter.take(`${key}:${req.ip}`, cfg.env === "test" ? perMin * 100 : perMin);
    if (!r.ok) { reply.code(429).header("retry-after", String(r.retryAfterSec)).send({ error: "too many requests, slow down" }); return false; }
    return true;
  };
  const appIds = async () => (await db.query("SELECT id FROM apps")).rows.map((r) => r.id);
  const slugCheck = async (slug) => {
    const p = slugProblem(slug, await appIds());
    if (p) return p;
    const { rows } = await db.query("SELECT 1 FROM sites WHERE slug = $1", [slug]);
    return rows.length ? "this name is taken" : null;
  };
  const own = async (req, reply) => {
    const { rows: [s] } = await db.query("SELECT * FROM sites WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    if (!s) reply.code(404).send({ error: "site not found" });
    return s;
  };
  const view = (s, unread = 0) => ({
    id: s.id, slug: s.slug, url: siteUrl(s.slug), template: s.template, content: s.content, status: s.status,
    plan: isPro(s) ? "pro" : "free", proUntil: s.pro_until, pageSlugs: pageSlugs(s.content?.pages ?? []),
    domain: s.custom_domain ? { host: s.custom_domain, status: s.domain_status, error: s.domain_error, checkedAt: s.domain_checked_at, target: domains.target } : null,
    domainsAvailable: domains.configured,
    suspendedReason: s.status === "suspended" ? s.suspended_reason : null, publishedAt: s.published_at, updatedAt: s.updated_at,
    unpublishedChanges: s.status === "published" && (JSON.stringify(s.content) !== JSON.stringify(s.published_content) || s.template !== s.published_template),
    unread,
  });
  const parseContent = (raw, reply) => {
    const r = contentSchema.safeParse(raw);
    if (!r.success) { reply.code(400).send({ error: r.error.issues.map((i) => `${i.path.join(".") || "content"}: ${i.message}`).join("; ") }); return null; }
    return r.data;
  };
  // Image ids in content must be this customer's own uploads.
  const ownImages = async (customerId, c) => {
    const ids = imageIds(c);
    if (!ids.length) return true;
    const { rows: [n] } = await db.query("SELECT count(DISTINCT id)::int AS n FROM site_images WHERE customer_id = $1 AND id = ANY($2::uuid[])", [customerId, ids]);
    return n.n === new Set(ids).size;
  };

  app.get("/api/public/sites/templates", { config: { public: true } }, async () => ({ base, prices: sitePrices(), limits: { free: FREE_LIMITS, pro: PRO_LIMITS }, templates: Object.entries(TEMPLATES).map(([id, t]) => ({ id, ...t })) }));
  app.get("/api/public/sites/check", { config: { public: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "site-check", 60))) return;
    const slug = String(req.query.slug || "").toLowerCase();
    const problem = await slugCheck(slug);
    return { slug, available: !problem, problem, url: problem ? null : siteUrl(slug) };
  });
  // A sample of each template, filled in, for the public builder page.
  app.get("/api/public/sites/sample/:template", { config: { public: true } }, async (req, reply) => {
    const t = TEMPLATES[req.params.template] ? req.params.template : "pro";
    const sample = {
      boutique: { name: "Ada's Fabrics", tagline: "Ankara, lace and aso-oke — tailored for you", about: "Family-run fabric shop in Aba since 2009. We stock the latest Ankara prints, lace and aso-oke, and our tailors can sew your outfit in 5 days.", services: [{ name: "Ankara (6 yards)", price: "₦9,500", description: "Over 200 prints in stock" }, { name: "Swiss lace (5 yards)", price: "₦45,000", description: "Wedding and owambe favourites" }, { name: "Tailoring", price: "from ₦15,000", description: "Ready in 5 days" }], hours: "Mon–Sat: 8am – 7pm\nSunday: closed", address: "12 Market Road, Aba, Abia", whatsapp: "08030000000", phone: "08030000000", instagram: "adasfabrics" },
      food: { name: "Mama Nkechi's Kitchen", tagline: "Home-style Nigerian food, delivered hot", about: "Jollof, soups and swallow cooked fresh every morning. Eat in, take away, or order for your party.", services: [{ name: "Jollof rice & chicken", price: "₦3,500", description: "Smoky party jollof, fried plantain" }, { name: "Egusi & pounded yam", price: "₦4,000", description: "With assorted meat" }, { name: "Party trays", price: "from ₦45,000", description: "Feeds 20 — order 2 days ahead" }], hours: "Every day: 9am – 9pm", address: "5 Allen Avenue, Ikeja, Lagos", whatsapp: "08030000000", phone: "08030000000" },
      beauty: { name: "Glow by Funke", tagline: "Hair, nails and makeup in Lekki", about: "A calm, clean studio where you leave looking your best. Walk-ins welcome; book ahead on Saturdays.", services: [{ name: "Knotless braids", price: "₦25,000", description: "Medium length, hair included" }, { name: "Gel manicure", price: "₦8,000", description: "Lasts up to 3 weeks" }, { name: "Bridal makeup", price: "from ₦60,000", description: "Trial session included" }], hours: "Tue–Sat: 9am – 7pm\nSunday: 1pm – 6pm", address: "Admiralty Way, Lekki Phase 1, Lagos", whatsapp: "08030000000", instagram: "glowbyfunke" },
      community: { name: "Grace Assembly Enugu", tagline: "A family of faith in the heart of Enugu", about: "Join us every Sunday for worship, the word and fellowship. Children's church runs during the main service.", services: [{ name: "Sunday worship", price: "8am & 10:30am", description: "Main auditorium" }, { name: "Midweek Bible study", price: "Wed 6pm", description: "In person and on WhatsApp" }, { name: "Youth fellowship", price: "Sat 4pm", description: "Ages 13–25" }], hours: "Office: Mon–Fri 9am – 4pm", address: "Ogui Road, Enugu", phone: "08030000000", whatsapp: "08030000000" },
      personal: { name: "Tolu Adeyemi", tagline: "Brand designer and illustrator, Ibadan", about: "I help small businesses look as good as they are: logos, flyers, packaging and social media designs. 8 years, 200+ happy clients.", services: [{ name: "Logo design", price: "from ₦50,000", description: "3 ideas, unlimited changes" }, { name: "Social media pack", price: "₦30,000", description: "10 branded post templates" }, { name: "Flyer design", price: "₦10,000", description: "Ready in 48 hours" }], email: "hello@example.com", whatsapp: "08030000000", instagram: "tolu.designs" },
      pro: { name: "Okafor & Co. Accountants", tagline: "Tax, bookkeeping and CAC registration for small businesses", about: "Chartered accountants helping Nigerian SMEs stay compliant and grow. Fixed monthly fees, no surprises.", services: [{ name: "Monthly bookkeeping", price: "₦40,000/mo", description: "Your books done every month, with a simple report" }, { name: "Tax filing (FIRS & state)", price: "from ₦60,000", description: "Annual returns filed on time" }, { name: "CAC business registration", price: "₦35,000", description: "Business name or company" }], hours: "Mon–Fri: 9am – 5pm", address: "Plot 4, Wuse 2, Abuja", phone: "08030000000", email: "hello@example.com" },
    }[t];
    reply.header("content-type", "text/html; charset=utf-8").header("cache-control", "public, max-age=600");
    return renderSite(t, sample, { preview: true, imgBase: "" });
  });

  app.get("/api/account/sites", { config: { customer: true } }, async (req) => {
    const { rows } = await db.query(
      `SELECT s.*, (SELECT count(*)::int FROM site_messages m WHERE m.site_id = s.id AND m.read_at IS NULL) AS unread
       FROM sites s WHERE s.customer_id = $1 ORDER BY s.created_at`, [req.customer.id]);
    return { max: MAX_SITES_PER_CUSTOMER, base, sites: rows.map((s) => view(s, s.unread)) };
  });

  app.post("/api/account/sites", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "site-create", 10))) return;
    const b = z.object({ slug: z.string().trim().toLowerCase(), template: z.enum(Object.keys(TEMPLATES)), name: z.string().trim().min(2).max(60) }).parse(req.body);
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM sites WHERE customer_id = $1", [req.customer.id]);
    if (n.n >= MAX_SITES_PER_CUSTOMER) return reply.code(400).send({ error: `you can have ${MAX_SITES_PER_CUSTOMER} free website for now` });
    const problem = await slugCheck(b.slug);
    if (problem) return reply.code(400).send({ error: problem });
    const { rows: [s] } = await db.query("INSERT INTO sites (customer_id, slug, template, content) VALUES ($1,$2,$3,$4) ON CONFLICT (slug) DO NOTHING RETURNING *",
      [req.customer.id, b.slug, b.template, JSON.stringify(starterContent(b.name, b.template))]);
    if (!s) return reply.code(400).send({ error: "this name is taken" });
    return reply.code(201).send(view(s));
  });

  app.get("/api/account/sites/:id", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply);
    return s && view(s);
  });

  app.put("/api/account/sites/:id", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply);
    if (!s) return;
    const b = z.object({ template: z.enum(Object.keys(TEMPLATES)), content: z.unknown() }).parse(req.body);
    const c = parseContent(b.content, reply);
    if (!c) return;
    if (!(await ownImages(req.customer.id, c))) return reply.code(400).send({ error: "one of the photos isn't yours — upload it again" });
    const { rows: [u] } = await db.query("UPDATE sites SET template = $2, content = $3, updated_at = now() WHERE id = $1 RETURNING *", [s.id, b.template, JSON.stringify(c)]);
    return view(u);
  });

  app.post("/api/account/sites/:id/preview", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply);
    if (!s) return;
    const b = z.object({ template: z.enum(Object.keys(TEMPLATES)), content: z.unknown(), page: z.string().max(60).optional() }).parse(req.body);
    const c = parseContent(b.content, reply);
    if (!c) return;
    // Previews show what visitors will see on this site's plan (a free site hides the Pro extras).
    const html = renderSite(b.template, c, { preview: true, imgBase: "", pro: isPro(s), page: b.page || undefined }) ?? renderSite(b.template, c, { preview: true, imgBase: "", pro: isPro(s) });
    reply.header("content-type", "text/html; charset=utf-8").header("cache-control", "no-store");
    return html;
  });

  app.post("/api/account/sites/:id/publish", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply);
    if (!s) return;
    if (s.status === "suspended") return reply.code(403).send({ error: "this website is suspended — contact support" });
    if (!req.customer.email_verified_at) return reply.code(403).send({ error: "please confirm your email address first (check your inbox), then publish" });
    const { rows: [u] } = await db.query(
      "UPDATE sites SET status = 'published', published_content = content, published_template = template, published_at = now(), updated_at = now() WHERE id = $1 RETURNING *", [s.id]);
    return view(u);
  });

  app.post("/api/account/sites/:id/unpublish", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply);
    if (!s) return;
    if (s.status === "suspended") return reply.code(403).send({ error: "this website is suspended — contact support" });
    const { rows: [u] } = await db.query("UPDATE sites SET status = 'draft', updated_at = now() WHERE id = $1 RETURNING *", [s.id]);
    return view(u);
  });

  app.delete("/api/account/sites/:id", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply);
    if (!s) return;
    if (s.status === "suspended") return reply.code(403).send({ error: "this website is suspended — contact support" });
    if (s.domain_cf_id && domains.configured) await domains.remove(s.domain_cf_id).catch(() => {});
    await db.query("DELETE FROM sites WHERE id = $1", [s.id]);
    return { ok: true };
  });

  // Own domain (Website Pro): add it at Cloudflare, then the customer adds one CNAME record; we check until it's live.
  async function refreshDomain(s) {
    if (!s.domain_cf_id || !domains.configured) return s;
    const st = await domains.check(s.domain_cf_id).catch((e) => ({ status: s.domain_status, error: e.message }));
    const { rows: [u] } = await db.query("UPDATE sites SET domain_status = $2, domain_error = $3, domain_checked_at = now() WHERE id = $1 RETURNING *", [s.id, st.status, st.error]);
    return u;
  }
  app.put("/api/account/sites/:id/domain", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "site-domain", 10))) return;
    const s = await own(req, reply);
    if (!s) return;
    if (!domains.configured) return reply.code(503).send({ error: "own domains are coming soon" });
    if (!isPro(s)) return reply.code(403).send({ error: "using your own domain comes with Website Pro" });
    if (s.status === "suspended") return reply.code(403).send({ error: "this website is suspended — contact support" });
    const { host, problem } = hostnameProblem(z.object({ domain: z.string().max(260) }).parse(req.body).domain, base);
    if (problem) return reply.code(400).send({ error: problem });
    if (s.custom_domain === host) return view(await refreshDomain(s));
    const { rows: taken } = await db.query("SELECT 1 FROM sites WHERE custom_domain = $1 AND id <> $2", [host, s.id]);
    if (taken.length) return reply.code(400).send({ error: "this domain is already connected to another website" });
    if (s.domain_cf_id) await domains.remove(s.domain_cf_id);
    const st = await domains.add(host).catch((e) => ({ failed: e.message }));
    if (st.failed) return reply.code(400).send({ error: `Cloudflare couldn't add this domain: ${st.failed}` });
    const { rows: [u] } = await db.query(
      "UPDATE sites SET custom_domain = $2, domain_cf_id = $3, domain_status = $4, domain_error = $5, domain_checked_at = now(), updated_at = now() WHERE id = $1 RETURNING *",
      [s.id, host, st.cfId, st.status, st.error]);
    return view(u);
  });
  app.post("/api/account/sites/:id/domain/check", { config: { customer: true } }, async (req, reply) => {
    if (!(await limit(req, reply, "site-domain-check", 20))) return;
    const s = await own(req, reply);
    if (!s) return;
    return view(await refreshDomain(s));
  });
  app.delete("/api/account/sites/:id/domain", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply);
    if (!s) return;
    if (s.domain_cf_id && domains.configured) await domains.remove(s.domain_cf_id);
    const { rows: [u] } = await db.query("UPDATE sites SET custom_domain = NULL, domain_cf_id = NULL, domain_status = NULL, domain_error = NULL, updated_at = now() WHERE id = $1 RETURNING *", [s.id]);
    return view(u);
  });

  // Visitor counts (runtime/site-host.js counts real page views, not bots): today, 7 and 30 days, and each of the last 30 days.
  app.get("/api/account/sites/:id/stats", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply);
    if (!s) return;
    const { rows } = await db.query("SELECT to_char(day, 'YYYY-MM-DD') AS day, views FROM site_visits WHERE site_id = $1 AND day > current_date - 30 ORDER BY day", [s.id]);
    const by = new Map(rows.map((r) => [r.day, Number(r.views)]));
    const days = Array.from({ length: 30 }, (_, i) => { const d = new Date(Date.now() - (29 - i) * 86400000).toISOString().slice(0, 10); return { day: d, views: by.get(d) ?? 0 }; });
    const sum = (n) => days.slice(-n).reduce((a, d) => a + d.views, 0);
    return { today: sum(1), week: sum(7), month: sum(30), days };
  });

  app.get("/api/account/sites/:id/messages", { config: { customer: true } }, async (req, reply) => {
    const s = await own(req, reply);
    if (!s) return;
    const { rows } = await db.query("SELECT id, name, reply, message, created_at, read_at FROM site_messages WHERE site_id = $1 ORDER BY created_at DESC LIMIT 200", [s.id]);
    await db.query("UPDATE site_messages SET read_at = now() WHERE site_id = $1 AND read_at IS NULL", [s.id]);
    return rows;
  });

  // Photos: resized in the browser, sent as base64. Only real JPEG/PNG/WebP files (checked by their first bytes).
  app.post("/api/account/site-images", { config: { customer: true }, bodyLimit: Math.ceil(MAX_IMAGE_BYTES * 1.4) + 1024 }, async (req, reply) => {
    if (!(await limit(req, reply, "site-image", 30))) return;
    const { data } = z.object({ data: z.string().max(Math.ceil(MAX_IMAGE_BYTES * 1.37)) }).parse(req.body);
    const buf = Buffer.from(data.replace(/^data:[^,]*,/, ""), "base64");
    const mime = imageType(buf);
    if (!mime) return reply.code(400).send({ error: "please upload a JPG, PNG or WebP photo" });
    if (buf.length > MAX_IMAGE_BYTES) return reply.code(400).send({ error: "this photo is too large" });
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM site_images WHERE customer_id = $1", [req.customer.id]);
    if (n.n >= MAX_IMAGES_PER_CUSTOMER) return reply.code(400).send({ error: `photo limit reached (${MAX_IMAGES_PER_CUSTOMER})` });
    const { rows: [img] } = await db.query("INSERT INTO site_images (customer_id, mime, bytes, size) VALUES ($1,$2,$3,$4) RETURNING id", [req.customer.id, mime, buf, buf.length]);
    return reply.code(201).send({ id: img.id });
  });

  app.get("/api/public/site-images/:id", { config: { public: true } }, async (req, reply) => {
    const { rows: [img] } = await db.query("SELECT mime, bytes FROM site_images WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!img) return reply.code(404).send({ error: "not found" });
    reply.header("content-type", img.mime).header("cache-control", "public, max-age=31536000, immutable").header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'; sandbox");
    return Buffer.from(img.bytes);
  });
}
