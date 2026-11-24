// Anonymous visitor counting for the admin "Visitors & usage" page. The website posts one small beat per page
// and a heartbeat each minute while the tab is open. Nothing personal is stored: the visitor id is a hash of the
// day + IP + browser with a random salt that changes daily; bots are ignored.
import crypto from "node:crypto";

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|curl|wget|python|httpclient|monitor|uptime|facebookexternalhit|whatsapp/i;
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

// /account/anything → /account/* so personal pages and ids never end up in the stats.
export function cleanPath(p) {
  let path = String(p || "/").split(/[?#]/)[0].slice(0, 120) || "/";
  if (!path.startsWith("/")) path = "/";
  if (path.startsWith("/account")) return "/account/*";
  if (/^\/(order|invoice|pay|reset|verify)/.test(path)) return path.split("/").slice(0, 2).join("/") + "/*";
  return path.replace(/\/[0-9a-f-]{16,}(?=\/|$)/gi, "/:id");
}

export default async function visitRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  let salt = null;
  async function dailySalt(day) {
    if (salt?.day === day) return salt.value;
    const fresh = crypto.randomBytes(16).toString("hex");
    await db.query(
      `INSERT INTO settings (key, value) VALUES ('visit_salt', $1)
       ON CONFLICT (key) DO UPDATE SET value = CASE WHEN settings.value->>'day' = $2 THEN settings.value ELSE EXCLUDED.value END`,
      [JSON.stringify({ day, value: fresh }), day]);
    const { rows: [r] } = await db.query("SELECT value FROM settings WHERE key = 'visit_salt'");
    salt = { day, value: r.value.value };
    return salt.value;
  }

  app.post("/api/visit", { config: { public: true } }, async (req, reply) => {
    const ua = String(req.headers["user-agent"] || "");
    if (!ua || BOT.test(ua)) return reply.code(204).send();
    const ip = String(req.headers["cf-connecting-ip"] || req.ip || "");
    const r = await limiter.take(`visit:${ip}`, 120);
    if (!r.ok) return reply.code(204).send();
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const day = new Date().toISOString().slice(0, 10);
    const visitor = sha(`${day}|${ip}|${ua}|${await dailySalt(day)}`).slice(0, 32);
    const heartbeat = b.hb === true;
    const path = cleanPath(b.path);
    let referrer = null;
    try { const h = new URL(String(b.ref || "")).hostname.replace(/^www\./, ""); if (h && !h.endsWith("royalmancloud.com")) referrer = h.slice(0, 80); } catch { /* none */ }
    const country = String(req.headers["cf-ipcountry"] || "").slice(0, 2).toUpperCase() || null;
    let customerId = null;
    const token = req.cookies?.[cfg.portalCookieName];
    if (token && !heartbeat && !token.startsWith("mfa:")) {
      customerId = (await db.query("SELECT customer_id FROM customer_sessions WHERE token_hash = $1 AND expires_at > now()", [sha(token)])).rows[0]?.customer_id ?? null;
    }
    await db.query(
      `INSERT INTO site_visitors (day, visitor, pages, country, referrer, landing, customer_id) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (day, visitor) DO UPDATE SET last_seen = now(), pages = site_visitors.pages + $3,
         customer_id = COALESCE(EXCLUDED.customer_id, site_visitors.customer_id), country = COALESCE(site_visitors.country, EXCLUDED.country)`,
      [day, visitor, heartbeat ? 0 : 1, country, referrer, path, customerId]);
    if (!heartbeat) await db.query("INSERT INTO site_page_views (day, path, views) VALUES ($1,$2,1) ON CONFLICT (day, path) DO UPDATE SET views = site_page_views.views + 1", [day, path]);
    return reply.code(204).send();
  });
}
