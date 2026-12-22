// Serves Site Builder websites (lib/sites.js) at <slug>.<APPS_BASE_DOMAIN> for the app router, plus their contact form
// (POST /_contact → site_messages + an email to the owner). Rendered pages are kept for 10 seconds.
import { isPro, pageSlugs, renderSite, siteCsp, siteLlms } from "../lib/sites.js";

const CACHE_MS = 10_000;

export function createSiteHost(cfg, { db, mailer, log }) {
  const base = cfg.appsBaseDomain;
  const imgBase = cfg.portalUrl ? new URL(cfg.portalUrl).origin : "";
  const cache = new Map(); // slug → { at, site }
  const hits = new Map();  // ip → [timestamps] for the contact form
  // Visitor counts: added up in memory and written once a minute (one row per site per day).
  const views = new Map(); // "siteId|YYYY-MM-DD" → count
  const BOT = /bot|crawl|spider|slurp|preview|monitor|uptime|curl|wget|python|httpclient|headless|facebookexternalhit|whatsapp/i;
  const countView = (req, site) => {
    if (BOT.test(String(req.headers["user-agent"] || "")) || !req.headers["user-agent"]) return;
    const k = `${site.id}|${new Date().toISOString().slice(0, 10)}`;
    views.set(k, (views.get(k) ?? 0) + 1);
  };
  async function flush() {
    const batch = [...views]; views.clear();
    for (const [k, n] of batch) {
      const [id, day] = k.split("|");
      await db.query("INSERT INTO site_visits (site_id, day, views) VALUES ($1, $2, $3) ON CONFLICT (site_id, day) DO UPDATE SET views = site_visits.views + EXCLUDED.views", [id, day, n])
        .catch((e) => log?.warn({ err: e.message }, "visit count failed"));
    }
  }
  const flusher = setInterval(() => flush().catch(() => {}), 60_000); flusher.unref?.();

  // key: a slug (<slug>.<base>) or "@" + a customer's own domain.
  async function find(key) {
    const c = cache.get(key);
    if (c && Date.now() - c.at < CACHE_MS) return c.site;
    const { rows: [s] } = await db.query(
      `SELECT s.id, s.slug, s.customer_id, s.published_template, s.published_content, s.pro_until, s.custom_domain, s.domain_status FROM sites s JOIN customers c ON c.id = s.customer_id
       WHERE ${key.startsWith("@") ? "s.custom_domain = $1 AND s.domain_status = 'active'" : "s.slug = $1"} AND s.status = 'published' AND c.status = 'active'`, [key.replace(/^@/, "")]).catch(() => ({ rows: [] }));
    const site = s?.published_content ? s : null;
    if (cache.size > 5000) cache.clear();
    cache.set(key, { at: Date.now(), site });
    return site;
  }

  const send = (res, code, body, headers = {}) => {
    res.writeHead(code, { "content-type": "text/html; charset=utf-8", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", ...headers });
    res.end(body);
  };
  const notFound = (res, host) => send(res, 404, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found</title>
<body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;text-align:center;padding:20px"><div><h1>No website here yet</h1>
<p>${host.replace(/[^a-z0-9.-]/g, "")} isn't published.</p><p><a href="https://royalmancloud.com/website-builder">Make your own free website with Royalman Cloud</a></p></div>`, { "cache-control": "no-store" });

  const readBody = (req, max = 10_000) => new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on("data", (c) => { size += c.length; if (size > max) { reject(new Error("too large")); req.destroy(); } else parts.push(c); });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
  const tooMany = (ip) => {
    const now = Date.now();
    const list = (hits.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
    if (hits.size > 10_000) hits.clear();
    hits.set(ip, [...list, now]);
    return list.length >= 5;
  };

  async function contact(req, res, site) {
    const ip = String(req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "");
    let form;
    try { form = new URLSearchParams(await readBody(req)); } catch { return send(res, 413, "Message too long."); }
    const back = { location: "/?sent=1#contact", "cache-control": "no-store" };
    if (form.get("website")) { res.writeHead(303, back); return res.end(); } // honeypot: a bot filled the hidden field
    const name = (form.get("name") || "").trim().slice(0, 80), reply = (form.get("reply") || "").trim().slice(0, 120), message = (form.get("message") || "").trim().slice(0, 2000);
    if (!name || !reply || !message) { res.writeHead(303, { location: "/#contact" }); return res.end(); }
    if (tooMany(ip)) return send(res, 429, "Too many messages — please try again in a few minutes, or use WhatsApp.");
    const { rows: [today] } = await db.query("SELECT count(*)::int AS n FROM site_messages WHERE site_id = $1 AND created_at > now() - interval '1 day'", [site.id]);
    if (today.n >= 50) return send(res, 429, "This website has received a lot of messages today — please use WhatsApp or call instead.");
    await db.query("INSERT INTO site_messages (site_id, name, reply, message, ip) VALUES ($1,$2,$3,$4,$5)", [site.id, name, reply, message, ip]);
    const { rows: [n] } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body) VALUES ($1, 'site_message', $2, $3) RETURNING id",
      [site.customer_id, `New message from your website: ${name}`, `${name} (${reply}) wrote through ${site.slug}.${base}:\n\n${message}\n\nReply to them directly. All messages: ${cfg.portalUrl || ""}/account/sites`]);
    const m = typeof mailer === "function" ? mailer() : mailer;
    await m?.deliver(n.id).catch((e) => log?.warn({ err: e.message }, "site message email failed"));
    res.writeHead(303, back);
    res.end();
  }

  // Returns true when it handled the request (<slug>.<base>, or a customer's own domain), false otherwise.
  async function handle(req, res, host) {
    if (!base) return false;
    const own = !host.endsWith(`.${base}`);
    const slug = own ? null : host.slice(0, -(base.length + 1));
    if (slug?.includes(".")) return false;
    const site = await find(own ? `@${host}` : slug);
    if (!site && own) return false;
    if (!site) { notFound(res, host); return true; }
    // Pro sites with a live own domain: the <slug>.<base> address forwards there. If Pro has ended, the own domain
    // forwards back to the <slug>.<base> address (which keeps working as a free site).
    const pro = isPro(site);
    if (!own && pro && site.custom_domain && site.domain_status === "active") { res.writeHead(301, { location: `https://${site.custom_domain}${req.url}` }); res.end(); return true; }
    if (own && !pro) { res.writeHead(302, { location: `https://${site.slug}.${base}${req.url}` }); res.end(); return true; }
    const url = new URL(req.url, `https://${host}`);
    if (req.method === "POST" && url.pathname === "/_contact") { await contact(req, res, site); return true; }
    if (req.method !== "GET" && req.method !== "HEAD") { send(res, 405, "Method not allowed", { allow: "GET, HEAD" }); return true; }
    if (url.pathname === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); res.end(`User-agent: *\nAllow: /\nSitemap: https://${host}/sitemap.xml\n`); return true; }
    if (url.pathname === "/llms.txt") {
      let body;
      try { body = siteLlms(site.published_content, `https://${host}/`, { pro }); } catch { body = null; }
      if (!body) { notFound(res, host); return true; }
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" });
      res.end(body);
      return true;
    }
    if (url.pathname === "/sitemap.xml") {
      const pages = pro ? pageSlugs(site.published_content.pages ?? []) : [];
      const urls = ["/", ...pages.map((p) => `/p/${p}`)].map((p) => `<url><loc>https://${host}${p}</loc></url>`).join("");
      res.writeHead(200, { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" });
      res.end(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
      return true;
    }
    // Home page at /, Website Pro extra pages at /p/<slug>; anything else goes home.
    const page = /^\/p\/([a-z0-9-]{1,50})\/?$/.exec(url.pathname)?.[1];
    if (url.pathname !== "/" && !page) { res.writeHead(302, { location: "/" }); res.end(); return true; }
    const sent = url.searchParams.get("sent") === "1";
    const html = renderSite(site.published_template, site.published_content, { imgBase, sent, url: `https://${host}${url.pathname}`, pro, page });
    if (!html) { res.writeHead(302, { location: "/" }); res.end(); return true; }
    if (req.method === "GET" && !sent) countView(req, site);
    send(res, 200, req.method === "HEAD" ? "" : html, { "content-security-policy": siteCsp(imgBase), "cache-control": sent ? "no-store" : "public, max-age=60", "x-frame-options": "DENY" });
    return true;
  }
  handle.flush = flush;
  handle.close = () => clearInterval(flusher);
  return handle;
}
