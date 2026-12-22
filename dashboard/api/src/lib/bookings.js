// Bookings with deposits: a customer (a salon, barber, clinic, tutor…) gets a booking page at /book/<slug>. Their
// client picks a service, a day and a free time, and pays the deposit through the page's own payment link (Korapay;
// the money reaches the customer's wallet less the payment-link fee and can be withdrawn like any link money).
// A service without a deposit is booked at once.
//
// All times are Lagos time (UTC+1, no daylight saving). A booking waiting for its deposit holds the time for
// HOLD_MIN minutes; if the deposit comes in later the booking is still confirmed (the business sees it).
// Clients get an email confirmation and an email reminder the day before; the business gets each booking in
// Messages (and on WhatsApp / Telegram when linked) and a list of the day's bookings each morning.
import crypto from "node:crypto";
import { feeFor, linkSettings, ngn, startPayment } from "./payment-links.js";
import { notifier } from "./virtual-accounts.js";

export const HOLD_MIN = 30;
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const DEFAULT_HOURS = { 0: null, 1: ["09:00", "18:00"], 2: ["09:00", "18:00"], 3: ["09:00", "18:00"], 4: ["09:00", "18:00"], 5: ["09:00", "18:00"], 6: ["10:00", "16:00"] };
const bad = (msg, code = 400) => Object.assign(new Error(msg), { statusCode: code });

export const isHm = (s) => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const mins = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
// "2026-12-24" + "09:30" in Lagos → Date
export const lagosTime = (date, time) => new Date(`${date}T${time}:00+01:00`);
// Date → { date: "2026-12-24", time: "09:30", weekday: 4 } in Lagos
export function inLagos(d) {
  const l = new Date(d.getTime() + 3_600_000);
  return { date: l.toISOString().slice(0, 10), time: l.toISOString().slice(11, 16), weekday: l.getUTCDay() };
}
export const nice = (d) => new Date(d).toLocaleString("en-GB", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const newCode = () => crypto.randomBytes(6).toString("hex"); // 12 characters: unguessable, short enough to read out

// Opening hours from the form: { "1": ["09:00","18:00"], "0": null, … } — closing after opening, all 7 days present.
export function checkHours(h) {
  if (!h || typeof h !== "object") throw bad("set your opening hours");
  const out = {};
  for (let d = 0; d < 7; d++) {
    const v = h[d] ?? h[String(d)] ?? null;
    if (v == null) { out[d] = null; continue; }
    if (!Array.isArray(v) || v.length !== 2 || !isHm(v[0]) || !isHm(v[1]) || mins(v[1]) <= mins(v[0])) throw bad(`check ${DAYS[d]}'s hours: closing must be after opening (like 09:00 to 18:00)`);
    out[d] = [v[0], v[1]];
  }
  if (!Object.values(out).some(Boolean)) throw bad("open on at least one day");
  return out;
}

// Bookings that take a place at the same time: confirmed, or waiting for a deposit and still within the hold.
const ACTIVE = `(b.status = 'confirmed' OR (b.status = 'pending' AND b.created_at > now() - interval '${HOLD_MIN} minutes'))`;

// The free start times for one service on one day ("09:00", "09:30", …).
export async function freeTimes(db, page, service, date, now = new Date()) {
  if (!isDate(date)) return [];
  const day = lagosTime(date, "12:00");
  const open = page.hours?.[day.getUTCDay()] ?? page.hours?.[String(day.getUTCDay())];
  if (!open) return [];
  const first = new Date(now.getTime() + page.notice_hours * 3_600_000);
  const last = new Date(now.getTime() + page.days_ahead * 86_400_000);
  if (lagosTime(date, "00:00") > last) return [];
  const { rows } = await db.query(`SELECT starts_at, ends_at FROM bookings b WHERE b.page_id = $1 AND ${ACTIVE}
    AND b.starts_at < $3 AND b.ends_at > $2`, [page.id, lagosTime(date, "00:00"), lagosTime(date, "23:59")]);
  const out = [];
  for (let m = mins(open[0]); m + service.duration_min <= mins(open[1]); m += page.step_min) {
    const s = lagosTime(date, hm(m)), e = new Date(s.getTime() + service.duration_min * 60_000);
    if (s < first || s > last) continue;
    const taken = rows.filter((r) => r.starts_at < e && r.ends_at > s).length;
    if (taken < page.capacity) out.push(hm(m));
  }
  return out;
}

// The next days the page can be booked (for the day picker): [{ date, weekday, open }]
export function bookableDays(page, now = new Date()) {
  const out = [];
  const start = inLagos(now).date;
  for (let i = 0; i < Math.min(page.days_ahead, 60); i++) {
    const d = new Date(Date.parse(`${start}T12:00:00Z`) + i * 86_400_000);
    const date = d.toISOString().slice(0, 10);
    out.push({ date, weekday: DAYS[d.getUTCDay()], open: !!(page.hours?.[d.getUTCDay()] ?? page.hours?.[String(d.getUTCDay())]) });
  }
  return out;
}

const calendarLink = (b, page) => {
  const z = (d) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`${b.service_name} — ${page.business_name}`)}&dates=${z(b.starts_at)}/${z(b.ends_at)}&location=${encodeURIComponent(page.address ?? "")}&details=${encodeURIComponent(`Booking ${b.code}`)}`;
};
async function emailClient(ctx, b, page, subject, lead) {
  if (!b.client_email) return;
  const lines = [lead, "", `${b.service_name}`, `${nice(b.starts_at)} (Lagos time)`, page.address ? `Where: ${page.address}` : null,
    b.deposit_kobo > 0 ? `Deposit paid: ${ngn(b.deposit_kobo)}` : null, `Booking number: ${b.code}`, "",
    page.phone ? `To change or cancel, contact ${page.business_name}: ${page.phone}` : `To change or cancel, contact ${page.business_name}.`,
    `Add it to your calendar: ${calendarLink(b, page)}`, "", `${page.business_name} takes bookings through Royalman Cloud.`].filter((l) => l !== null);
  try { await ctx.mailer?.sendNow?.({ to: b.client_email, subject, text: lines.join("\n") }); } catch (e) { ctx.log?.warn?.({ err: e.message }, "booking email"); }
}
const tellBusiness = (ctx, b, page, key) => notifier(ctx)(b.customer_id, "booking", `New booking: ${b.client_name}, ${nice(b.starts_at)}`,
  `${b.client_name} booked ${b.service_name} for ${nice(b.starts_at)}.${b.client_phone ? ` Phone: ${b.client_phone}.` : ""}${b.note ? ` Note: "${b.note}".` : ""}${b.deposit_kobo > 0 ? ` Deposit ${ngn(b.deposit_kobo)} paid (in your wallet, less the payment fee).` : ""} Booking number ${b.code}. See all bookings in Account → Bookings.`, key);

// The page's deposit link (made once, not listed under Payment links).
export async function depositLink(db, page) {
  if (page.link_id) {
    const { rows: [l] } = await db.query("SELECT * FROM payment_links WHERE id = $1", [page.link_id]);
    if (l) return l;
  }
  const slug = `book-${crypto.randomBytes(8).toString("hex")}`;
  const { rows: [l] } = await db.query("INSERT INTO payment_links (customer_id, slug, title, description, amount, kind) VALUES ($1,$2,$3,$4,NULL,'booking') RETURNING *",
    [page.customer_id, slug, `Booking deposit · ${page.business_name}`.slice(0, 80), "Deposit for a booking"]);
  await db.query("UPDATE booking_pages SET link_id = $2 WHERE id = $1", [page.id, l.id]);
  return l;
}

// A client books. Returns { code, confirmed } or { code, checkoutUrl } when a deposit is due.
export async function book(ctx, page, { serviceId, date, time, name, phone, email, note, doneUrl, now = new Date() }) {
  const { db } = ctx;
  if (!page.active) throw bad("this booking page isn't taking bookings right now", 410);
  const { rows: [svc] } = await db.query("SELECT * FROM booking_services WHERE id = $1 AND page_id = $2 AND active", [serviceId, page.id]);
  if (!svc) throw bad("choose a service");
  if (!isDate(date) || !isHm(time)) throw bad("choose a day and a time");
  const deposit = Number(svc.deposit_kobo);
  if (deposit > 0) {
    const s = await linkSettings(db);
    if (!s.on_sale) throw bad("online deposits aren't open right now — please contact the business", 503);
    if (!email) throw bad("enter your email for the deposit receipt");
  }
  const starts = lagosTime(date, time), ends = new Date(starts.getTime() + svc.duration_min * 60_000);
  const code = newCode();
  const b = await db.tx(async (t) => {
    await t.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`booking:${page.id}`]); // one booking at a time per page
    if (!(await freeTimes(t, page, svc, date, now)).includes(time)) throw bad("that time was just taken — pick another", 409);
    const { rows: [x] } = await t.query(`INSERT INTO bookings (page_id, customer_id, service_id, service_name, starts_at, ends_at, client_name, client_phone, client_email, note, deposit_kobo, code, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [page.id, page.customer_id, svc.id, svc.name, starts, ends, name, phone || null, email || null, note || null, deposit, code, deposit > 0 ? "pending" : "confirmed"]);
    return x;
  });
  if (deposit === 0) {
    await tellBusiness(ctx, b, page, `booking:${b.id}`);
    await emailClient(ctx, b, page, `Booked: ${b.service_name} at ${page.business_name}, ${nice(b.starts_at)}`, `Hello ${name.split(" ")[0]}, your booking is confirmed.`);
    return { code, confirmed: true };
  }
  try {
    const link = await depositLink(db, page);
    const r = await startPayment(ctx, { ...link, active: true }, { amount: deposit, name, email, phone, note: `Booking ${code}: ${svc.name}, ${nice(starts)}`.slice(0, 300), callbackUrl: `${doneUrl}?code=${code}` });
    await db.query("UPDATE bookings SET payment_reference = $2 WHERE id = $1", [b.id, r.reference]);
    return { code, checkoutUrl: r.checkoutUrl };
  } catch (e) {
    await db.query("UPDATE bookings SET status = 'expired' WHERE id = $1", [b.id]);
    throw e;
  }
}

// Called by payment-links.js once the deposit is confirmed (exactly once per payment).
export async function onDepositPaid(ctx, reference) {
  const { rows: [b] } = await ctx.db.query("UPDATE bookings SET status = 'confirmed' WHERE payment_reference = $1 AND status IN ('pending', 'expired') RETURNING *", [reference]);
  if (!b) return null;
  const { rows: [page] } = await ctx.db.query("SELECT * FROM booking_pages WHERE id = $1", [b.page_id]);
  await tellBusiness(ctx, b, page, `booking:${b.id}`);
  await emailClient(ctx, b, page, `Booked: ${b.service_name} at ${page.business_name}, ${nice(b.starts_at)}`, `Hello ${b.client_name.split(" ")[0]}, your deposit is in and your booking is confirmed.`);
  return b;
}

// Worker (every minute): let go of unpaid holds; remind clients the day before; send each business its day's list.
export function createBookingWorker(ctx) {
  return async () => {
    const { db } = ctx;
    await db.query(`UPDATE bookings SET status = 'expired' WHERE status = 'pending' AND created_at < now() - interval '${HOLD_MIN} minutes' AND payment_reference IS NULL`);
    // A deposit still unpaid a day later: let it go (payment-links.js marks the payment expired at the same time).
    await db.query("UPDATE bookings SET status = 'expired' WHERE status = 'pending' AND created_at < now() - interval '24 hours'");
    const { rows: due } = await db.query(`SELECT b.*, row_to_json(p.*) AS page FROM bookings b JOIN booking_pages p ON p.id = b.page_id
      WHERE b.status = 'confirmed' AND b.reminded_at IS NULL AND b.starts_at BETWEEN now() + interval '18 hours' AND now() + interval '26 hours' LIMIT 50`);
    for (const b of due) {
      const { rows: [mine] } = await db.query("UPDATE bookings SET reminded_at = now() WHERE id = $1 AND reminded_at IS NULL RETURNING id", [b.id]);
      if (mine) await emailClient(ctx, b, b.page, `Reminder: ${b.service_name} at ${b.page.business_name}, ${nice(b.starts_at)}`, `Hello ${b.client_name.split(" ")[0]}, a reminder of your booking tomorrow.`);
    }
    const now = inLagos(new Date());
    if (now.time >= "07:00" && now.time < "12:00") {
      const { rows: days } = await db.query(`SELECT b.customer_id, count(*)::int AS n, string_agg(to_char(b.starts_at AT TIME ZONE 'Africa/Lagos', 'HH24:MI') || ' ' || b.client_name || ' — ' || b.service_name, E'\\n' ORDER BY b.starts_at) AS list
        FROM bookings b WHERE b.status = 'confirmed' AND b.starts_at >= $1 AND b.starts_at < $2 GROUP BY b.customer_id`, [lagosTime(now.date, "00:00"), lagosTime(now.date, "23:59")]);
      for (const d of days) await notifier(ctx)(d.customer_id, "booking", `Today: ${d.n} booking${d.n === 1 ? "" : "s"}`, `Your bookings today:\n${d.list}\n\nAccount → Bookings has each client's phone and a WhatsApp reminder button.`, `booking_day:${d.customer_id}:${now.date}`);
    }
    return [];
  };
}

export { feeFor };
