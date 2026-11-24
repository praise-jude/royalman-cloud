// School result portal — the school's side (account) and the parent's side (public check with a PIN).
import { z } from "zod";
import { checkResult, importTerm, parseCsv, readScores } from "../lib/results.js";

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

export default async function resultRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const pinPrice = async () => (await db.query("SELECT value FROM settings WHERE key = 'result_pin_price'")).rows[0]?.value ?? { kobo: 10000, min: 50, on_sale: false };
  const mySchool = async (req, id) => (await db.query("SELECT * FROM result_schools WHERE id = $1 AND customer_id = $2", [id, req.customer.id]).catch(() => ({ rows: [] }))).rows[0];
  const myTerm = async (req, id) => (await db.query("SELECT t.* FROM result_terms t JOIN result_schools s ON s.id = t.school_id WHERE t.id = $1 AND s.customer_id = $2", [id, req.customer.id]).catch(() => ({ rows: [] }))).rows[0];

  // ---------- school (account) ----------
  app.get("/api/account/results", { config: { customer: true } }, async (req) => {
    const { rows: schools } = await db.query("SELECT * FROM result_schools WHERE customer_id = $1 ORDER BY created_at", [req.customer.id]);
    const out = [];
    for (const s of schools) {
      const { rows: terms } = await db.query(
        `SELECT t.*, (SELECT count(*)::int FROM result_sheets r WHERE r.term_id = t.id) AS students FROM result_terms t WHERE t.school_id = $1 ORDER BY t.session DESC, t.term DESC`, [s.id]);
      const { rows: batches } = await db.query(
        "SELECT batch, count(*)::int AS total, count(student_id)::int AS used, min(created_at) AS created_at FROM result_pins WHERE school_id = $1 GROUP BY batch ORDER BY min(created_at) DESC", [s.id]);
      out.push({ id: s.id, slug: s.slug, name: s.name, address: s.address, motto: s.motto, phone: s.phone, principal: s.principal, pinUses: s.pin_uses, url: `${cfg.portalUrl}/results/${s.slug}`,
        terms: terms.map((t) => ({ id: t.id, session: t.session, term: t.term, published: t.published, nextTermBegins: t.next_term_begins, students: t.students })), batches });
    }
    const price = await pinPrice();
    return { schools: out, pinPrice: Number(price.kobo), minPins: Number(price.min), onSale: !!price.on_sale };
  });

  const SchoolBody = z.object({ name: z.string().trim().min(3).max(120), slug: z.string().trim().toLowerCase().optional(), address: z.string().trim().max(200).default(""),
    motto: z.string().trim().max(120).default(""), phone: z.string().trim().max(40).default(""), principal: z.string().trim().max(80).default("") });
  app.post("/api/account/results/schools", { config: { customer: true } }, async (req, reply) => {
    const b = SchoolBody.parse(req.body);
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM result_schools WHERE customer_id = $1", [req.customer.id]);
    if (n.n >= 5) return bad(reply, 400, "up to 5 schools per account — contact us for more");
    const slug = b.slug ? b.slug : slugify(b.name);
    if (!SLUG_RE.test(slug)) return bad(reply, 400, "the web address can use letters, numbers and dashes (3–40)");
    const { rows: [s] } = await db.query(
      "INSERT INTO result_schools (customer_id, slug, name, address, motto, phone, principal) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (slug) DO NOTHING RETURNING id, slug",
      [req.customer.id, slug, b.name, b.address, b.motto, b.phone, b.principal]);
    if (!s) return bad(reply, 409, `the address /results/${slug} is taken — choose another`);
    return reply.code(201).send(s);
  });
  app.patch("/api/account/results/schools/:id", { config: { customer: true } }, async (req, reply) => {
    const s = await mySchool(req, req.params.id);
    if (!s) return bad(reply, 404, "school not found");
    const b = SchoolBody.omit({ slug: true }).partial().extend({ pinUses: z.number().int().min(1).max(10).optional() }).parse(req.body);
    await db.query(`UPDATE result_schools SET name = COALESCE($2, name), address = COALESCE($3, address), motto = COALESCE($4, motto), phone = COALESCE($5, phone),
      principal = COALESCE($6, principal), pin_uses = COALESCE($7, pin_uses) WHERE id = $1`, [s.id, b.name ?? null, b.address ?? null, b.motto ?? null, b.phone ?? null, b.principal ?? null, b.pinUses ?? null]);
    return { ok: true };
  });

  app.post("/api/account/results/schools/:id/terms", { config: { customer: true } }, async (req, reply) => {
    const s = await mySchool(req, req.params.id);
    if (!s) return bad(reply, 404, "school not found");
    const b = z.object({ session: z.string().trim().regex(/^\d{4}\/\d{4}$/, "session looks like 2026/2027"), term: z.number().int().min(1).max(3), nextTermBegins: z.string().trim().max(60).default("") }).parse(req.body);
    const { rows: [t] } = await db.query("INSERT INTO result_terms (school_id, session, term, next_term_begins) VALUES ($1,$2,$3,$4) ON CONFLICT (school_id, session, term) DO NOTHING RETURNING id",
      [s.id, b.session, b.term, b.nextTermBegins]);
    if (!t) return bad(reply, 409, "that term already exists");
    return reply.code(201).send(t);
  });
  app.patch("/api/account/results/terms/:id", { config: { customer: true } }, async (req, reply) => {
    const t = await myTerm(req, req.params.id);
    if (!t) return bad(reply, 404, "term not found");
    const b = z.object({ published: z.boolean().optional(), nextTermBegins: z.string().trim().max(60).optional() }).parse(req.body);
    await db.query("UPDATE result_terms SET published = COALESCE($2, published), next_term_begins = COALESCE($3, next_term_begins) WHERE id = $1", [t.id, b.published ?? null, b.nextTermBegins ?? null]);
    return { ok: true };
  });
  // CSV text in JSON: { csv }. Replaces this term's results.
  app.post("/api/account/results/terms/:id/upload", { config: { customer: true }, bodyLimit: 6 * 1024 * 1024 }, async (req, reply) => {
    const t = await myTerm(req, req.params.id);
    if (!t) return bad(reply, 404, "term not found");
    const { csv } = z.object({ csv: z.string().min(10).max(6_000_000) }).parse(req.body);
    const { students, errors } = readScores(parseCsv(csv));
    if (errors.length) return reply.code(400).send({ error: `${errors.length} problem${errors.length > 1 ? "s" : ""} in the file — nothing was saved`, problems: errors.slice(0, 20) });
    if (!students.size) return bad(reply, 400, "no results found — check the file has a header row");
    return { imported: await importTerm(db, t.school_id, t.id, students) };
  });
  app.get("/api/account/results/schools/:id/pins/:batch", { config: { customer: true } }, async (req, reply) => {
    const s = await mySchool(req, req.params.id);
    if (!s) return bad(reply, 404, "school not found");
    const { rows } = await db.query("SELECT pin, serial, uses, student_id IS NOT NULL AS used FROM result_pins WHERE school_id = $1 AND batch = $2 ORDER BY serial", [s.id, String(req.params.batch)]);
    return { school: { name: s.name, slug: s.slug, url: `${cfg.portalUrl}/results/${s.slug}`, pinUses: s.pin_uses }, pins: rows };
  });

  app.get("/api/result-portal/info", { config: { public: true } }, async () => {
    const p = await pinPrice();
    return { onSale: !!p.on_sale, pinPrice: Number(p.kobo), minPins: Number(p.min) };
  });

  // ---------- parents (public) ----------
  app.get("/api/results/:slug", { config: { public: true } }, async (req, reply) => {
    const { rows: [s] } = await db.query("SELECT name, address, motto, logo_url FROM result_schools WHERE slug = $1", [String(req.params.slug)]);
    if (!s) return bad(reply, 404, "school not found");
    return { name: s.name, address: s.address, motto: s.motto, logoUrl: s.logo_url };
  });
  app.post("/api/results/:slug/check", { config: { public: true } }, async (req, reply) => {
    const r = await limiter.take(`result-check:${req.headers["cf-connecting-ip"] || req.ip}`, cfg.env === "test" ? 1000 : 10);
    if (!r.ok) return bad(reply, 429, "too many tries — wait a minute and try again");
    const b = z.object({ admissionNo: z.string().trim().min(1).max(40), pin: z.string().trim().min(8).max(20), termId: z.string().uuid().optional() }).parse(req.body);
    const out = await checkResult(db, { slug: String(req.params.slug), ...b });
    if (out.error) return bad(reply, out.code, out.error);
    return out;
  });
}
