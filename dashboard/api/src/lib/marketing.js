// Marketing cards: post them to Facebook (a Page) and LinkedIn (a profile) by themselves at set times, and keep the
// WhatsApp / TikTok posts (done by hand on the phone) in the same list so the next card is always the one not yet used.
//
// Rotation: for each platform the next card is the one posted the fewest times there, taking a different brand from the
// last post when it can, then the one not posted for the longest. One try for each scheduled time (a failed try is
// reported to the owner, never retried in a loop). Money and tokens are not involved; the tokens are sealed.

import crypto from "node:crypto";

export const PLATFORMS = { facebook: { auto: true, name: "Facebook" }, linkedin: { auto: true, name: "LinkedIn" }, x: { auto: true, name: "X" }, telegram: { auto: true, name: "Telegram" }, threads: { auto: true, name: "Threads" }, discord: { auto: true, name: "Discord" }, whatsapp: { auto: false, name: "WhatsApp" }, tiktok: { auto: false, name: "TikTok" } };
const GRAPH = "https://graph.facebook.com/v21.0";
const WINDOW_MIN = 180; // a scheduled time is still posted up to 3 hours late (the server may have been restarting), never later

const DEFAULTS = {
  facebook: { enabled: false, times: ["09:00", "17:00"], brands: ["royalman", "inventra"] },
  linkedin: { enabled: false, times: ["10:00"], brands: ["royalman", "inventra"] },
  x: { enabled: false, times: ["12:00"], brands: ["royalman", "inventra"] },
  telegram: { enabled: false, times: ["11:00", "19:00"], brands: ["royalman", "inventra"] },
  threads: { enabled: false, times: ["13:00"], brands: ["royalman", "inventra"] },
  discord: { enabled: false, times: ["10:00", "18:00"], brands: ["royalman", "inventra"] },
  // WhatsApp Status and TikTok can't be posted by software (no official way; unofficial tools get numbers banned), so
  // at these times the next card is sent to the owner on Telegram, ready to share from the phone in a few taps.
  whatsapp: { enabled: true, times: ["08:00"] },
  tiktok: { enabled: true, times: ["19:00"] },
};
export const REMINDED = ["whatsapp", "tiktok"];
const THREADS = "https://graph.threads.net/v1.0";

export async function marketingSettings(db) {
  const v = (await db.query("SELECT value FROM settings WHERE key = 'marketing'")).rows[0]?.value ?? {};
  return { facebook: { ...DEFAULTS.facebook, ...(v.facebook ?? {}) }, linkedin: { ...DEFAULTS.linkedin, ...(v.linkedin ?? {}) }, x: { ...DEFAULTS.x, ...(v.x ?? {}) }, telegram: { ...DEFAULTS.telegram, ...(v.telegram ?? {}) }, threads: { ...DEFAULTS.threads, ...(v.threads ?? {}) }, discord: { ...DEFAULTS.discord, ...(v.discord ?? {}) },
    whatsapp: { ...DEFAULTS.whatsapp, ...(v.whatsapp ?? {}) }, tiktok: { ...DEFAULTS.tiktok, ...(v.tiktok ?? {}) } };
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

// Betting cards never go where the platform forbids promoting gambling. TikTok does: the owner's account was nearly
// suspended over Wealthora cards sent as TikTok reminders (1 Jan 2027). WhatsApp/TikTok reminders don't use the card's
// Autopilot tick, so this list is the guard: such a card is never offered, reminded, posted or recorded there.
export const BETTING_BRANDS = ["wealthora"];
const NO_BETTING = new Set(["tiktok"]);
export const bettingBlocked = (platform, brand) => NO_BETTING.has(platform) && BETTING_BRANDS.includes(String(brand ?? "").toLowerCase());
const BLOCKED_BRANDS = (platform) => (NO_BETTING.has(platform) ? BETTING_BRANDS : []);
const blockedMessage = (platform) => `Betting cards can't go to ${PLATFORMS[platform]?.name ?? platform}: it doesn't allow gambling promotion and can suspend the account.`;

export async function nextCard(db, platform, brands = null) {
  const { rows: [last] } = await db.query("SELECT c.brand FROM marketing_posts p JOIN marketing_cards c ON c.id = p.card_id WHERE p.platform = $1 AND p.status = 'posted' ORDER BY p.at DESC LIMIT 1", [platform]);
  const { rows: [c] } = await db.query(`SELECT c.id, c.brand, c.title, c.caption, c.position, COALESCE(s.n, 0) AS posted FROM marketing_cards c
    LEFT JOIN LATERAL (SELECT count(*)::int AS n, max(at) AS last FROM marketing_posts p WHERE p.card_id = c.id AND p.platform = $1 AND p.status = 'posted') s ON true
    WHERE c.active AND ($2::text[] IS NULL OR c.brand = ANY($2)) AND (NOT $4 OR c.auto) AND NOT (lower(c.brand) = ANY($5::text[]))
    ORDER BY COALESCE(s.n, 0), (c.brand = $3), s.last NULLS FIRST, c.position, c.created_at LIMIT 1`,
  [platform, brands, last?.brand ?? "", PLATFORMS[platform].auto, BLOCKED_BRANDS(platform)]);
  return c ?? null;
}

// ---- X (Twitter): OAuth 2.0 Authorization Code with PKCE, as a confidential (web app) client.
// The app's Client ID and Client Secret stay on the server (settings 'x_app', secret sealed, or X_CLIENT_ID / X_CLIENT_SECRET).
// The admin presses Connect X, X sends them back to the callback on the portal, and the access and refresh tokens are kept
// sealed in marketing_accounts. The access token lasts 2 hours; it is renewed when used and the new refresh token is saved.
const X_API = "https://api.x.com/2";
const X_AUTHORIZE = "https://x.com/i/oauth2/authorize";
const X_TOKEN = `${X_API}/oauth2/token`;
export const X_SCOPES = "tweet.read tweet.write users.read offline.access media";
export const xCallbackUrl = (cfg) => `${String(cfg.portalUrl || "").replace(/\/$/, "")}/api/hooks/x/callback`;
const b64url = (buf) => Buffer.from(buf).toString("base64url");

export async function xApp(ctx) {
  const v = (await ctx.db.query("SELECT value FROM settings WHERE key = 'x_app'")).rows[0]?.value;
  const clientId = v?.clientId || ctx.cfg.x?.clientId || "";
  const clientSecret = v?.secretEnc ? await ctx.sealer.open(v.secretEnc) : ctx.cfg.x?.clientSecret || "";
  return { clientId, clientSecret, configured: !!(clientId && clientSecret), source: v ? "admin" : clientId ? "server" : null };
}

// What X said, in plain words. "No credits" and "too many posts" get their own clear sentence.
const xFail = (what, r, j) => {
  const msg = String(j?.detail ?? j?.error_description ?? j?.errors?.[0]?.message ?? j?.message ?? j?.title ?? j?.error ?? `error ${r.status}`);
  if (r.status === 402 || /credit/i.test(`${j?.title} ${j?.detail} ${msg}`)) throw new Error(`${what} said this app has no API credits left (${msg.slice(0, 120)}). Add credits in the X developer console, then try again.`);
  if (r.status === 429) throw new Error(`${what} said too many requests. Wait a little and try again.`);
  throw new Error(`${what} said: ${msg.slice(0, 300)}`);
};

async function xToken(ctx, app, form) {
  const r = await fetcher(ctx)(X_TOKEN, { method: "POST", signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret}`).toString("base64")}` },
    body: new URLSearchParams({ client_id: app.clientId, ...form }).toString() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    if (form.grant_type === "refresh_token") throw new Error("The X connection has ended. Press Connect X again.");
    xFail("X", r, j);
  }
  return { access: j.access_token, refresh: j.refresh_token ?? form.refresh_token ?? "", exp: Date.now() + (Number(j.expires_in) || 7200) * 1000, scope: j.scope ?? "" };
}

// Admin pressed "Connect X": remember a one-time state and PKCE verifier, and give back X's sign-in address.
// Where to send the admin afterwards: the address they pressed Connect X on, if it belongs to our own domain.
export function xReturnTo(cfg, origin) {
  try {
    const o = new URL(String(origin)), portal = new URL(cfg.portalUrl);
    if (o.protocol === "https:" && (o.hostname === portal.hostname || o.hostname.endsWith(`.${portal.hostname}`))) return o.origin;
  } catch { /* not a usable address */ }
  return String(cfg.dashboardUrl || "").replace(/\/$/, "");
}
export async function xStart(ctx, userId, origin = "") {
  const app = await xApp(ctx);
  if (!app.configured) throw new Error("Save the X Client ID and Client Secret first.");
  await ctx.db.query("DELETE FROM marketing_oauth WHERE created_at < now() - interval '10 minutes'");
  const state = b64url(crypto.randomBytes(24)), verifier = b64url(crypto.randomBytes(48));
  await ctx.db.query("INSERT INTO marketing_oauth (state, user_id, verifier_enc, return_to) VALUES ($1, $2, $3, $4)", [state, userId ?? null, await ctx.sealer.seal(verifier), xReturnTo(ctx.cfg, origin)]);
  const q = new URLSearchParams({ response_type: "code", client_id: app.clientId, redirect_uri: xCallbackUrl(ctx.cfg), scope: X_SCOPES, state,
    code_challenge: b64url(crypto.createHash("sha256").update(verifier).digest()), code_challenge_method: "S256" });
  return `${X_AUTHORIZE}?${q.toString().replace(/\+/g, "%20")}`;
}

// X sent the browser back with ?code&state. The state must be one we made, unused and under 10 minutes old.
export async function xFinish(ctx, { code, state }) {
  const { rows: [st] } = await ctx.db.query("DELETE FROM marketing_oauth WHERE state = $1 AND created_at > now() - interval '10 minutes' RETURNING verifier_enc, return_to", [String(state ?? "")]);
  if (!st || !code) throw new Error("This connect link has expired or was already used. Press Connect X again.");
  try { return await xExchange(ctx, st, code); } catch (e) { e.returnTo = st.return_to; throw e; }
}
// The admin pressed Cancel on X: forget the attempt and say where to send them back.
export async function xAbort(ctx, state) {
  const { rows: [st] } = await ctx.db.query("DELETE FROM marketing_oauth WHERE state = $1 RETURNING return_to", [String(state ?? "")]);
  return st?.return_to ?? null;
}
async function xExchange(ctx, st, code) {
  const app = await xApp(ctx);
  if (!app.configured) throw new Error("The X Client ID and Client Secret are not saved.");
  const tok = await xToken(ctx, app, { grant_type: "authorization_code", code: String(code), redirect_uri: xCallbackUrl(ctx.cfg), code_verifier: await ctx.sealer.open(st.verifier_enc) });
  const me = await fetcher(ctx)(`${X_API}/users/me`, { headers: { authorization: `Bearer ${tok.access}` }, signal: AbortSignal.timeout(20000) });
  const j = await me.json().catch(() => ({}));
  if (!me.ok || !j?.data?.id) xFail("X", me, j);
  const name = j.data.username ? `@${j.data.username}` : j.data.name ?? "";
  await ctx.db.query(`INSERT INTO marketing_accounts (platform, token_enc, account_id, account_name, expires_at) VALUES ('x', $1, $2, $3, NULL)
    ON CONFLICT (platform) DO UPDATE SET token_enc = EXCLUDED.token_enc, account_id = EXCLUDED.account_id, account_name = EXCLUDED.account_name, expires_at = NULL, updated_at = now()`,
  [await ctx.sealer.seal(JSON.stringify(tok)), j.data.id, name]);
  return { name, returnTo: st.return_to };
}

// A working access token: the saved one, or a renewed one (the new refresh token is saved at once; one renewal at a time).
async function xAccess(ctx, acct) {
  let tok = JSON.parse(await ctx.sealer.open(acct.token_enc));
  if (tok.exp - 60000 > Date.now()) return tok.access;
  return (ctx.xRenewing ??= (async () => {
    const { rows: [fresh] } = await ctx.db.query("SELECT token_enc FROM marketing_accounts WHERE platform = 'x'");
    tok = JSON.parse(await ctx.sealer.open(fresh.token_enc));
    if (tok.exp - 60000 > Date.now()) return tok.access;
    if (!tok.refresh) throw new Error("The X connection has ended. Press Connect X again.");
    const app = await xApp(ctx);
    const next = await xToken(ctx, app, { grant_type: "refresh_token", refresh_token: tok.refresh });
    await ctx.db.query("UPDATE marketing_accounts SET token_enc = $1, updated_at = now() WHERE platform = 'x'", [await ctx.sealer.seal(JSON.stringify(next))]);
    return next.access;
  })().finally(() => { ctx.xRenewing = null; }));
}

// 280 characters, cut at a word end. The first paragraph is used when it already fits. When the caption has a link,
// the link always stays: the opening paragraphs that fit, the short "👇" line before the link, then the link.
const cutTo = (t, room) => {
  if (t.length <= room) return t;
  const cut = t.slice(0, room - 1), sp = cut.lastIndexOf(" ");
  return `${(sp > room * 0.7 ? cut.slice(0, sp) : cut).trimEnd()}…`;
};
export function tweetText(caption) {
  const clean = String(caption ?? "").replace(/\r/g, "").trim();
  const first = clean.split(/\n\s*\n/)[0].trim();
  const link = clean.match(/https?:\/\/\S+/)?.[0];
  if (link && !first.includes(link)) {
    if (clean.length <= 280) return clean;
    const paras = clean.slice(0, clean.indexOf(link)).trim().split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
    const cta = paras.length > 1 && paras.at(-1).length <= 40 ? paras.pop() : "";
    const tail = `${cta ? `\n\n${cta}` : ""}\n${cta ? "" : "\n"}${link}`;
    const room = 280 - tail.length;
    let body = cutTo(paras[0] ?? "", room);
    for (const p of paras.slice(1)) {
      const left = room - body.length - 2;
      if (p.length <= left) { body += `\n\n${p}`; continue; }
      if (left > 80) body += `\n\n${cutTo(p, left)}`;
      break;
    }
    return `${body}${tail}`;
  }
  const t = first.length >= 40 && first.length <= 280 ? first : clean;
  return cutTo(t, 280);
}

async function postX(ctx, acct, card) {
  const access = await xAccess(ctx, acct), f = fetcher(ctx), auth = { authorization: `Bearer ${access}` };
  const fd = new FormData();
  fd.set("media", new Blob([card.image], { type: card.mime }), `card.${ext(card.mime)}`);
  fd.set("media_category", "tweet_image");
  const up = await f(`${X_API}/media/upload`, { method: "POST", headers: auth, body: fd, signal: AbortSignal.timeout(60000) });
  const uj = await up.json().catch(() => ({}));
  const mediaId = uj?.data?.id;
  if (!up.ok || !mediaId) xFail("X (picture upload)", up, uj);
  const tw = await f(`${X_API}/tweets`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, signal: AbortSignal.timeout(30000),
    body: JSON.stringify({ text: tweetText(card.caption), media: { media_ids: [String(mediaId)] } }) });
  const tj = await tw.json().catch(() => ({}));
  if (!tw.ok || !tj?.data?.id) xFail("X", tw, tj);
  return String(tj.data.id);
}

// ---- Telegram: the bot posts to a channel it administers. The bot token is the only secret.
async function tgCall(ctx, token, method, fields, file = null) {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const init = { method: "POST", signal: AbortSignal.timeout(60000) };
  if (file) { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.set(k, String(v)); fd.set(file.name, file.blob, file.filename); init.body = fd; }
  else { init.headers = { "content-type": "application/json" }; init.body = JSON.stringify(fields); }
  const r = await fetcher(ctx)(url, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error(`Telegram said: ${String(j.description ?? `error ${r.status}`).slice(0, 300)}`);
  return j.result;
}
async function postTelegram(ctx, acct, token, card) {
  const blob = new Blob([card.image], { type: card.mime }), filename = `card.${ext(card.mime)}`;
  const text = String(card.caption ?? "").trim();
  // a picture's caption holds 1024 characters; a longer text goes in a message right under the picture
  const short = text.length <= 1024;
  const sent = await tgCall(ctx, token, "sendPhoto", { chat_id: acct.account_id, ...(short && text ? { caption: text } : {}) }, { name: "photo", blob, filename });
  if (!short) await tgCall(ctx, token, "sendMessage", { chat_id: acct.account_id, text: text.slice(0, 4000), link_preview_options: { is_disabled: true } });
  return String(sent.message_id ?? "");
}

// ---- Discord: a channel's webhook address (Channel settings → Integrations → Webhooks) is the only secret; whoever
// has it can post in that channel, so it's kept sealed like the other keys. The picture goes with the write-up
// (Discord allows 2,000 characters a message; a longer write-up follows in more messages). Nobody is pinged
// (@everyone in a card does nothing) and the link preview is left off, so the card's picture is what shows.
export const DISCORD_HOOK = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/(\d+)\/([\w-]+)$/;
const NO_PINGS = { parse: [] }, NO_PREVIEW = 4; // message flag SUPPRESS_EMBEDS
async function discordCall(ctx, hook, body) {
  const r = await fetcher(ctx)(`${hook}?wait=true`, { method: "POST", body, signal: AbortSignal.timeout(60000), ...(typeof body === "string" ? { headers: { "content-type": "application/json" } } : {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) fail("Discord", r, j);
  return j;
}
async function postDiscord(ctx, token, card) {
  const hook = token.trim().split("?")[0];
  const text = String(card.caption ?? "").trim();
  const parts = [];
  for (let rest = text; rest; ) {
    if (rest.length <= 2000) { parts.push(rest); break; }
    const cut = Math.max(rest.lastIndexOf("\n", 2000), rest.lastIndexOf(" ", 2000));
    parts.push(rest.slice(0, cut > 1000 ? cut : 2000).trim()); rest = rest.slice(cut > 1000 ? cut : 2000).trim();
  }
  const fd = new FormData();
  fd.set("payload_json", JSON.stringify({ content: parts[0] ?? "", allowed_mentions: NO_PINGS, flags: NO_PREVIEW }));
  fd.set("files[0]", new Blob([card.image], { type: card.mime }), `card.${ext(card.mime)}`);
  const sent = await discordCall(ctx, hook, fd);
  for (const more of parts.slice(1, 3)) await discordCall(ctx, hook, JSON.stringify({ content: more, allowed_mentions: NO_PINGS, flags: NO_PREVIEW }));
  return String(sent.id ?? "");
}

// Threads takes the picture from a web address, so the card's image is served at a public link (portal/routes.js), then
// published in two steps: make the post (a "container"), wait until Threads has the picture, publish it. Text up to 500.
export const cardImageUrl = (cfg, id) => `${String(cfg?.portalUrl ?? "").replace(/\/$/, "")}/api/public/marketing-card/${id}`;
async function postThreads(ctx, acct, token, card) {
  const f = fetcher(ctx), q = (o) => new URLSearchParams({ ...o, access_token: token }).toString();
  const call = async (url, method = "POST") => { const r = await f(url, { method, signal: AbortSignal.timeout(30000) }); const j = await r.json().catch(() => ({})); if (!r.ok || j.error) fail("Threads", r, j); return j; };
  const text = String(card.caption ?? "").trim().slice(0, 500);
  const made = await call(`${THREADS}/${acct.account_id}/threads?${q({ media_type: "IMAGE", image_url: cardImageUrl(ctx.cfg, card.id), ...(text ? { text } : {}) })}`);
  for (let i = 0; i < 10; i++) { // usually ready in a few seconds; Threads asks to wait before publishing
    const st = await call(`${THREADS}/${made.id}?${q({ fields: "status,error_message" })}`, "GET").catch(() => ({}));
    if (st.status === "FINISHED") break;
    if (st.status === "ERROR" || st.status === "EXPIRED") throw new Error(`Threads said: ${st.error_message ?? "the picture couldn't be read"}`);
    await new Promise((r) => setTimeout(r, ctx.cfg?.env === "test" ? 0 : 3000));
  }
  const pub = await call(`${THREADS}/${acct.account_id}/threads_publish?${q({ creation_id: made.id })}`);
  return String(pub.id ?? "");
}

// A Threads key lasts 60 days. Once a week (and only if it's at least a day old) it is swapped for a fresh one, so the
// autopilot never runs out.
async function renewThreads(ctx) {
  const { rows: [a] } = await ctx.db.query("SELECT token_enc, updated_at FROM marketing_accounts WHERE platform = 'threads' AND updated_at < now() - interval '7 days'");
  if (!a) return;
  const old = await ctx.sealer.open(a.token_enc);
  const r = await fetcher(ctx)(`https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=${encodeURIComponent(old)}`, { signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) { await ctx.db.query("UPDATE marketing_accounts SET updated_at = now() - interval '6 days' WHERE platform = 'threads'"); return; } // try again tomorrow
  await ctx.db.query("UPDATE marketing_accounts SET token_enc = $1, expires_at = now() + make_interval(secs => $2), updated_at = now() WHERE platform = 'threads'",
    [await ctx.sealer.seal(j.access_token), Number(j.expires_in) || 60 * 86400]);
}

const fetcher = (ctx) => ctx.marketingFetch ?? fetch;
const fail = (what, r, j) => { throw new Error(`${what} said: ${(j?.error?.message ?? j?.message ?? j?.error_description ?? `error ${r.status}`).toString().slice(0, 300)}`); };

// Checks a token and returns who it belongs to: {id, name}. Used when connecting an account.
export async function verifyAccount(ctx, platform, token, accountId) {
  const f = fetcher(ctx);
  if (platform === "telegram") { // the bot's token and the channel (@name or number); the bot has to be an admin of the channel
    if (!accountId) throw new Error("Type the channel, like @royalmancloud.");
    const chat = await tgCall(ctx, token, "getChat", { chat_id: accountId.startsWith("@") || /^-?\d+$/.test(accountId) ? accountId : `@${accountId}` });
    const me = await tgCall(ctx, token, "getMe", {});
    const m = await tgCall(ctx, token, "getChatMember", { chat_id: chat.id, user_id: me.id });
    if (!["administrator", "creator"].includes(m.status) || m.can_post_messages === false) throw new Error(`Add @${me.username} to the channel as an administrator who can post messages.`);
    return { id: String(chat.id), name: chat.title ?? chat.username ?? "" };
  }
  if (platform === "discord") { // the webhook address itself; asking Discord about it shows it works and names it
    const hook = token.trim().split("?")[0];
    if (!DISCORD_HOOK.test(hook)) throw new Error("That isn't a Discord webhook address. In the channel: Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL.");
    const r = await f(hook, { signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.id) fail("Discord", r, j);
    return { id: String(j.channel_id ?? j.id), name: j.name ? `webhook "${j.name}"` : "" };
  }
  if (platform === "threads") {
    const r = await f(`${THREADS}/me?fields=id,username&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error || !j.id) fail("Threads", r, j);
    return { id: String(j.id), name: j.username ? `@${j.username}` : "" };
  }
  if (platform === "facebook") {
    if (!accountId) throw new Error("Type the Facebook Page ID.");
    const r = await f(`${GRAPH}/${encodeURIComponent(accountId)}?fields=id,name&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) fail("Facebook", r, j);
    // A key from the Graph API Explorer runs out within hours unless it's made permanent (step 2 on the page). Facebook
    // says when it ends; refuse one that ends within 30 days, and a person's key instead of the Page's.
    const d = await f(`${GRAPH}/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(20000) })
      .then((x) => x.json()).then((x) => x?.data ?? null).catch(() => null);
    if (d?.type && d.type !== "PAGE") throw new Error("That's a personal key, not the Page's. In the Graph API Explorer ask for me/accounts and copy the access_token shown next to your Page.");
    const ends = Number(d?.expires_at) || 0;
    if (ends && ends * 1000 < Date.now() + 30 * 86400000) throw new Error(`That key stops working on ${new Date(ends * 1000).toUTCString().slice(0, 22)}. Make it permanent first (step 2), then paste the Page key from me/accounts.`);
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

// Connected platforms whose latest post failed: {facebook: {error, at}}. Shown in Admin → Marketing and by maintenance,
// so a broken connection can't hide behind "Posting by itself".
export async function brokenPlatforms(db) {
  const { rows } = await db.query(`SELECT DISTINCT ON (p.platform) p.platform, p.status, p.error, p.at FROM marketing_posts p
    JOIN marketing_accounts a ON a.platform = p.platform WHERE p.status <> 'posting' AND p.at > a.updated_at ORDER BY p.platform, p.at DESC`).catch(() => ({ rows: [] }));
  return Object.fromEntries(rows.filter((r) => r.status === "failed").map((r) => [r.platform, { error: r.error, at: r.at }]));
}

// Posts one card to Facebook or LinkedIn now. `slot` ("2026-12-15 09:00") makes a scheduled try happen only once.
// Returns {ok, error?, skipped?}.
// Our own links in a post get ?via=<platform>-<post title> (e.g. ?via=fb-lagos-vps-offer), so the admin funnel shows
// which posts bring visitors who sign up and buy (portal/visits.js). Only royalmancloud.com and www.royalmancloud.com
// (the storefront, where the visit counter runs); a link that already says where it came from is left alone.
const VIA = { facebook: "fb", linkedin: "li", x: "x", telegram: "tg", threads: "th", discord: "dc", whatsapp: "wa", tiktok: "tt" };
export function tagLinks(text, platform, title) {
  const slug = `${VIA[platform] ?? platform}-${String(title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`.slice(0, 50).replace(/-+$/, "");
  return String(text ?? "").replace(/https:\/\/(?:www\.)?royalmancloud\.com(?:\/[^\s]*)?/g, (m) => {
    const [, link, tail] = m.match(/^(.*?)([.,!?;:)\]]*)$/);
    if (/[?&](via|utm_source)=/.test(link)) return m;
    const [base, hash] = [link.split("#")[0], link.includes("#") ? link.slice(link.indexOf("#")) : ""];
    return `${base}${base.includes("?") ? "&" : "?"}via=${slug}${hash}${tail}`;
  });
}

export async function postNow(ctx, platform, cardId, { slot = null } = {}) {
  const { db } = ctx;
  if (!PLATFORMS[platform]?.auto) throw new Error("This one is posted by hand.");
  const { rows: [acct] } = await db.query("SELECT * FROM marketing_accounts WHERE platform = $1", [platform]);
  if (!acct) throw new Error(`${PLATFORMS[platform].name} isn't connected yet.`);
  const { rows: [card] } = await db.query("SELECT id, brand, title, caption, image, mime FROM marketing_cards WHERE id = $1", [cardId]);
  if (!card) throw new Error("Card not found.");
  if (bettingBlocked(platform, card.brand)) throw new Error(blockedMessage(platform));
  card.caption = tagLinks(card.caption, platform, card.title);
  const { rows: [row] } = await db.query("INSERT INTO marketing_posts (card_id, platform, how, status, slot) VALUES ($1, $2, $3, 'posting', $4) ON CONFLICT DO NOTHING RETURNING id",
    [cardId, platform, slot ? "auto" : "manual", slot]);
  if (!row) return { ok: false, skipped: true };
  try {
    if (acct.expires_at && new Date(acct.expires_at) < new Date()) throw new Error(`The ${PLATFORMS[platform].name} connection has expired. Connect it again.`);
    const token = platform === "x" ? "" : await ctx.sealer.open(acct.token_enc);
    const id = platform === "x" ? await postX(ctx, acct, card)
      : platform === "telegram" ? await postTelegram(ctx, acct, token, card)
      : platform === "threads" ? await postThreads(ctx, acct, token, card)
      : platform === "discord" ? await postDiscord(ctx, token, card)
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

// WhatsApp Status / TikTok reminder: the next card goes to the owner's Telegram (the alerts chat) as a picture with the
// steps, and its write-up in a message of its own (long-press → Copy). The card then counts as posted there, so the
// next reminder (and the box in Admin → Marketing) moves on to the next card.
const STEPS = {
  whatsapp: (t) => `📲 WhatsApp Status for today: ${t}\n\n1. Tap this picture, then Share → WhatsApp → My status.\n2. The write-up is in the next message: long-press it → Copy, and paste it as the caption.`,
  tiktok: (t) => `🎵 TikTok post for today: ${t}\n\n1. Tap this picture, then Save (it goes to your gallery).\n2. In TikTok tap + → Upload → pick the picture.\n3. The write-up is in the next message: long-press it → Copy, and paste it as the description.`,
};
export async function remindNow(ctx, platform, cardId, { slot = null } = {}) {
  const { db } = ctx, t = ctx.cfg?.telegram;
  if (!REMINDED.includes(platform)) throw new Error("No reminder for this one.");
  if (!t?.token || !t?.chatId) throw new Error("Telegram alerts aren't set up on the server (TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID).");
  const { rows: [card] } = await db.query("SELECT id, brand, title, caption, image, mime FROM marketing_cards WHERE id = $1", [cardId]);
  if (!card) throw new Error("Card not found.");
  if (bettingBlocked(platform, card.brand)) throw new Error(blockedMessage(platform));
  card.caption = tagLinks(card.caption, platform, card.title);
  const { rows: [row] } = await db.query("INSERT INTO marketing_posts (card_id, platform, how, status, slot) VALUES ($1, $2, $3, 'posting', $4) ON CONFLICT DO NOTHING RETURNING id",
    [cardId, platform, slot ? "auto" : "manual", slot]);
  if (!row) return { ok: false, skipped: true };
  try {
    const sent = await tgCall(ctx, t.token, "sendPhoto", { chat_id: t.chatId, caption: STEPS[platform](card.title).slice(0, 1024) },
      { name: "photo", blob: new Blob([card.image], { type: card.mime }), filename: `card.${ext(card.mime)}` });
    const text = String(card.caption ?? "").trim();
    if (text) await tgCall(ctx, t.token, "sendMessage", { chat_id: t.chatId, text: text.slice(0, 4000), link_preview_options: { is_disabled: true } });
    await db.query("UPDATE marketing_posts SET status = 'posted', external_id = $2, at = now() WHERE id = $1", [row.id, `reminder:${sent.message_id ?? ""}`]);
    return { ok: true };
  } catch (e) {
    const error = String(e.message).slice(0, 300);
    await db.query("UPDATE marketing_posts SET status = 'failed', error = $2, at = now() WHERE id = $1", [row.id, error]);
    await tellOwner(ctx, `${PLATFORMS[platform].name} reminder didn't go out`, `${card.title}: ${error}. Open Admin → Marketing.`);
    return { ok: false, error };
  }
}

// WhatsApp / TikTok: the owner posted it by hand on the phone.
export async function markPosted(db, platform, cardId) {
  const { rows: [c] } = await db.query("SELECT brand FROM marketing_cards WHERE id = $1", [cardId]);
  if (c && bettingBlocked(platform, c.brand)) throw new Error(blockedMessage(platform));
  const { rowCount } = await db.query("INSERT INTO marketing_posts (card_id, platform, how, status) SELECT id, $1, 'manual', 'posted' FROM marketing_cards WHERE id = $2", [platform, cardId]);
  if (!rowCount) throw new Error("Card not found.");
}

// Runs every minute with the other checks. For each connected, switched-on platform: any scheduled time that has
// passed today (up to 3 hours ago) and has not been tried yet gets the next card. At most one post per platform a minute.
export function createMarketingCheck(ctx) {
  return async () => {
    const s = await marketingSettings(ctx.db), now = lagosNow();
    await renewThreads(ctx).catch((e) => ctx.log?.warn?.({ err: e.message }, "threads key renewal"));
    for (const platform of ["facebook", "linkedin", "x", "telegram", "threads", "discord"]) {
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
    for (const platform of REMINDED) {
      const cfg = s[platform];
      if (!cfg.enabled || !ctx.cfg?.telegram?.token || !ctx.cfg?.telegram?.chatId) continue;
      for (const t of [...cfg.times].sort()) {
        const late = minutes(now.hm) - minutes(t);
        if (late < 0 || late > WINDOW_MIN) continue;
        const slot = `${now.date} ${t}`;
        const { rowCount } = await ctx.db.query("SELECT 1 FROM marketing_posts WHERE platform = $1 AND slot = $2", [platform, slot]);
        if (rowCount) continue;
        const card = await nextCard(ctx.db, platform);
        if (!card) break;
        await remindNow(ctx, platform, card.id, { slot }).catch(() => {});
        break;
      }
    }
    return []; // nothing for the Control Center to approve
  };
}
