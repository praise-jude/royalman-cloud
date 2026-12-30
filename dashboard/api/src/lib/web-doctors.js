// WebGuard (security) and the Website Speed Booster. Both only read what any visitor's browser can see (GET requests of
// public pages, nothing is guessed, logged into or changed), so they are safe to run on any website. Every request goes
// through publicNet, so a website can never send our server to a private address.
import { publicNet, levelOf, scoreOf } from "./seo-scan.js";
import { certOf, normaliseDomain, steady } from "./doctor/scan.js";
import { measure, resources } from "./page-weight.js";

const BROWSER = "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 RoyalmanDoctor/1.0";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const SPAM = /\b(viagra|cialis|online casino|slot gacor|judi online|situs slot|payday loan|replica watch|escort service|porn)\b/i;
const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((v) => v != null) ?? null;
const hostOf = (url, base) => { try { return new URL(url, base).host; } catch { return null; } };

function domainOf(input) {
  const d = normaliseDomain(input);
  if (!d) throw new Error("Enter your website address, like mybusiness.com.ng");
  return d;
}

const collector = (areaOf) => {
  const issues = [];
  const add = (code, severity, title, description, advice) => issues.push({ code, severity, level: levelOf(severity), area: areaOf(code), title, description, advice });
  return { issues, add };
};

function finish(kind, target, issues, areaNames, facts, summary) {
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  issues.sort((p, q) => order[p.severity] - order[q.severity]);
  const count = (l) => issues.filter((i) => i.level === l).length;
  const areas = {};
  for (const a of areaNames) areas[a] = scoreOf(issues.filter((i) => i.area === a));
  return { kind, target, score: scoreOf(issues), issues, counts: { critical: count("critical"), important: count("important"), minor: count("minor") }, areas, facts, summary };
}

// One page, fetched the way a phone would. A name that doesn't exist or a site that turns robots away is an error to
// show the visitor, not a score; a site that exists and doesn't answer is a finding.
async function page(net, url, { agent = BROWSER, redirect, timeout = 15000 } = {}) {
  const t0 = Date.now();
  try {
    const r = await net.fetch(url, { redirect, signal: AbortSignal.timeout(timeout), headers: { "user-agent": agent, accept: "text/html,*/*;q=0.8", "accept-encoding": "gzip, br" } });
    const ms = Date.now() - t0;
    const body = redirect === "manual" ? "" : (await r.text().catch(() => "")).slice(0, 2_000_000);
    return { r, ms, body, url: r.url || url };
  } catch (e) {
    const code = e.cause?.code || e.code;
    if (code === "ENOTFOUND") throw new Error("That website doesn't seem to exist. Check the spelling.");
    if (/blocked address/.test(e.message)) throw new Error("That address can't be checked from the internet.");
    return { error: e.name === "TimeoutError" ? "timeout" : code || e.message, ms: Date.now() - t0 };
  }
}
const turnedAway = (res) => res.r && (res.r.headers.get("cf-mitigated") === "challenge" || res.r.status === 429);
const BLOCKS = "This website blocks automated checks, so we couldn't look at it. Message us and we'll check it by hand.";

// ---------- WebGuard ----------
const guardArea = (code) => (/^(hack_)/.test(code) ? "Hacking signs" : /^(https_|cert_)/.test(code) ? "Encryption" : /^(wp_|leak_)/.test(code) ? "Exposure" : "Browser protection");
const GUARD_AREAS = ["Hacking signs", "Encryption", "Browser protection", "Exposure"];

export async function runWebGuard(input, { net = publicNet() } = {}) {
  const domain = domainOf(input);
  const { issues, add } = collector(guardArea);
  const done = (facts, summary) => finish("security", domain, issues, GUARD_AREAS, facts, summary);

  let home = await steady(net, await page(net, `https://${domain}/`), () => page(net, `https://${domain}/`), { slowMs: Infinity });
  let secure = !home.error, certDays = null;
  if (home.error) {
    const plain = await page(net, `http://${domain}/`);
    if (plain.error) {
      add("https_down", "critical", "The website doesn't answer", `We couldn't open ${domain} (${home.error}). Visitors see an error.`, "Check the hosting server is running and the domain points to it.");
      return done({ reachable: false }, "The website did not open");
    }
    add("https_none", "critical", "The website has no working HTTPS", "Browsers mark it \"Not secure\", and passwords or card details typed on it can be read on the way.", "Install a free SSL certificate and redirect all visitors to https://.");
    home = plain;
  }
  if (turnedAway(home)) throw new Error(BLOCKS);
  const h = (n) => home.r.headers.get(n);
  const html = home.body, base = home.url;
  if (home.r.status >= 500) add("https_error", "critical", `The website shows a server error (${home.r.status})`, "Visitors see an error page instead of your business.", "Check the server's error log; a failed update or a full disk is the usual cause.");

  if (secure) {
    // The page above opened over HTTPS, so only a real certificate fault counts, not a connection that timed out.
    const cert = await certOf(net, domain);
    if (cert?.error && !cert.unreachable) add("cert_invalid", "critical", "The security certificate isn't valid", `Browsers reject it (${cert.error}) and warn visitors away.`, "Reissue the certificate for this exact domain.");
    else if (cert?.validTo) {
      const days = certDays = Math.floor((new Date(cert.validTo) - Date.now()) / 86_400_000);
      if (days < 14) add("cert_expiring", days < 7 ? "critical" : "high", `The security certificate expires in ${days} day${days === 1 ? "" : "s"}`, "When it expires, browsers block the website.", "Renew it now and turn on automatic renewal.");
    }
    const plain = await page(net, `http://${domain}/`, { redirect: "manual" });
    if (!plain.error && plain.r.status >= 200 && plain.r.status < 300) add("https_nored", "high", "The website also opens without protection", "Anyone who types the address without https:// gets the unprotected version.", "Redirect every http:// visit to https://.");
    if (!h("strict-transport-security")) add("headers_hsts", "low", "Browsers aren't told to always use HTTPS", "The HSTS setting is missing, so a visitor's first connection can be tampered with.", "Add the Strict-Transport-Security header.");
    const mixed = [...html.matchAll(/<(?:img|script|iframe|source)\b[^>]*\ssrc\s*=\s*["']http:\/\/[^"']+/gi), ...html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']http:\/\/[^"']+/gi)];
    if (mixed.length) add("https_mixed", "medium", "Unprotected files on a protected page", `${mixed.length} file${mixed.length > 1 ? "s are" : " is"} loaded over http://, which browsers block or warn about.`, "Change those addresses to https://.");
  }
  if (/<form\b[^>]*action\s*=\s*["']http:\/\//i.test(html)) add("https_form", "critical", "A form sends what people type without protection", "A form on the page posts to an http:// address, so names, phone numbers or passwords travel readable.", "Change the form's address to https://.");

  if (!h("content-security-policy")) add("headers_csp", "low", "No rules on what the page may load", "Without a Content-Security-Policy, an injected script runs freely.", "Add a Content-Security-Policy header.");
  if (!h("x-frame-options") && !/frame-ancestors/i.test(h("content-security-policy") ?? "")) add("headers_frame", "medium", "Other sites can put your website inside theirs", "A fake page can frame yours and trick visitors into clicking buttons (clickjacking).", "Add X-Frame-Options: SAMEORIGIN.");
  if (!/nosniff/i.test(h("x-content-type-options") ?? "")) add("headers_nosniff", "low", "Browsers may guess file types", "A file uploaded as a picture could be run as a script.", "Add X-Content-Type-Options: nosniff.");
  if (!h("referrer-policy")) add("headers_referrer", "low", "Page addresses are shared with other sites", "When visitors click out, the full address of the page they were on is sent along.", "Add Referrer-Policy: strict-origin-when-cross-origin.");
  const cookies = home.r.headers.getSetCookie?.() ?? [];
  const session = cookies.filter((c) => /sess|sid|auth|token|login/i.test(c.split("=")[0]));
  if (session.some((c) => !/;\s*httponly/i.test(c) || (secure && !/;\s*secure/i.test(c)))) add("headers_cookie", "high", "Login cookies are not protected", "The cookie that keeps people signed in can be read by scripts or sent unprotected, which lets an attacker take over accounts.", "Set session cookies with Secure, HttpOnly and SameSite.");

  // Signs the website has already been broken into.
  if (/coinhive|cryptonight|coinimp\.com|webminepool|crypto-loot/i.test(html)) add("hack_miner", "critical", "A crypto-mining script is running on the website", "It uses your visitors' phones to earn money for someone else. This usually means the site was broken into.", "Remove the script, find how it got in, and change every password.");
  if (/eval\s*\(\s*(atob|unescape|String\.fromCharCode)\s*\(|document\.write\s*\(\s*unescape\s*\(/i.test(html)) add("hack_hidden_code", "high", "Disguised code on the home page", "A script hides what it really does. This is a common sign of an injected redirect or card stealer.", "Have the file checked against a clean copy and remove anything you didn't put there.");
  const frames = [...html.matchAll(/<iframe\b[^>]*>/gi)].map((m) => m[0]).filter((t) => {
    const src = attr(t, "src"), host = src && hostOf(src, base);
    if (!host || host === new URL(base).host || /(^|\.)(google|googletagmanager|youtube|facebook|doubleclick)\.(com|net)$/.test(host)) return false;
    return /^[01](px)?$/.test(attr(t, "width") ?? "") || /^[01](px)?$/.test(attr(t, "height") ?? "") || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attr(t, "style") ?? "");
  });
  if (frames.length) add("hack_hidden_frame", "high", "An invisible window loads another website", `A hidden frame on your page loads ${hostOf(attr(frames[0], "src"), base)}. Visitors can't see it.`, "If you didn't add it, remove it and check the site for break-in.");
  const hidden = [...html.matchAll(/<(div|p|span|ul)\b[^>]*style\s*=\s*["'][^"']*(?:display\s*:\s*none|(?:left|top|text-indent)\s*:\s*-\d{4,}px)[^"']*["'][^>]*>([\s\S]{0,2000}?)<\/\1>/gi)].some((m) => /<a\b/i.test(m[2]) && SPAM.test(m[2]));
  if (hidden) add("hack_spam_hidden", "critical", "Hidden spam links are on your website", "Invisible links to gambling, drug or adult sites are on your page. Google punishes this and may remove you from search.", "Remove them, find how they got in, and change every password.");
  const asGoogle = await page(net, `${secure ? "https" : "http"}://${domain}/`, { agent: GOOGLEBOT });
  if (!asGoogle.error && asGoogle.r.status < 400 && SPAM.test(asGoogle.body) && !SPAM.test(html)) add("hack_cloaking", "critical", "Google is shown spam that your visitors don't see", "The website gives Google a different page with spam on it. The site has almost certainly been broken into.", "Clean the site from a safe backup, update everything and change every password.");

  // What the site gives away to attackers.
  const leak = [h("x-powered-by"), /\d/.test(h("server") ?? "") ? h("server") : null].filter(Boolean);
  if (leak.length) add("leak_version", "low", "The server reveals what it runs", `It announces "${leak.join(", ")}". Attackers use version numbers to pick known weaknesses.`, "Hide version numbers and remove X-Powered-By.");
  const wordpress = /\/wp-(content|includes)\//i.test(html);
  if (wordpress) {
    const version = /<meta[^>]+name=["']generator["'][^>]*content=["']WordPress ([\d.]+)/i.exec(html)?.[1];
    if (version) add("wp_version", "medium", `The WordPress version is public (${version})`, "Anyone can look up the known holes in that version.", "Update WordPress and remove the version tag.");
    const root = `${secure ? "https" : "http"}://${domain}`;
    const users = await page(net, `${root}/wp-json/wp/v2/users`);
    if (!users.error && users.r.status === 200 && /"slug"\s*:/.test(users.body)) add("wp_users", "high", "Your login names are public", "WordPress lists its usernames to anyone, so attackers only need to guess passwords.", "Block the users list and use long, unique passwords with two-step login.");
    const xmlrpc = await page(net, `${root}/xmlrpc.php`);
    if (!xmlrpc.error && /XML-RPC server accepts POST requests only/i.test(xmlrpc.body)) add("wp_xmlrpc", "medium", "An old WordPress door is open (xmlrpc.php)", "It is widely used to try thousands of passwords at once.", "Disable XML-RPC unless an app you use needs it.");
    const uploads = await page(net, `${root}/wp-content/uploads/`);
    if (!uploads.error && uploads.r.status === 200 && /<title>Index of/i.test(uploads.body)) add("wp_listing", "medium", "Anyone can browse your uploaded files", "The uploads folder shows a list of every file, including ones never meant to be public.", "Turn off directory listing on the server.");
  }
  return done({ reachable: true, wordpress, https: secure, certDays }, wordpress ? "WordPress website" : "Website security check");
}

// ---------- Website Speed Booster ----------
const speedArea = (code) => (/^(server_)/.test(code) ? "Server" : /^(image_)/.test(code) ? "Pictures" : /^(code_)/.test(code) ? "Code" : "Delivery");
const SPEED_AREAS = ["Server", "Pictures", "Code", "Delivery"];
const mb = (n) => `${(n / 1_000_000).toFixed(1)} MB`, kb = (n) => `${Math.round(n / 1000)} KB`;

export async function runSpeedDoctor(input, { net = publicNet(), budget = 45_000 } = {}) {
  const domain = domainOf(input);
  const { issues, add } = collector(speedArea);
  const done = (facts, summary) => finish("speed", domain, issues, SPEED_AREAS, facts, summary);
  const url = `https://${domain}/`;

  const home = await page(net, url);
  if (home.error) {
    add("server_down", "critical", "The website didn't open", `We couldn't open https://${domain} (${home.error}).`, home.error === "timeout" ? "The server took over 15 seconds: it may be overloaded or stopped." : "Check the server and the SSL certificate.");
    return done({ reachable: false }, "The website did not open");
  }
  if (turnedAway(home)) throw new Error(BLOCKS);
  if (home.r.status >= 400) {
    add("server_error", "critical", `The home page shows an error (${home.r.status})`, "Visitors see an error instead of your website.", "Fix the home page first; speed comes after.");
    return done({ reachable: true, status: home.r.status }, "The home page shows an error");
  }

  const times = [home.ms];
  for (let i = 0; i < 2; i++) { const c = await page(net, url); if (!c.error) times.push(c.ms); }
  const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
  if (avg > 1800) add("server_slow", "high", "The server is slow to answer", `The home page takes about ${(avg / 1000).toFixed(1)} seconds just to start arriving.`, "Turn on page caching, or move to a faster server.");
  else if (avg > 800) add("server_sluggish", "medium", "The server could answer faster", `It takes about ${avg} ms to start; under 500 ms is good.`, "Cache pages and check slow database queries.");

  const html = home.body;
  if (!home.r.headers.get("content-encoding") && html.length > 20_000) add("delivery_compress", "medium", "The page isn't compressed", `${kb(html.length)} of text is sent uncompressed, which wastes your visitors' data.`, "Turn on gzip or brotli on the server.");

  // Weigh the whole page, but never for longer than the budget.
  const deadline = AbortSignal.timeout(budget);
  const bounded = (u, o = {}) => net.fetch(u, { ...o, signal: o.signal ? AbortSignal.any([o.signal, deadline]) : deadline });
  const w = await measure(domain, { fetchImpl: bounded }).catch(() => null);
  let summary = `The page started arriving in ${(avg / 1000).toFixed(1)} seconds`;
  if (w) {
    summary = `The home page is ${mb(w.bytes)} and takes about ${w.seconds} seconds to load on 3G`;
    if (w.grade === "D") add("delivery_heavy", "critical", `The page is very heavy (${mb(w.bytes)})`, `On a 3G phone it takes about ${w.seconds} seconds. Most visitors leave before then.`, "Shrink pictures first, then remove unused scripts.");
    else if (w.grade === "C") add("delivery_heavy", "high", `The page is heavy (${mb(w.bytes)})`, `On a 3G phone it takes about ${w.seconds} seconds.`, "Shrink pictures and remove what the page doesn't need.");
    else if (w.grade === "B") add("delivery_heavy", "low", `The page could be lighter (${mb(w.bytes)})`, `On 3G it takes about ${w.seconds} seconds.`, "Aim for under 1 MB.");
    if (w.requests > 50) add("delivery_requests", "medium", `${w.requests} separate files on one page`, "Each file is another trip to the server, which is slow on mobile networks.", "Combine or remove files.");
    const big = w.heaviest.filter((f) => f.bytes > 300_000 && /\.(png|jpe?g|webp|avif|gif)$/i.test(f.path));
    if (big.length) add("image_big", "high", `${big.length} very large picture${big.length > 1 ? "s" : ""}`, `The largest is ${kb(big[0].bytes)} (${big[0].path.split("/").pop()}).`, "Resize pictures to the size they are shown at and save them as WebP.");
  }
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const old = imgs.filter((t) => /\.(png|jpe?g)(\?|$)/i.test(attr(t, "src") ?? "")).length;
  if (old >= 3) add("image_format", "low", `${old} pictures use older formats`, "JPG and PNG files are usually much bigger than the same picture as WebP.", "Convert pictures to WebP.");
  const eager = imgs.slice(3).filter((t) => !/\sloading\s*=\s*["']?lazy/i.test(t)).length;
  if (eager >= 3) add("image_lazy", "low", "Pictures load before anyone scrolls to them", `${eager} pictures further down the page load straight away.`, "Add loading=\"lazy\" to pictures below the top of the page.");
  const head = /<head\b[\s\S]*?<\/head>/i.exec(html)?.[0] ?? "";
  const blocking = [...head.matchAll(/<script\b[^>]*\ssrc\s*=[^>]*>/gi)].filter((m) => !/\s(async|defer)\b|type\s*=\s*["']module|\snomodule\b/i.test(m[0])).length;
  if (blocking) add("code_blocking", blocking > 3 ? "high" : "medium", `${blocking} script${blocking > 1 ? "s hold" : " holds"} up the page`, "The page stays blank until these scripts have downloaded.", "Add defer or async to them, or move them to the bottom.");
  const styles = [...head.matchAll(/<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*>/gi)].length;
  if (styles > 4) add("code_styles", "low", `${styles} style files load first`, "Each one delays the first thing a visitor sees.", "Combine them into one or two.");

  // Caching: files that don't say they may be kept are downloaded again on every visit.
  const assets = resources(html, home.url).slice(0, 5);
  let uncached = 0;
  for (const a of assets) {
    const r = await bounded(a, { headers: { "user-agent": BROWSER } }).catch(() => null);
    if (!r) continue;
    const cc = r.headers.get("cache-control") ?? "";
    if (r.ok && !/max-age\s*=\s*[1-9]\d{3,}|immutable/i.test(cc) && !r.headers.get("expires")) uncached++;
    r.body?.cancel?.().catch?.(() => {});
  }
  if (uncached >= 2) add("delivery_cache", "medium", "Returning visitors download everything again", `${uncached} of ${assets.length} files tested don't tell phones to keep a copy.`, "Set Cache-Control with a long max-age on pictures, scripts and styles.");

  return done({ reachable: true, avgMs: avg, bytes: w?.bytes ?? null, seconds: w?.seconds ?? null, requests: w?.requests ?? null }, summary);
}
