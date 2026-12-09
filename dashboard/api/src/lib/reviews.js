// Google Maps & reviews (migration 064). A business's review page, asking customers for a review, and the Google
// Maps listing check.
//   Who can use it: a paid "Review collector" (monthly; 7 days' grace after the paid month), the first 37 days after a
//   "Google Maps setup", or free use given by the owner (review_access).
//   Google's rules: every customer is offered the Google review button — never only the happy ones ("review gating"
//   gets a business's reviews removed). Private feedback is offered beside it, not instead of it.
//   Maps check: Google Places API (New), off until GOOGLE_PLACES_API_KEY is set (Google Cloud, Places API (New) on).
import crypto from "node:crypto";

export const REVIEW_PACKAGES = ["google-maps-setup", "reviews-monthly"];
export const MAX_PAGES = 5;

export async function hasAccess(db, customerId) {
  const { rows: [r] } = await db.query(`SELECT EXISTS (SELECT 1 FROM review_access WHERE customer_id = $1)
      OR EXISTS (SELECT 1 FROM service_requests WHERE customer_id = $1 AND status <> 'cancelled' AND (
        (package_id = 'reviews-monthly' AND (renews_at IS NULL OR renews_at > now() - interval '7 days')) OR
        (package_id = 'google-maps-setup' AND created_at > now() - interval '37 days'))) AS ok`, [customerId]);
  return Boolean(r?.ok);
}

export const newCode = () => crypto.randomBytes(5).toString("base64url").replace(/[-_]/g, "x").slice(0, 7).toLowerCase();
export const newToken = () => crypto.randomBytes(9).toString("base64url");
export const isCode = (s) => /^[a-z0-9]{5,12}$/.test(String(s ?? ""));

// The "Post on Google" link must go to Google (their write-a-review link, Maps link or g.page short link).
export function googleUrlOk(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:") return false;
    return /(^|\.)google\.[a-z.]+$/.test(x.hostname) || ["g.page", "maps.app.goo.gl", "goo.gl", "g.co"].includes(x.hostname);
  } catch { return false; }
}
export const writeReviewUrl = (placeId) => `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`;

// Nigerian numbers → 234XXXXXXXXXX (for wa.me and SMS).
export function intlPhone(p) {
  const d = String(p ?? "").replace(/\D/g, "");
  if (/^0[789]\d{9}$/.test(d)) return `234${d.slice(1)}`;
  if (/^234[789]\d{9}$/.test(d)) return d;
  if (/^[789]\d{9}$/.test(d)) return `234${d}`;
  return /^\d{8,15}$/.test(d) && !d.startsWith("0") ? d : null;
}

export function askMessage(business, name, link) {
  return `Hi${name ? ` ${name.split(" ")[0]}` : ""}, thank you for choosing ${business}! Could you take 30 seconds to rate us? ${link}`;
}

// ---- Google Maps listing check ----
const FIELDS = ["places.id", "places.displayName", "places.formattedAddress", "places.nationalPhoneNumber", "places.websiteUri", "places.rating",
  "places.userRatingCount", "places.regularOpeningHours", "places.photos", "places.businessStatus", "places.googleMapsUri", "places.primaryTypeDisplayName"].join(",");

export async function mapsCheck(ctx, query) {
  const key = ctx.cfg?.google?.placesKey;
  if (!key) return { configured: false };
  const f = ctx.placesFetch ?? fetch;
  const res = await f("https://places.googleapis.com/v1/places:searchText", {
    method: "POST", signal: AbortSignal.timeout(15000),
    headers: { "content-type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": FIELDS },
    body: JSON.stringify({ textQuery: String(query).slice(0, 200), regionCode: "NG", languageCode: "en", pageSize: 3 }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`Google Maps: ${j.error?.message ?? res.status}`), { statusCode: 502 });
  const found = (j.places ?? []).map(describe);
  return { configured: true, at: new Date().toISOString(), query, found };
}

export function describe(p) {
  const photos = p.photos?.length ?? 0, reviews = p.userRatingCount ?? 0, rating = p.rating ?? null;
  const fixes = [];
  if (p.businessStatus && p.businessStatus !== "OPERATIONAL") fixes.push(`Google shows it as ${p.businessStatus === "CLOSED_PERMANENTLY" ? "permanently closed" : "temporarily closed"} — fix this first`);
  if (!p.nationalPhoneNumber) fixes.push("No phone number — customers can't tap to call");
  if (!p.websiteUri) fixes.push("No website — add one (or a free Royalman one-page site)");
  if (!p.regularOpeningHours) fixes.push("No opening hours — people skip places that might be closed");
  if (photos < 5) fixes.push(`${photos ? `Only ${photos}` : "No"} photo${photos === 1 ? "" : "s"} — add at least 5 (shop front, inside, products, team)`);
  if (reviews < 10) fixes.push(`${reviews ? `Only ${reviews}` : "No"} review${reviews === 1 ? "" : "s"} — ask customers with the review collector`);
  else if (rating != null && rating < 4) fixes.push(`Rating ${rating} — under 4 stars puts many people off; ask happy customers and answer complaints`);
  const score = Math.max(0, 100 - fixes.length * 15);
  return {
    placeId: p.id, name: p.displayName?.text ?? "", type: p.primaryTypeDisplayName?.text ?? null, address: p.formattedAddress ?? null,
    phone: p.nationalPhoneNumber ?? null, website: p.websiteUri ?? null, rating, reviews, photos, hours: Boolean(p.regularOpeningHours),
    status: p.businessStatus ?? null, mapsUrl: p.googleMapsUri ?? null, reviewUrl: p.id ? writeReviewUrl(p.id) : null, score, fixes,
  };
}

// Numbers for one review page (last 30 days, and all time).
export async function pageStats(db, pageId) {
  const { rows: [s] } = await db.query(`SELECT
      count(*) FILTER (WHERE channel <> 'link' AND created_at > now() - interval '30 days')::int AS asked30,
      count(opened_at) FILTER (WHERE created_at > now() - interval '30 days')::int AS opened30,
      count(rating) FILTER (WHERE responded_at > now() - interval '30 days')::int AS rated30,
      round(avg(rating) FILTER (WHERE responded_at > now() - interval '30 days'), 1)::float AS avg30,
      count(google_at) FILTER (WHERE google_at > now() - interval '30 days')::int AS google30,
      count(google_at)::int AS google_all, count(rating)::int AS rated_all
    FROM review_requests WHERE page_id = $1`, [pageId]);
  return s;
}
