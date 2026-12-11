// Find clients: search Google Maps ("hotels in Abuja"), check each business's website with the free SEO scanner,
// and keep a list to contact. Google Places charges beyond its free allowance, so searches are limited each day.
import { publicNet, runSeoScan, normaliseDomain } from "./seo-scan.js";

export const DAILY_SEARCHES = 20;
const SCAN_AT_ONCE = 2;
// Messaged three or more days ago, no reply yet, and not already followed up twice.
export const FOLLOW_UP_DUE = "stage = 'contacted' AND follow_ups < 2 AND last_contact_at < now() - interval '3 days'";

const FIELDS = ["places.id", "places.displayName", "places.formattedAddress", "places.nationalPhoneNumber", "places.websiteUri", "places.rating",
  "places.userRatingCount", "places.businessStatus", "places.googleMapsUri", "places.primaryTypeDisplayName"].join(",");

// A Facebook page or a booking listing isn't the business's own website.
const NOT_OWN = ["facebook.com", "fb.com", "fb.me", "instagram.com", "twitter.com", "x.com", "tiktok.com", "youtube.com", "linkedin.com", "wa.me", "whatsapp.com",
  "linktr.ee", "business.site", "google.com", "g.page", "goo.gl", "booking.com", "hotels.ng", "jumia.com.ng", "jiji.ng", "tripadvisor.com", "bit.ly"];
export function ownDomain(website) {
  let host;
  try { host = new URL(website).hostname.toLowerCase(); } catch { return null; }
  if (NOT_OWN.some((d) => host === d || host.endsWith(`.${d}`))) return null;
  return normaliseDomain(host);
}

const today = () => new Date().toISOString().slice(0, 10);
export async function searchesToday(db) {
  const { rows: [s] } = await db.query("SELECT value FROM settings WHERE key = 'lead_searches'");
  return s?.value?.day === today() ? s.value.n : 0;
}
// Counts one search, unless today's are used up. One statement, so two quick presses can't both take the last one.
async function takeSearch(db) {
  const { rows } = await db.query(`INSERT INTO settings (key, value) VALUES ('lead_searches', jsonb_build_object('day', $1::text, 'n', 1))
    ON CONFLICT (key) DO UPDATE SET value = jsonb_build_object('day', $1::text, 'n', CASE WHEN settings.value->>'day' = $1 THEN (settings.value->>'n')::int + 1 ELSE 1 END)
    WHERE settings.value->>'day' IS DISTINCT FROM $1 OR (settings.value->>'n')::int < $2 RETURNING 1`, [today(), DAILY_SEARCHES]);
  return rows.length > 0;
}

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

export async function findBusinesses(ctx, query) {
  const { db } = ctx;
  const key = ctx.cfg?.google?.placesKey;
  if (!key) throw fail(409, "The Google key isn't set on the server");
  if (!(await takeSearch(db))) throw fail(429, `You've used today's ${DAILY_SEARCHES} searches. Try again tomorrow.`);
  const res = await (ctx.placesFetch ?? fetch)("https://places.googleapis.com/v1/places:searchText", {
    method: "POST", signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": FIELDS },
    body: JSON.stringify({ textQuery: query, regionCode: "NG", languageCode: "en", pageSize: 20 }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw fail(502, `Google Maps: ${j.error?.message ?? res.status}`);
  const places = (j.places ?? []).filter((p) => p.id && p.businessStatus !== "CLOSED_PERMANENTLY");
  for (const p of places) {
    const domain = ownDomain(p.websiteUri);
    await db.query(`INSERT INTO client_leads (place_id, name, kind, address, phone, website, domain, rating, reviews, maps_url, search, scan_status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT (place_id) DO UPDATE SET name = $2, kind = $3, address = $4, phone = $5, website = $6, domain = $7, rating = $8, reviews = $9, maps_url = $10, search = $11, found_at = now(), hidden = false,
        scan_status = CASE WHEN $7::text IS NULL THEN 'none' WHEN client_leads.domain IS NOT DISTINCT FROM $7 AND client_leads.scan_status = 'done' THEN 'done' ELSE 'waiting' END`,
    [p.id, p.displayName?.text ?? "", p.primaryTypeDisplayName?.text ?? null, p.formattedAddress ?? null, p.nationalPhoneNumber ?? null, p.websiteUri ?? null, domain,
      p.rating ?? null, p.userRatingCount ?? 0, p.googleMapsUri ?? null, query, domain ? "waiting" : "none"]);
  }
  return places.length;
}

// The email address a business shows on its own home page.
export function emailIn(html, domain) {
  const found = [...String(html).matchAll(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi)].map((m) => m[0].toLowerCase())
    .filter((e) => !/\.(png|jpe?g|gif|svg|webp|css|js)$/.test(e) && !/(example|sentry|wixpress|yourdomain|domain\.com|email\.com)/.test(e));
  const bare = domain.replace(/^www\./, "");
  return found.find((e) => e.endsWith(`@${bare}`)) ?? found.find((e) => /@(gmail|yahoo|outlook|hotmail)\./.test(e)) ?? null;
}
export async function homeEmail(ctx, domain) {
  try {
    const r = await (ctx.leadFetch ?? publicNet().fetch)(`https://${domain}/`, { signal: AbortSignal.timeout(15_000) });
    return emailIn((await r.text()).slice(0, 600_000), domain);
  } catch { return null; }
}

async function scanOne(ctx, lead) {
  const { db } = ctx;
  let timer;
  try {
    const r = await Promise.race([(ctx.leadScan ?? runSeoScan)(lead.domain), new Promise((_, no) => { timer = setTimeout(no, 150_000, new Error("took too long")); })]);
    const down = r.issues.some((i) => /^(site_down|dns_)/.test(i.code));
    // Saved like a free scan, so the message can link to the (locked) report.
    const { rows: [s] } = await db.query("INSERT INTO seo_scans (domain, ip_hash, status, score, result, finished_at) VALUES ($1, 'finder', 'done', $2, $3, now()) RETURNING id",
      [lead.domain, r.score, JSON.stringify(r)]);
    await db.query("UPDATE client_leads SET scan_status = 'done', scan_id = $2, score = $3, result = $4, email = COALESCE($5, email) WHERE place_id = $1",
      [lead.place_id, s.id, r.score, JSON.stringify({ counts: r.counts, areas: r.areas, down }), down ? null : await homeEmail(ctx, lead.domain)]);
  } catch {
    await db.query("UPDATE client_leads SET scan_status = 'failed' WHERE place_id = $1", [lead.place_id]);
  } finally { clearTimeout(timer); }
}

// Works through the websites waiting to be checked, two at a time. Safe to call often: one runs at a time, and
// anything a server restart interrupted is still marked waiting, so the next call picks it up.
const running = new WeakMap();
export function checkWaiting(ctx) {
  if (!running.has(ctx)) {
    running.set(ctx, (async () => {
      for (;;) {
        const { rows } = await ctx.db.query("SELECT place_id, domain FROM client_leads WHERE scan_status = 'waiting' AND NOT hidden ORDER BY found_at DESC LIMIT $1", [SCAN_AT_ONCE]);
        if (!rows.length) return;
        await Promise.all(rows.map((l) => scanOne(ctx, l)));
      }
    })().finally(() => running.delete(ctx)));
  }
  return running.get(ctx);
}

// Once a day, tells the owner how many businesses are waiting for a follow-up.
export function createFollowUpReminder(ctx) {
  return async () => {
    const { db } = ctx;
    const { rows: [c] } = await db.query(`SELECT count(*)::int AS n FROM client_leads WHERE NOT hidden AND ${FOLLOW_UP_DUE}`);
    if (!c.n) return [];
    const { rows } = await db.query(`INSERT INTO settings (key, value) VALUES ('lead_reminder', jsonb_build_object('day', $1::text))
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value WHERE settings.value->>'day' IS DISTINCT FROM $1 RETURNING 1`, [today()]);
    if (!rows.length) return [];
    await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('follow_up', $1, $2, 'staff')",
      [`${c.n} business${c.n === 1 ? "" : "es"} to follow up today`, "Open Admin → Find clients. The message is ready: press Follow up."]);
    return []; // nothing for the Control Center to approve
  };
}
