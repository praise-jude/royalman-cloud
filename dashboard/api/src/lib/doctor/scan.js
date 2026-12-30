// AI Website Doctor — the scanner. Every issue here comes from a check that actually ran; each carries the evidence it
// was based on. Network access is injected (fetch, dns, tls, page weight, server inspection) so tests can run on
// controlled, deliberately broken sites. Customer-typed domains are only fetched when every address is public.
import dnsPromises from "node:dns/promises";
import tls from "node:tls";
import { isPrivateIp } from "../uptime.js";
import { measure as pageWeight, resources } from "../page-weight.js";
import { hackChecks, phoneRedirectIssue, platformOf, PHONE_UA } from "./hack.js";

export const isPublicDomain = (d) => typeof d === "string" && d.length <= 253 && /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d);
export const normaliseDomain = (input) => {
  const s = String(input ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").split(/[/?#:]/)[0].replace(/\.$/, "");
  return isPublicDomain(s) ? s : null;
};
const SEV = { critical: 30, high: 15, medium: 7, low: 3 };
export const healthOf = (issues) => Math.max(0, 100 - issues.reduce((n, i) => n + (SEV[i.severity] ?? 0), 0));
const SENSITIVE = ["/.env", "/.git/HEAD", "/wp-config.php.bak", "/wp-config.php~", "/backup.zip", "/backup.sql", "/database.sql", "/dump.sql", "/.DS_Store", "/phpinfo.php", "/config.php.bak"];
// What a file looks like when it really is exposed (so a friendly "not found" page served with 200 doesn't count).
const LOOKS = { "/.env": /^[A-Z0-9_]+=.+/m, "/.git/HEAD": /^ref: refs\//, "/.DS_Store": /Bud1/, "/phpinfo.php": /phpinfo\(\)|PHP Version/i };
const sqlLike = /(CREATE TABLE|INSERT INTO|DROP TABLE)/i, zipLike = /^PK\x03\x04/;

// No false alarms: a busy moment (a deploy, a traffic spike, a slow line) must not be reported as a broken website.
// These errors mean "couldn't connect in time", never "the certificate is bad", so they are tried again; and a page
// that opened over HTTPS already proved its certificate is accepted.
export const NETWORK_ERROR = /^(timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ECONNABORTED|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|EPIPE|socket hang up|fetch failed|UND_ERR_[A-Z_]+)$/i;
const pause = (net, n) => new Promise((r) => setTimeout(r, (net.retryMs ?? 2000) * n));
export async function certOf(net, domain, tries = 3) {
  let c = null;
  for (let i = 0; i < tries; i++) {
    if (i) await pause(net, i);
    c = await Promise.resolve().then(() => net.tls(domain)).catch((e) => ({ validTo: null, issuer: null, error: e.code || e.message }));
    if (!c?.error || !NETWORK_ERROR.test(c.error)) return c;
  }
  return { ...c, unreachable: true };
}
// The page tried again when the first try failed to connect or was slow: the best of up to 3 tries is what counts
// (like PageSpeed's best of several runs), so one slow moment isn't called a slow website.
export async function steady(net, first, again, { slowMs = 3000, tries = 3 } = {}) {
  let best = first;
  for (let i = 1; i < tries; i++) {
    const shaky = best.error && NETWORK_ERROR.test(String(best.error));
    if (!shaky && !(best.ms > slowMs && !best.error)) break;
    await pause(net, i);
    const next = await again();
    if (shaky ? !next.error || next.ms < best.ms : !next.error && next.ms < best.ms) best = next;
  }
  return best;
}

export function defaultNet() {
  return {
    fetch: (url, opts) => fetch(url, opts),
    dns: dnsPromises,
    tls: (host) => new Promise((resolve) => {
      const s = tls.connect({ host, port: 443, servername: host, timeout: 10000, rejectUnauthorized: false }, () => {
        const c = s.getPeerCertificate(); const err = s.authorizationError ? String(s.authorizationError) : null;
        s.end(); resolve({ validTo: c?.valid_to ? new Date(c.valid_to).toISOString() : null, issuer: c?.issuer?.O || c?.issuer?.CN || null, error: err });
      });
      s.on("error", (e) => resolve({ validTo: null, issuer: null, error: e.code || e.message }));
      s.on("timeout", () => { s.destroy(); resolve({ validTo: null, issuer: null, error: "timeout" }); });
    }),
    weigh: (domain) => pageWeight(domain),
  };
}

// Every address the name points to must be public (the scanner never reaches our own or private networks).
async function publicOnly(net, domain) {
  const ips = [...(await net.dns.resolve4(domain).catch(() => [])), ...(await net.dns.resolve6(domain).catch(() => []))];
  if (!ips.length) {
    const cname = await net.dns.resolveCname(domain).catch(() => []);
    return { ips, cname, ok: cname.length > 0 };
  }
  return { ips, cname: [], ok: ips.every((ip) => !isPrivateIp(ip)) };
}

// Follows redirects by hand (to see loops and the chain). Returns the final response with timing.
async function get(net, url, { max = 8, timeout = 20000, ua = "RoyalmanWebsiteDoctor/1.0 (+https://royalmancloud.com)", referer = null, body = true } = {}) {
  const chain = [];
  let current = url;
  const t0 = Date.now();
  for (let i = 0; i <= max; i++) {
    let r;
    try { r = await net.fetch(current, { redirect: "manual", signal: AbortSignal.timeout(timeout), headers: { "user-agent": ua, ...(referer ? { referer } : {}) } }); }
    catch (e) { return { error: e.name === "TimeoutError" || /timeout|abort/i.test(e.message) ? "timeout" : e.cause?.code || e.message, chain, ms: Date.now() - t0 }; }
    chain.push({ url: current, status: r.status });
    const loc = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && loc) {
      const next = new URL(loc, current).href;
      if (chain.some((c) => c.url === next)) return { loop: true, chain, ms: Date.now() - t0 };
      current = next;
      continue;
    }
    // body: false only asks whether the address works (broken-link checks): the page itself isn't downloaded.
    if (!body) { await r.body?.cancel?.().catch(() => {}); return { status: r.status, headers: r.headers, text: "", url: current, chain, ms: Date.now() - t0 }; }
    const text = /text\/html|xml|text\/plain|json/i.test(r.headers.get("content-type") || "") ? (await r.text()).slice(0, 2_000_000) : "";
    return { status: r.status, headers: r.headers, text, url: current, chain, ms: Date.now() - t0 };
  }
  return { loop: true, chain, ms: Date.now() - t0 };
}
// Checks many addresses a few at a time, within a time budget; addresses not reached in time are left unchecked (never called broken).
async function checkAll(urls, check, { limit = 8, budgetMs = 35_000 } = {}) {
  const until = Date.now() + budgetMs, out = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, urls.length) }, async () => {
    while (next < urls.length && Date.now() < until) { const u = urls[next++]; out.push({ u, r: await check(u) }); }
  }));
  return out;
}
const meta = (html, name) => new RegExp(`<meta[^>]+name=["']${name}["'][^>]*content=["']([^"']*)["']`, "i").exec(html)?.[1] ?? new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*name=["']${name}["']`, "i").exec(html)?.[1] ?? null;

/**
 * scan(domain, { full, private: may probe for exposed files (hosted or verified), hosted: { inspect() } server-side facts })
 * → { status, responseMs, issues: [...], facts }
 */
export async function scan(domain, { full = true, allowPrivate = false, hosted = null, extra = {}, net = defaultNet(), keepHtml = false } = {}) {
  const issues = [], facts = { domain };
  const add = (i) => issues.push(i);
  const dnsInfo = await publicOnly(net, domain);
  facts.dns = dnsInfo;
  if (!dnsInfo.ips.length && !dnsInfo.cname.length) {
    add({ code: "dns_missing", severity: "critical", title: "The domain doesn't point anywhere", description: `${domain} has no A, AAAA or CNAME record, so browsers can't find the website.`, cause: "The DNS records for the domain are missing or the domain has expired.", evidence: { dns: dnsInfo }, advice: "Check the domain's nameservers and DNS records at the registrar, and that the domain hasn't expired." });
    return { status: "offline", responseMs: null, issues, facts, health: healthOf(issues) };
  }
  if (!dnsInfo.ok) return { status: "unknown", responseMs: null, issues: [{ code: "dns_private", severity: "medium", title: "The domain points to a private address", description: "The domain resolves to a private network address, so it can't be checked from the internet.", evidence: { dns: dnsInfo }, advice: "Point the domain at the website's public server." }], facts, health: 93 };

  // Availability over HTTPS (and whether plain HTTP is sent to HTTPS).
  const home = await steady(net, await get(net, `https://${domain}/`), () => get(net, `https://${domain}/`));
  facts.home = { status: home.status, ms: home.ms, chain: home.chain, error: home.error };
  let status = "online";
  if (home.loop) { status = "offline"; add({ code: "redirect_loop", severity: "critical", title: "The website redirects in a loop", description: "Visitors are sent from address to address and never reach a page — browsers show \"too many redirects\".", cause: "Two redirect rules (often HTTP→HTTPS at both the CDN and the server, or www↔non-www) undo each other.", evidence: { chain: home.chain.slice(0, 10) }, advice: "Keep one redirect rule only; with Cloudflare in front, don't also force HTTPS on the server." }); }
  else if (home.error) {
    const plain = await get(net, `http://${domain}/`);
    if (!plain.error && plain.status < 500) add({ code: "no_https", severity: "high", title: "HTTPS doesn't work", description: `https://${domain} can't be opened (${home.error}), while http:// answers. Browsers mark the site "Not secure" and many visitors never get in.`, cause: "There is no working SSL certificate on the server for this name.", evidence: { https: home.error, http: plain.status }, advice: "Install an SSL certificate (free on Royalman hosting) or turn on HTTPS at your host." });
    else { status = "offline"; add({ code: "site_down", severity: "critical", title: "The website doesn't answer", description: `https://${domain} didn't answer (${home.error}).`, cause: home.error === "timeout" ? "The server took longer than 20 seconds — it may be overloaded or stopped." : "The server refused or dropped the connection.", evidence: { error: home.error, http: plain.error ?? plain.status }, repair: hosted ? "restart_app" : null, advice: hosted ? null : "Check with your hosting company that the server is running." }); }
  } else if (home.status >= 500) { status = "offline"; add({ code: "site_down", severity: "critical", title: `The website shows a server error (${home.status})`, description: `The home page answers with HTTP ${home.status}, so visitors see an error instead of the site.`, cause: home.status === 502 || home.status === 504 ? "The web server can't reach the application behind it (stopped, crashed or too slow)." : "The application failed while building the page.", evidence: { status: home.status, chain: home.chain }, repair: hosted ? "restart_app" : null }); }
  else if (home.status >= 400) { status = "degraded"; add({ code: "home_4xx", severity: "high", title: `The home page answers ${home.status}`, description: `Visitors opening ${domain} get "${home.status === 404 ? "not found" : home.status === 403 ? "forbidden" : "error " + home.status}".`, cause: home.status === 404 ? "There is no index page (index.html / index.php) in the website folder, or the app has no route for /." : "Access to the page is refused by the server's rules.", evidence: { status: home.status }, advice: "Upload an index page or fix the app's home route." }); }
  else if (home.ms > 3000) add({ code: "slow_response", severity: home.ms > 8000 ? "high" : "medium", title: "The website is slow to answer", description: `The home page took ${(home.ms / 1000).toFixed(1)} seconds to arrive (the fastest of 3 tries).`, cause: "The server or application is slow to build the page (heavy database queries, no caching, overloaded server).", evidence: { ms: home.ms }, repair: hosted?.cdn === false ? "enable_cdn" : null, advice: "Turn on caching or the CDN, and look for slow database queries." });

  // SSL certificate.
  const cert = await certOf(net, domain);
  facts.ssl = cert;
  if (cert.error && !home.error && !cert.unreachable) add({ code: "ssl_invalid", severity: "critical", title: "The SSL certificate isn't valid", description: `Browsers reject the certificate (${cert.error}) and warn visitors away.`, cause: "The certificate is expired, self-signed, or for a different name.", evidence: cert, advice: "Renew or reissue the certificate for this exact domain." });
  else if (cert.validTo) {
    const days = Math.floor((Date.parse(cert.validTo) - Date.now()) / 86400_000);
    facts.ssl.daysLeft = days;
    if (days < 14 && !/cloudflare|google trust|let's encrypt/i.test(cert.issuer || "")) add({ code: "ssl_expiring", severity: days < 7 ? "critical" : "high", title: `The SSL certificate expires in ${days} day${days === 1 ? "" : "s"}`, description: `When it expires, browsers block the website.`, evidence: cert, advice: "Renew the certificate now (automatic certificates renew by themselves)." });
  }

  if (!full || home.error || home.loop) return { status, responseMs: home.ms ?? null, issues, facts, health: healthOf(issues) };
  const html = home.text || "";
  const pageUrl = home.url;

  // Security headers.
  const h = home.headers;
  const missing = [["strict-transport-security", "HSTS"], ["x-content-type-options", "X-Content-Type-Options"], ["x-frame-options", "X-Frame-Options"], ["referrer-policy", "Referrer-Policy"]]
    .filter(([k]) => !h.get(k) && !(k === "x-frame-options" && /frame-ancestors/i.test(h.get("content-security-policy") || ""))).map(([, n]) => n);
  if (missing.length >= 2) add({ code: "headers_missing", severity: "medium", title: "Security headers are missing", description: `The website doesn't send ${missing.join(", ")}. These tell browsers to block common attacks (clickjacking, content sniffing, downgrade to HTTP).`, cause: "The web server isn't configured to send them.", evidence: { missing }, repair: hosted ? "security_headers" : null, advice: hosted ? null : "Ask your host to add these headers, or add them in your web server config." });

  // Exposed sensitive files (only for websites we host or that the customer proved they own).
  if (allowPrivate) {
    const found = [];
    for (const p of SENSITIVE) {
      const r = await get(net, `https://${domain}${p}`, { max: 0, timeout: 10000 });
      if (r.status !== 200) continue;
      const body = r.text || "";
      const really = LOOKS[p] ? LOOKS[p].test(body) : /\.sql$/.test(p) ? sqlLike.test(body) : /\.zip$/.test(p) ? (zipLike.test(body) || /zip|octet/.test(r.headers?.get("content-type") || "")) : body.length > 0 && !/<html/i.test(body);
      if (really) found.push(p);
    }
    if (found.length) add({ code: "sensitive_exposed", severity: "critical", title: "Private files can be downloaded by anyone", description: `These files are public: ${found.join(", ")}. They can contain passwords, database dumps or source code.`, cause: "The files sit in the website folder and the server doesn't block them.", evidence: { files: found }, repair: hosted ? "block_sensitive_files" : null, advice: hosted ? "Change any password that was in them, then delete the files." : "Delete these files from the website folder and change any password that was in them." });
  }

  // SEO and mobile.
  if (!/<title>[^<]{2,}<\/title>/i.test(html)) add({ code: "seo_title_missing", severity: "low", title: "The home page has no title", description: "Search engines and browser tabs show no proper name for the website.", evidence: {}, advice: "Add a <title> with your business name and what you do." });
  if (!meta(html, "description")) add({ code: "seo_description_missing", severity: "low", title: "No description for Google", description: "There's no meta description, so Google picks random text for your search result.", evidence: {}, advice: "Add <meta name=\"description\" content=\"…\"> (about 150 characters)." });
  if (!meta(html, "viewport")) add({ code: "mobile_viewport_missing", severity: "medium", title: "Not set up for phones", description: "The page has no viewport setting, so phones show it zoomed out and tiny.", evidence: {}, advice: "Add <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">." });
  const canonical = /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i.exec(html)?.[1];
  if (canonical) {
    try { const c = new URL(canonical, pageUrl); const r = await get(net, c.href, { max: 3, timeout: 10000 }); if (r.status >= 400 || r.error) add({ code: "canonical_broken", severity: "low", title: "The canonical link is broken", description: `The page tells Google its main address is ${c.href}, which answers ${r.status ?? r.error}.`, evidence: { canonical: c.href, status: r.status ?? r.error } }); } catch { /* ignore a bad URL */ }
  }
  const robots = await get(net, `https://${domain}/robots.txt`, { max: 3, timeout: 10000 });
  let sitemapUrl = null;
  if (robots.status === 200 && robots.text) {
    if (/^\s*disallow:\s*\/\s*$/im.test(robots.text) && /^\s*user-agent:\s*\*/im.test(robots.text) && !/^\s*allow:\s*\/\S/im.test(robots.text)) add({ code: "robots_blocks_all", severity: "high", title: "Search engines are told to stay away", description: "robots.txt has \"Disallow: /\" for every search engine, so the website won't appear on Google.", evidence: { robots: robots.text.slice(0, 500) }, advice: "Remove \"Disallow: /\" from robots.txt unless the site is meant to be hidden." });
    sitemapUrl = /^\s*sitemap:\s*(\S+)/im.exec(robots.text)?.[1] ?? null;
  } else if (robots.status === 404) add({ code: "robots_missing", severity: "low", title: "No robots.txt", description: "Search engines look for robots.txt to learn how to read the website and where its sitemap is.", evidence: { status: 404 }, repair: hosted?.static ? "create_robots" : null });
  const sm = await get(net, sitemapUrl || `https://${domain}/sitemap.xml`, { max: 3, timeout: 10000 });
  if (sm.status !== 200 || !/<(urlset|sitemapindex)/i.test(sm.text || "")) add({ code: "sitemap_missing", severity: "low", title: "No sitemap", description: "A sitemap lists your pages so Google finds them all quickly.", evidence: { url: sitemapUrl || `https://${domain}/sitemap.xml`, status: sm.status ?? sm.error }, repair: hosted?.static ? "create_sitemap" : null });

  // Broken links and missing files on the page.
  const links = [...new Set([...html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)].map((m) => { try { const u = new URL(m[1].replace(/&amp;/gi, "&"), pageUrl); return u.host === new URL(pageUrl).host && /^https?:$/.test(u.protocol) ? (u.hash = "", u.href) : null; } catch { return null; } }).filter(Boolean))].slice(0, 40);
  const broken = [];
  // A few at a time, without downloading the pages, and at most about half a minute (big, slow websites took over 4 minutes one by one).
  const linkRuns = await checkAll(links, (u) => get(net, u, { max: 4, timeout: 8000, body: false }));
  // A slow server can miss one answer while it's busy: a link that timed out gets one more, longer try before it counts as broken.
  for (const x of linkRuns.filter((x) => x.r.error === "timeout").slice(0, 5)) x.r = await get(net, x.u, { max: 4, timeout: 12000, body: false });
  for (const { u, r } of linkRuns) if (r.status >= 400 || r.error || r.loop) broken.push({ url: new URL(u).pathname, status: r.status ?? r.error ?? "loop" });
  facts.links = { checked: linkRuns.length, internal: links.map((u) => new URL(u).pathname) };
  if (broken.length) add({ code: "broken_links", severity: broken.length > 5 ? "high" : "medium", title: `${broken.length} broken link${broken.length > 1 ? "s" : ""} on the home page`, description: `Links that lead visitors to an error: ${broken.slice(0, 5).map((b) => `${b.url} (${b.status})`).join(", ")}${broken.length > 5 ? "…" : ""}.`, cause: "Pages were renamed or deleted, or the links have a typo.", evidence: { broken }, advice: "Fix the links or bring the pages back." });
  const assets = resources(html, pageUrl);
  const missingAssets = [];
  for (const { u, r } of await checkAll(assets.slice(0, 60), (x) => get(net, x, { max: 3, timeout: 8000, body: false }), { limit: 8, budgetMs: 25_000 })) if (r.status >= 400 || r.error) missingAssets.push({ url: new URL(u).pathname, status: r.status ?? r.error });
  if (missingAssets.length) add({ code: "missing_assets", severity: "medium", title: `${missingAssets.length} image${missingAssets.length > 1 ? "s or files" : " or file"} won't load`, description: `The page asks for files that aren't there: ${missingAssets.slice(0, 5).map((m) => m.url).join(", ")}${missingAssets.length > 5 ? "…" : ""}. Visitors see broken images or a page without its styling.`, cause: "The files were not uploaded, were renamed, or the path in the page is wrong (letters in the wrong case count on Linux servers).", evidence: { missing: missingAssets }, advice: "Upload the missing files or fix their paths in the page." });
  if (pageUrl.startsWith("https://")) {
    const mixed = [...html.matchAll(/<(?:img|script|link|iframe|source)\b[^>]*(?:src|href)=["'](http:\/\/[^"']+)["']/gi)].map((m) => m[1]).slice(0, 20);
    if (mixed.length) add({ code: "mixed_content", severity: "medium", title: "Insecure files on a secure page", description: `The page loads ${mixed.length} file${mixed.length > 1 ? "s" : ""} over plain http://, which browsers block or warn about.`, evidence: { urls: mixed }, advice: "Change those addresses to https://." });
  }

  // Signs of a hack (spam, hidden code, defacement, new scripts) and a redirect only phone visitors from Google get.
  facts.platform = platformOf(html, h);
  const hack = hackChecks(html, pageUrl, { prev: extra.previous ?? null, known: extra.knownScripts ?? null });
  hack.issues.forEach(add);
  facts.fingerprint = hack.fingerprint;
  const phone = await get(net, `https://${domain}/`, { max: 6, timeout: 15000, ua: PHONE_UA, referer: "https://www.google.com/" });
  const away = phoneRedirectIssue(domain, phone, pageUrl);
  if (away) add(away);

  // Speed on mobile data.
  try {
    const w = await net.weigh(domain);
    facts.weight = { grade: w.grade, bytes: w.bytes, seconds: w.seconds };
    if (w.grade === "C" || w.grade === "D") add({ code: "heavy_page", severity: w.grade === "D" ? "high" : "medium", title: `The page is heavy for mobile data (${(w.bytes / 1e6).toFixed(1)} MB)`, description: `The home page takes about ${w.seconds} seconds on 3G. ${w.tips.join(" ")}`, evidence: { grade: w.grade, bytes: w.bytes, heaviest: w.heaviest }, repair: hosted?.static && !hosted?.git ? "shrink_images" : hosted?.cdn === false ? "enable_cdn" : null, advice: "Shrink large images and remove unused scripts." });
  } catch { /* weighing is best-effort */ }

  // Domain expiry (domains bought here).
  if (extra.domainExpiresAt) {
    const days = Math.floor((Date.parse(extra.domainExpiresAt) - Date.now()) / 86400_000);
    if (days < 30) add({ code: "domain_expiring", severity: days < 7 ? "critical" : "high", title: `The domain expires in ${days} day${days === 1 ? "" : "s"}`, description: "When the domain expires, the website and email stop working, and someone else can register it.", evidence: { expiresAt: extra.domainExpiresAt }, advice: "Renew the domain in Account → Domains." });
  }

  // On our own servers: what only the server can see.
  if (hosted?.inspect) {
    const s = await hosted.inspect().catch(() => null);
    facts.server = s;
    if (s) {
      if (s.app && s.app.active === false) add({ code: "app_down", severity: "critical", title: "The website's app has stopped", description: "The Node.js/Python app that runs this website isn't running.", cause: s.app.lastLines?.length ? `Its last output: ${s.app.lastLines.slice(-3).join(" | ")}` : "It crashed or was stopped.", evidence: s.app, repair: "restart_app" });
      else if (s.app && s.app.restarts > 5) add({ code: "app_crash_loop", severity: "high", title: `The app keeps crashing (${s.app.restarts} restarts)`, description: "The app starts, crashes and is restarted over and over — visitors get errors in between.", cause: s.app.lastLines?.length ? `Its output before the crash: ${s.app.lastLines.slice(-3).join(" | ")}` : "An error in the app's code or a missing setting (secret key).", evidence: s.app, repair: hosted.canRollback ? "rollback_deploy" : "restart_app", advice: "Check Logs → App output; if it started after a deploy, roll back to the previous version." });
      if (s.errors5xx > 20) add({ code: "server_errors", severity: "high", title: `${s.errors5xx} server errors today`, description: "Visitors got error pages (HTTP 500–504) many times since yesterday.", cause: s.phpFatal ? `PHP fatal errors: ${s.phpFatal}` : "The app or PHP failed on some pages.", evidence: { errors5xx: s.errors5xx, phpFatal: s.phpFatal, samples: s.errorSamples }, repair: hosted.canRollback ? "rollback_deploy" : "restart_app", advice: "See Logs → Website errors / PHP errors for the exact failing page." });
      else if (s.phpFatal > 0) add({ code: "php_errors", severity: "medium", title: `${s.phpFatal} PHP error${s.phpFatal > 1 ? "s" : ""} in the log`, description: "PHP recorded fatal errors — some pages or forms may not work.", evidence: { samples: s.errorSamples }, advice: "Open Logs → PHP errors for the file and line." });
      if (s.diskPct >= 90) add({ code: "disk_full", severity: s.diskPct >= 100 ? "high" : "medium", title: `Storage ${s.diskPct}% full`, description: "Uploads, backups and new deploys fail once the plan's storage is full.", evidence: { diskPct: s.diskPct }, advice: "Delete old files or backups, or upgrade the plan." });
      if (s.worldWritable > 0) add({ code: "unsafe_permissions", severity: "medium", title: `${s.worldWritable} file${s.worldWritable > 1 ? "s" : ""} anyone on the server could change`, description: "Some files or folders are writable by everyone (777), which helps attackers.", evidence: { count: s.worldWritable }, repair: "fix_permissions" });
    }
    if (hosted.deployFailed) add({ code: "deploy_failed", severity: "medium", title: "The last deploy from GitHub failed", description: `The newest commit didn't go live: ${hosted.deployFailed}. The website still shows the last version that worked.`, evidence: { error: hosted.deployFailed }, advice: "Open the deploy log in Hosting → Deploys, fix the error and push again." });
  }
  return { status, responseMs: home.ms ?? null, issues, facts, health: healthOf(issues), ...(keepHtml ? { html, pageUrl } : {}) };
}
