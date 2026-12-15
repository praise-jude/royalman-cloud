// Marketing cards: post them to Facebook (a Page) and LinkedIn (a profile) by themselves at set times, and keep the
// WhatsApp / TikTok posts (done by hand on the phone) in the same list so the next card is always the one not yet used.
//
// Rotation: for each platform the next card is the one posted the fewest times there, taking a different brand from the
// last post when it can, then the one not posted for the longest. One try for each scheduled time (a failed try is
// reported to the owner, never retried in a loop). Money and tokens are not involved; the tokens are sealed.

import crypto from "node:crypto";

export const PLATFORMS = { facebook: { auto: true, name: "Facebook" }, linkedin: { auto: true, name: "LinkedIn" }, x: { auto: true, name: "X" }, whatsapp: { auto: false, name: "WhatsApp" }, tiktok: { auto: false, name: "TikTok" } };
const GRAPH = "https://graph.facebook.com/v21.0";
const WINDOW_MIN = 180; // a scheduled time is still posted up to 3 hours late (the server may have been restarting), never later

const DEFAULTS = {
  facebook: { enabled: false, times: ["09:00", "17:00"], brands: ["royalman", "inventra"] },
  linkedin: { enabled: false, times: ["10:00"], brands: ["royalman", "inventra"] },
  x: { enabled: false, times: ["12:00"], brands: ["royalman", "inventra"] },
};

export async function marketingSettings(db) {
  const v = (await db.query("SELECT value FROM settings WHERE key = 'marketing'")).rows[0]?.value ?? {};
  return { facebook: { ...DEFAULTS.facebook, ...(v.facebook ?? {}) }, linkedin: { ...DEFAULTS.linkedin, ...(v.linkedin ?? {}) }, x: { ...DEFAULTS.x, ...(v.x ?? {}) } };
}

// "2026-12-15" and "13:05" in Lagos
export function lagosNow(d = new Date()) {
  const s = d.toLocaleString("sv-SE", { timeZone: "Africa/Lagos" });
  return { date: s.slice(0, 10), hm: s.slice(11, 16) };
}
const minutes = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

// When the next automatic post is ("today 17:00" / "tomorrow 09:00"), or null.
export function nextSlot(times, now = lagosNow()) {
  if (!times?.length) return null;
  const sorted = [...times].sort();
  const later = sorted.find((t) => minutes(t) > minutes(now.hm));
  return later ? `today ${later}` : `tomorrow ${sorted[0]}`;
}

export async function nextCard(db, platform, brands = null) {
  const { rows: [last] } = await db.query("SELECT c.brand FROM marketing_posts p JOIN marketing_cards c ON c.id = p.card_id WHERE p.platform = $1 AND p.status = 'posted' ORDER BY p.at DESC LIMIT 1", [platform]);
  const { rows: [c] } = await db.query(`SELECT c.id, c.brand, c.title, c.caption, c.position, COALESCE(s.n, 0) AS posted FROM marketing_cards c
    LEFT JOIN LATERAL (SELECT count(*)::int AS n, max(at) AS last FROM marketing_posts p WHERE p.card_id = c.id AND p.platform = $1 AND p.status = 'posted') s ON true
    WHERE c.active AND ($2::text[] IS NULL OR c.brand = ANY($2)) AND (NOT $4 OR c.auto)
    ORDER BY COALESCE(s.n, 0), (c.brand = $3), s.last NULLS FIRST, c.position, c.created_at LIMIT 1`,
  [platform, brands, last?.brand ?? "", PLATFORMS[platform].auto]);
  return c ?? null;
}

// ---- X (Twitter): the four keys of the app (API key and secret, access token and secret) sign each request (OAuth 1.0a).
// They never expire, so the connection has no end date. The keys are kept together, sealed, in token_enc as JSON.
const pct = (s) => encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export function oauth1Header(method, url, keys, { nonce = crypto.randomBytes(12).toString("hex"), timestamp = String(Math.floor(Date.now() / 1000)) } = {}) {
  const u = new URL(url);
  const oauth = { oauth_consumer_key: keys.ck, oauth_nonce: nonce, oauth_signature_method: "HMAC-SHA1", oauth_timestamp: timestamp, oauth_token: keys.at, oauth_version: "1.0" };
  // JSON and multipart bodies are not part of the signature; only the query and the oauth fields are
  const all = [...[...u.searchParams.entries()].map(([k, v]) => [pct(k), pct(v)]), ...Object.entries(oauth).map(([k, v]) => [pct(k), pct(v)])].sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
  const base = [method.toUpperCase(), pct(`${u.origin}${u.pathname}`), pct(all.map(([k, v]) => `${k}=${v}`).join("&"))].join("&");
  oauth.oauth_signature = crypto.createHmac("sha1", `${pct(keys.cs)}&${pct(keys.ats)}`).update(base).digest("base64");
  return "OAuth " + Object.entries(oauth).map(([k, v]) => `${pct(k)}="${pct(v)}"`).join(", ");
}
const X_API = "https://api.x.com/2";
// 280 characters, cut at a word end. The first paragraph is used when it already fits.
export function tweetText(caption) {
  const clean = String(caption ?? "").replace(/\r/g, "").trim();
  const first = clean.split(/\n\s*\n/)[0].trim();
  const t = first.length >= 40 && first.length <= 280 ? first : clean;
  if (t.length <= 280) return t;
  const cut = t.slice(0, 276), sp = cut.lastIndexOf(" ");
  return `${(sp > 200 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}
const xKeys = async (ctx, acct) => JSON.parse(await ctx.sealer.open(acct.token_enc));
async function xCall(ctx, method, url, keys, init = {}) {
  const r = await fetcher(ctx)(url, { method, ...init, headers: { ...(init.headers ?? {}), authorization: oauth1Header(method, url, keys) }, signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => ({}));
  return { r, j };
}
const xFail = (what, r, j) => { throw new Error(`${what} said: ${(j?.detail ?? j?.errors?.[0]?.message ?? j?.title ?? j?.error ?? `error ${r.status}`).toString().slice(0, 300)}`); };

async function postX(ctx, acct, keys, card) {
  const fd = new FormData();
  fd.set("media", new Blob([card.image], { type: card.mime }), `card.${ext(card.mime)}`);
  fd.set("media_category", "tweet_image");
  fd.set("media_type", card.mime);
  const up = await xCall(ctx, "POST", `${X_API}/media/upload`, keys, { body: fd });
  const mediaId = up.j?.data?.id ?? up.j?.id ?? up.j?.media_id_string;
  if (!up.r.ok || !mediaId) xFail("X (picture upload)", up.r, up.j);
  const tw = await xCall(ctx, "POST", `${X_API}/tweets`, keys, { headers: { "content-type": "application/json" }, body: JSON.stringify({ text: tweetText(card.caption), media: { media_ids: [String(mediaId)] } }) });
  if (!tw.r.ok || !tw.j?.data?.id) xFail("X", tw.r, tw.j);
  return String(tw.j.data.id);
}

const fetcher = (ctx) => ctx.marketingFetch ?? fetch;
const fail = (what, r, j) => { throw new Error(`${what} said: ${(j?.error?.message ?? j?.message ?? j?.error_description ?? `error ${r.status}`).toString().slice(0, 300)}`); };

// Checks a token and returns who it belongs to: {id, name}. Used when connecting an account.
export async function verifyAccount(ctx, platform, token, accountId) {
  const f = fetcher(ctx);
  if (platform === "x") { // `token` is the four keys as JSON
    const keys = JSON.parse(token);
    const { r, j } = await xCall(ctx, "GET", `${X_API}/users/me`, keys);
    if (!r.ok || !j?.data?.id) xFail("X", r, j);
    return { id: String(j.data.id), name: `@${j.data.username ?? ""}`.replace(/^@$/, j.data.name ?? "") };
  }
  if (platform === "facebook") {
    if (!accountId) throw new Error("Type the Facebook Page ID.");
    const r = await f(`${GRAPH}/${encodeURIComponent(accountId)}?fields=id,name&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) fail("Facebook", r, j);
    return { id: String(j.id), name: j.name ?? "" };
  }
  const r = await f("https://api.linkedin.com/v2/userinfo", { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.sub) fail("LinkedIn", r, j);
  return { id: String(j.sub), name: j.name ?? "" };
}

// LinkedIn reads these characters as formatting, so they are escaped (# is left alone so hashtags still work).
const liText = (s) => s.replace(/([\\|{}@[\]()<>*_~])/g, "\\$1").slice(0, 3000);
const ext = (mime) => (mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png");

async function postFacebook(ctx, acct, token, card) {
  const fd = new FormData();
  fd.set("source", new Blob([card.image], { type: card.mime }), `card.${ext(card.mime)}`);
  fd.set("caption", card.caption);
  fd.set("access_token", token);
  const r = await fetcher(ctx)(`${GRAPH}/${encodeURIComponent(acct.account_id)}/photos`, { method: "POST", body: fd, signal: AbortSignal.timeout(90000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) fail("Facebook", r, j);
  return String(j.post_id ?? j.id ?? "");
}

// LinkedIn switches old API versions off about a year after they appear. The newest ones are tried first (last month, then
// back a year) and the one that works is remembered, so this keeps working without anyone changing a number.
export function linkedInVersions(now = new Date()) {
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1 - i, 1));
    return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}
const versionOff = (j) => /version/i.test(String(j?.message ?? j?.error ?? "")) && /(not active|invalid|unsupported|not found)/i.test(String(j?.message ?? j?.error ?? ""));

async function postLinkedIn(ctx, acct, token, card) {
  const f = fetcher(ctx), owner = `urn:li:person:${acct.account_id}`;
  const headers = (v) => ({ authorization: `Bearer ${token}`, "linkedin-version": v, "x-restli-protocol-version": "2.0.0", "content-type": "application/json" });
  // step 1 also finds the working version (nothing is posted yet, so trying again is safe)
  let version, j1;
  for (const v of ctx.liVersion ? [ctx.liVersion, ...linkedInVersions()] : linkedInVersions()) {
    const r1 = await f("https://api.linkedin.com/rest/images?action=initializeUpload", { method: "POST", headers: headers(v), body: JSON.stringify({ initializeUploadRequest: { owner } }), signal: AbortSignal.timeout(30000) });
    j1 = await r1.json().catch(() => ({}));
    if (r1.ok && j1.value?.uploadUrl) { version = v; ctx.liVersion = v; break; }
    if (!versionOff(j1)) fail("LinkedIn", r1, j1);
  }
  if (!version) throw new Error("LinkedIn said: none of its recent API versions is active. Tell your developer.");
  const r2 = await f(j1.value.uploadUrl, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" }, body: card.image, signal: AbortSignal.timeout(90000) });
  if (!r2.ok) fail("LinkedIn (picture upload)", r2, {});
  const r3 = await f("https://api.linkedin.com/rest/posts", { method: "POST", headers: headers(version), signal: AbortSignal.timeout(30000), body: JSON.stringify({
    author: owner, commentary: liText(card.caption), visibility: "PUBLIC", lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false,
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    content: { media: { id: j1.value.image, altText: card.title.slice(0, 120) } } }) });
  if (!r3.ok) fail("LinkedIn", r3, await r3.json().catch(() => ({})));
  return r3.headers.get("x-restli-id") ?? "";
}

async function tellOwner(ctx, subject, body) {
  await ctx.db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('marketing', $1, $2, 'staff')", [subject, body]).catch(() => {});
}

// Posts one card to Facebook or LinkedIn now. `slot` ("2026-12-15 09:00") makes a scheduled try happen only once.
// Returns {ok, error?, skipped?}.
export async function postNow(ctx, platform, cardId, { slot = null } = {}) {
  const { db } = ctx;
  if (!PLATFORMS[platform]?.auto) throw new Error("This one is posted by hand.");
  const { rows: [acct] } = await db.query("SELECT * FROM marketing_accounts WHERE platform = $1", [platform]);
  if (!acct) throw new Error(`${PLATFORMS[platform].name} isn't connected yet.`);
  const { rows: [card] } = await db.query("SELECT id, title, caption, image, mime FROM marketing_cards WHERE id = $1", [cardId]);
  if (!card) throw new Error("Card not found.");
  const { rows: [row] } = await db.query("INSERT INTO marketing_posts (card_id, platform, how, status, slot) VALUES ($1, $2, $3, 'posting', $4) ON CONFLICT DO NOTHING RETURNING id",
    [cardId, platform, slot ? "auto" : "manual", slot]);
  if (!row) return { ok: false, skipped: true };
  try {
    if (acct.expires_at && new Date(acct.expires_at) < new Date()) throw new Error(`The ${PLATFORMS[platform].name} connection has expired. Connect it again.`);
    const token = await ctx.sealer.open(acct.token_enc);
    const id = platform === "x" ? await postX(ctx, acct, JSON.parse(token), card)
      : platform === "facebook" ? await postFacebook(ctx, acct, token, card) : await postLinkedIn(ctx, acct, token, card);
    await db.query("UPDATE marketing_posts SET status = 'posted', external_id = $2, at = now() WHERE id = $1", [row.id, id]);
    return { ok: true, id };
  } catch (e) {
    const error = String(e.message).slice(0, 300);
    await db.query("UPDATE marketing_posts SET status = 'failed', error = $2, at = now() WHERE id = $1", [row.id, error]);
    await tellOwner(ctx, `${PLATFORMS[platform].name} post didn't go out`, `${card.title}: ${error}. Open Admin → Marketing.`);
    return { ok: false, error };
  }
}

// WhatsApp / TikTok: the owner posted it by hand on the phone.
export async function markPosted(db, platform, cardId) {
  const { rowCount } = await db.query("INSERT INTO marketing_posts (card_id, platform, how, status) SELECT id, $1, 'manual', 'posted' FROM marketing_cards WHERE id = $2", [platform, cardId]);
  if (!rowCount) throw new Error("Card not found.");
}

// Runs every minute with the other checks. For each connected, switched-on platform: any scheduled time that has
// passed today (up to 3 hours ago) and has not been tried yet gets the next card. At most one post per platform a minute.
export function createMarketingCheck(ctx) {
  return async () => {
    const s = await marketingSettings(ctx.db), now = lagosNow();
    for (const platform of ["facebook", "linkedin", "x"]) {
      const cfg = s[platform];
      if (!cfg.enabled) continue;
      const { rows: [acct] } = await ctx.db.query("SELECT 1 FROM marketing_accounts WHERE platform = $1", [platform]);
      if (!acct) continue;
      for (const t of [...cfg.times].sort()) {
        const late = minutes(now.hm) - minutes(t);
        if (late < 0 || late > WINDOW_MIN) continue;
        const slot = `${now.date} ${t}`;
        const { rowCount } = await ctx.db.query("SELECT 1 FROM marketing_posts WHERE platform = $1 AND slot = $2", [platform, slot]);
        if (rowCount) continue;
        const card = await nextCard(ctx.db, platform, cfg.brands);
        if (!card) break;
        await postNow(ctx, platform, card.id, { slot }).catch(() => {});
        break;
      }
    }
    return []; // nothing for the Control Center to approve
  };
}
