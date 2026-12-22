// Account → Bookings (the business sets up its page and services and sees its bookings) and the public booking page
// (royalmancloud.com/book/<slug>). The rules are in lib/bookings.js.
import crypto from "node:crypto";
import { z } from "zod";
import { DEFAULT_HOURS, HOLD_MIN, book, bookableDays, checkHours, freeTimes, isDate, isHm, lagosTime } from "../lib/bookings.js";
import { confirmLinkPayment, feeFor, isSlug, linkSettings } from "../lib/payment-links.js";

const naira = z.number().int().min(0).max(10_000_000);
const trimmed = (max) => z.string().trim().max(max);

export default async function bookingRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const take = async (reply, key, n) => { const r = await limiter.take(key, cfg.env === "test" ? n * 100 : n); if (!r.ok) { reply.code(429).send({ error: "too many tries — wait a minute" }); return false; } return true; };
  const pageUrl = (slug) => `${cfg.portalUrl}/book/${slug}`;
  const myPage = async (cid) => (await db.query("SELECT * FROM booking_pages WHERE customer_id = $1", [cid])).rows[0] ?? null;
  const svcOut = (s) => ({ id: s.id, name: s.name, durationMin: s.duration_min, price: s.price_kobo == null ? null : Number(s.price_kobo), deposit: Number(s.deposit_kobo), active: s.active });
  const bookingOut = (b) => ({ id: b.id, code: b.code, service: b.service_name, startsAt: b.starts_at, endsAt: b.ends_at, name: b.client_name, phone: b.client_phone, email: b.client_email, note: b.note, deposit: Number(b.deposit_kobo), status: b.status, source: b.source });

  // ---------- the business ----------
  app.get("/api/account/bookings", { config: { customer: true } }, async (req) => {
    const s = await linkSettings(db);
    const page = await myPage(req.customer.id);
    const fees = { onSale: !!s.on_sale, feePct: Number(s.fee_pct), feeMin: Number(s.fee_min_kobo) };
    if (!page) return { page: null, services: [], bookings: [], fees, defaultHours: DEFAULT_HOURS, emailVerified: !!req.customer.email_verified_at };
    const { rows: svcs } = await db.query("SELECT * FROM booking_services WHERE page_id = $1 ORDER BY position, created_at", [page.id]);
    const { rows: bks } = await db.query(`SELECT * FROM bookings WHERE page_id = $1 AND (status IN ('confirmed', 'completed', 'no_show', 'cancelled') OR (status = 'pending' AND created_at > now() - interval '${HOLD_MIN} minutes'))
      AND starts_at > now() - interval '14 days' ORDER BY starts_at LIMIT 300`, [page.id]);
    return {
      page: { slug: page.slug, link: pageUrl(page.slug), businessName: page.business_name, about: page.about, address: page.address, phone: page.phone, hours: page.hours,
        stepMin: page.step_min, capacity: page.capacity, noticeHours: page.notice_hours, daysAhead: page.days_ahead, active: page.active },
      services: svcs.map(svcOut), bookings: bks.map(bookingOut), fees, defaultHours: DEFAULT_HOURS, emailVerified: !!req.customer.email_verified_at,
    };
  });

  app.put("/api/account/bookings/page", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `bookpage:${req.customer.id}`, 30))) return;
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    const b = z.object({ businessName: trimmed(80).min(2), slug: trimmed(40).toLowerCase(), about: trimmed(600).optional(), address: trimmed(200).optional(), phone: trimmed(30).optional(),
      hours: z.record(z.string(), z.any()), stepMin: z.union([z.literal(15), z.literal(30), z.literal(60)]).default(30), capacity: z.number().int().min(1).max(20).default(1),
      noticeHours: z.number().int().min(0).max(168).default(2), daysAhead: z.number().int().min(1).max(90).default(30), active: z.boolean().default(true) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "enter your business name (2–80 letters) and a page name");
    if (!isSlug(b.data.slug)) return bad(reply, 400, "the page name can use small letters, numbers and dashes (3–40), like amaka-salon");
    let hours;
    try { hours = checkHours(b.data.hours); } catch (e) { return bad(reply, 400, e.message); }
    const v = [b.data.businessName, b.data.slug, b.data.about || null, b.data.address || null, b.data.phone || null, JSON.stringify(hours), b.data.stepMin, b.data.capacity, b.data.noticeHours, b.data.daysAhead, b.data.active];
    const old = await myPage(req.customer.id);
    try {
      if (old) await db.query(`UPDATE booking_pages SET business_name = $2, slug = $3, about = $4, address = $5, phone = $6, hours = $7, step_min = $8, capacity = $9, notice_hours = $10, days_ahead = $11, active = $12 WHERE customer_id = $1`, [req.customer.id, ...v]);
      else await db.query(`INSERT INTO booking_pages (customer_id, business_name, slug, about, address, phone, hours, step_min, capacity, notice_hours, days_ahead, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [req.customer.id, ...v]);
    } catch (e) {
      if (e.code === "23505") return bad(reply, 409, "that page name is taken — try another");
      throw e;
    }
    return { ok: true, link: pageUrl(b.data.slug) };
  });

  const svcBody = z.object({ name: trimmed(80).min(2), durationMin: z.number().int().min(10).max(600), priceNaira: naira.nullable().optional(), depositNaira: naira.default(0), active: z.boolean().optional() });
  const depositOk = (d) => d === 0 || d >= 100;
  app.post("/api/account/bookings/services", { config: { customer: true } }, async (req, reply) => {
    const page = await myPage(req.customer.id);
    if (!page) return bad(reply, 400, "set up your booking page first");
    const b = svcBody.safeParse(req.body ?? {});
    if (!b.success || !depositOk(b.data.depositNaira)) return bad(reply, 400, "give the service a name, how long it takes (10–600 minutes) and, if you want one, a deposit of ₦100 or more");
    const { rows: [n] } = await db.query("SELECT count(*)::int AS n, COALESCE(max(position), 0) AS p FROM booking_services WHERE page_id = $1", [page.id]);
    if (n.n >= 50) return bad(reply, 400, "up to 50 services");
    const { rows: [s] } = await db.query("INSERT INTO booking_services (page_id, name, duration_min, price_kobo, deposit_kobo, position) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
      [page.id, b.data.name, b.data.durationMin, b.data.priceNaira == null ? null : b.data.priceNaira * 100, b.data.depositNaira * 100, Number(n.p) + 1]);
    return reply.code(201).send(svcOut(s));
  });
  app.patch("/api/account/bookings/services/:id", { config: { customer: true } }, async (req, reply) => {
    const page = await myPage(req.customer.id);
    const b = svcBody.partial().safeParse(req.body ?? {});
    if (!page || !b.success || (b.data.depositNaira != null && !depositOk(b.data.depositNaira))) return bad(reply, 400, "check the service details (a deposit is ₦0 or at least ₦100)");
    const d = b.data;
    const { rows: [s] } = await db.query(`UPDATE booking_services SET name = COALESCE($3, name), duration_min = COALESCE($4, duration_min),
      price_kobo = CASE WHEN $5::boolean THEN $6 ELSE price_kobo END, deposit_kobo = COALESCE($7, deposit_kobo), active = COALESCE($8, active)
      WHERE id = $1 AND page_id = $2 RETURNING *`, [req.params.id, page.id, d.name ?? null, d.durationMin ?? null, d.priceNaira !== undefined, d.priceNaira == null ? null : d.priceNaira * 100,
      d.depositNaira == null ? null : d.depositNaira * 100, d.active ?? null]).catch(() => ({ rows: [] }));
    if (!s) return bad(reply, 404, "service not found");
    return svcOut(s);
  });

  // A booking the business takes itself (phone, walk-in): no deposit, no email to the client unless one is given.
  app.post("/api/account/bookings", { config: { customer: true } }, async (req, reply) => {
    const page = await myPage(req.customer.id);
    if (!page) return bad(reply, 400, "set up your booking page first");
    const b = z.object({ serviceId: z.string().uuid(), date: z.string(), time: z.string(), name: trimmed(80).min(2), phone: trimmed(30).optional(), note: trimmed(300).optional() }).safeParse(req.body ?? {});
    if (!b.success || !isDate(b.data.date) || !isHm(b.data.time)) return bad(reply, 400, "choose the service, day and time, and enter the client's name");
    const { rows: [svc] } = await db.query("SELECT * FROM booking_services WHERE id = $1 AND page_id = $2", [b.data.serviceId, page.id]);
    if (!svc) return bad(reply, 404, "service not found");
    const starts = lagosTime(b.data.date, b.data.time);
    const { rows: [x] } = await db.query(`INSERT INTO bookings (page_id, customer_id, service_id, service_name, starts_at, ends_at, client_name, client_phone, note, code, status, source)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'confirmed','manual') RETURNING *`,
      [page.id, page.customer_id, svc.id, svc.name, starts, new Date(starts.getTime() + svc.duration_min * 60_000), b.data.name, b.data.phone || null, b.data.note || null, crypto.randomBytes(6).toString("hex")]);
    return reply.code(201).send(bookingOut(x));
  });
  app.patch("/api/account/bookings/:id", { config: { customer: true } }, async (req, reply) => {
    const b = z.object({ status: z.enum(["confirmed", "cancelled", "completed", "no_show"]) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "choose what happened");
    const { rows: [x] } = await db.query("UPDATE bookings SET status = $3 WHERE id = $1 AND customer_id = $2 AND status <> 'pending' AND status <> 'expired' RETURNING *", [req.params.id, req.customer.id, b.data.status]).catch(() => ({ rows: [] }));
    if (!x) return bad(reply, 404, "booking not found");
    return bookingOut(x);
  });

  // ---------- the public booking page ----------
  const publicPage = async (slug) => (isSlug(slug) ? (await db.query("SELECT p.* FROM booking_pages p JOIN customers c ON c.id = p.customer_id WHERE p.slug = $1 AND c.status NOT IN ('closed', 'suspended')", [slug])).rows[0] : null);
  app.get("/api/public/book/:slug", { config: { public: true } }, async (req, reply) => {
    const page = await publicPage(req.params.slug);
    if (!page) return bad(reply, 404, "this booking page doesn't exist");
    const { rows: svcs } = await db.query("SELECT * FROM booking_services WHERE page_id = $1 AND active ORDER BY position, created_at", [page.id]);
    const s = await linkSettings(db);
    return { businessName: page.business_name, about: page.about, address: page.address, phone: page.phone, open: page.active, depositsOpen: !!s.on_sale,
      services: svcs.map(svcOut).map(({ active, ...x }) => x), days: bookableDays(page) };
  });
  app.get("/api/public/book/:slug/times", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `booktimes:${req.ip}`, 120))) return;
    const page = await publicPage(req.params.slug);
    const q = z.object({ service: z.string().uuid(), date: z.string() }).safeParse(req.query ?? {});
    if (!page || !q.success || !isDate(q.data.date)) return bad(reply, 404, "not found");
    const { rows: [svc] } = await db.query("SELECT * FROM booking_services WHERE id = $1 AND page_id = $2 AND active", [q.data.service, page.id]);
    if (!svc) return bad(reply, 404, "service not found");
    return { times: page.active ? await freeTimes(db, page, svc, q.data.date) : [] };
  });
  app.post("/api/public/book/:slug", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `book:${req.ip}`, 10))) return;
    const page = await publicPage(req.params.slug);
    if (!page) return bad(reply, 404, "this booking page doesn't exist");
    const b = z.object({ serviceId: z.string().uuid(), date: z.string(), time: z.string(), name: trimmed(80).min(2), phone: trimmed(30).min(7), email: z.string().trim().email().max(160).optional().or(z.literal("")), note: trimmed(300).optional() }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "enter your name and phone number (and a valid email, if you give one)");
    try {
      return await book(ctx, page, { ...b.data, email: b.data.email ? b.data.email.toLowerCase() : null, doneUrl: `${pageUrl(page.slug)}/done` });
    } catch (e) { return bad(reply, e.statusCode ?? 500, e.message); }
  });
  app.get("/api/public/book/status/:code", { config: { public: true } }, async (req, reply) => {
    if (!/^[0-9a-f]{12}$/.test(req.params.code)) return bad(reply, 404, "booking not found");
    if (!(await take(reply, `bookstat:${req.ip}`, 30))) return;
    let { rows: [b] } = await db.query("SELECT b.*, p.business_name, p.address, p.phone AS business_phone, p.slug FROM bookings b JOIN booking_pages p ON p.id = b.page_id WHERE b.code = $1", [req.params.code]);
    if (!b) return bad(reply, 404, "booking not found");
    if (b.status !== "confirmed" && b.payment_reference) {
      await confirmLinkPayment(ctx, b.payment_reference).catch(() => null); // came back from paying: ask Korapay now
      ({ rows: [b] } = await db.query("SELECT b.*, p.business_name, p.address, p.phone AS business_phone, p.slug FROM bookings b JOIN booking_pages p ON p.id = b.page_id WHERE b.code = $1", [req.params.code]));
    }
    return { status: b.status, service: b.service_name, startsAt: b.starts_at, endsAt: b.ends_at, name: b.client_name, deposit: Number(b.deposit_kobo), code: b.code,
      businessName: b.business_name, address: b.address, phone: b.business_phone, slug: b.slug };
  });
}
export { feeFor };
