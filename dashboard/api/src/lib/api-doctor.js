// API Doctor: calls an API address the way a customer's app would and reports whether it is up, fast, answers properly
// and is safe to expose. Read-only: only GET requests (plus one browser-style preflight), never anything that changes data.
import { publicNet, levelOf, scoreOf } from "./seo-scan.js";
import { isPublicDomain } from "./doctor/scan.js";

export const areaOfApi = (code) => (/^(down|status_|unreachable|notfound_)/.test(code) ? "Reliability" : /^speed_/.test(code) ? "Speed" : /^(https_|cert_|cors_|headers_|leak_)/.test(code) ? "Security" : "Standards");

export function parseApiUrl(input) {
  let s = String(input ?? "").trim();
  if (!s) throw new Error("Enter your API address, like https://api.mybusiness.com/v1/products");
  if (!/^[a-z]+:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { throw new Error("That doesn't look like a web address"); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("Only http:// and https:// addresses can be checked");
  if (u.username || u.password) throw new Error("Don't put a username or password in the address");
  if (!isPublicDomain(u.hostname.toLowerCase()) && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) throw new Error("Enter a public address, like api.mybusiness.com");
  return u;
}

// Where APIs usually answer, tried (in this order) when someone enters a website's homepage.
export const API_GUESSES = ["/api/health", "/api/status", "/api/public/status", "/health", "/status", "/api", "/api/v1"];

export async function runApiDoctor(input, { net = publicNet() } = {}) {
  let u = parseApiUrl(input);
  const entered = u.href;
  const issues = [];
  const add = (code, severity, title, description, advice) => issues.push({ code, severity, level: levelOf(severity), area: areaOfApi(code), title, description, advice });
  const call = async (url, opts = {}) => {
    const t0 = Date.now();
    try {
      const r = await net.fetch(url, { signal: AbortSignal.timeout(opts.timeout ?? 15000), headers: { accept: "application/json, */*;q=0.5", "user-agent": "RoyalmanAPIDoctor/1.0 (+https://royalmancloud.com)", ...(opts.headers ?? {}) }, method: opts.method ?? "GET", redirect: opts.redirect });
      const ms = Date.now() - t0;
      let body = "";
      if ((opts.method ?? "GET") === "GET") body = (await r.text().catch(() => "")).slice(0, 200_000);
      return { r, ms, body };
    } catch (e) { return { error: e.cause?.code || e.name === "TimeoutError" ? (e.name === "TimeoutError" ? "timeout" : e.cause.code) : e.message, ms: Date.now() - t0 }; }
  };

  let first = await call(u.href);
  // Someone typed a website's homepage: if the site's API answers at one of the usual places, check that address
  // instead (speed, security, browser access…) rather than grading the web page as an API.
  const isHome = u.pathname === "/" || u.pathname === "";
  if (isHome && !first.error && first.r.status >= 200 && first.r.status < 300 && /html/i.test(first.r.headers.get("content-type") ?? "")) {
    // All at once, 6 seconds each at most; the first in API_GUESSES order that answers with JSON wins.
    const tries = await Promise.all(API_GUESSES.map((p) => call(new URL(p, u.origin).href, { timeout: 6000 })));
    const i = tries.findIndex((c) => !c.error && c.r.status >= 200 && c.r.status < 300 && /json/i.test(c.r.headers.get("content-type") ?? ""));
    if (i >= 0) { u = new URL(API_GUESSES[i], u.origin); first = tries[i]; }
  }
  if (first.error) {
    add("down", "critical", "The API doesn't answer", `${u.href} didn't respond (${first.error}). Apps and websites that use it get errors.`, first.error === "timeout" ? "The server took over 15 seconds: check it is running and not overloaded." : "Check the server is running, the address is right, and the firewall allows web traffic.");
    return finish(u, issues, { reachable: false });
  }
  const { r: res } = first;
  const h = (n) => res.headers.get(n);
  const status = res.status;

  if (status >= 500) add("status_5xx", "critical", `The API shows a server error (${status})`, "The server answers, but with an error instead of data. Every app using this address is affected.", "Look at the server's error log for the failing request. A recent code or database change is the usual cause.");
  else if (status === 404) add("status_404", "high", "This address was not found (404)", "The address is reachable but nothing is served at this path.", "Check the path (for example /v1/products) and that the route exists.");
  else if (status === 401 || status === 403) add("status_auth", "low", `The API asks for a key or login (${status})`, "That is normal for a private API. We could not look at its answers, so only speed and security were checked.", "To check the answers too, test a public endpoint such as /health or /status.");
  else if (status >= 400) add("status_4xx", "medium", `The API answered with an error (${status})`, "The address responded, but with a client error.", "Check the path and any required parameters.");
  else if (status >= 300) add("status_redirect", "low", `The address redirects (${status})`, `Requests to this address are sent to ${h("location") ?? "another address"}. Apps that don't follow redirects will fail.`, "Give apps the final address, and keep redirects for browsers only.");

  const ct = (h("content-type") ?? "").toLowerCase();
  if (status >= 200 && status < 300) {
    if (/json/.test(ct)) {
      try { JSON.parse(first.body); } catch { add("standards_badjson", "high", "The API says JSON but sends broken data", "The answer is labelled as JSON, but it can't be read as JSON. Apps will crash when they read it.", "Make sure the endpoint returns valid JSON only, with no extra text, warnings or HTML before or after it."); }
    } else if (/html/.test(ct)) {
      // Still a web page here means no API was found at the usual places (homepage) or the path is the website's.
      if (isHome) add("standards_html", "medium", "This is a web page, not an API", "The address is a website's homepage, which answers with HTML. No API answering with data was found at the usual addresses (/api, /api/health, /health, /status).", "Enter the full address of your API (for example https://yourdomain.com/api/health). If this address should be an API, set Content-Type: application/json on its routes.");
      else add("standards_html", "medium", "The address returns a web page, not data", "It answers with HTML, not JSON, so an app expecting data can't read it. This often means the address points at the website instead of the API.", "Check the API path and base address, and set the Content-Type to application/json on API routes.");
    }
    else if (!ct) add("standards_nocontenttype", "low", "No content type", "The answer doesn't say what kind of data it is.", "Send a Content-Type header, such as application/json.");
  }

  // Speed: three calls in a row; the first one already happened.
  const times = [first.ms];
  for (let i = 0; i < 2; i++) { const c = await call(u.href); if (!c.error) times.push(c.ms); }
  const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length), max = Math.max(...times);
  if (avg > 2000) add("speed_slow", "high", "The API is slow", `It took about ${(avg / 1000).toFixed(1)} seconds to answer. Apps feel frozen above 1 second.`, "Add caching, look for slow database queries, and check the server isn't overloaded.");
  else if (avg > 800) add("speed_sluggish", "medium", "The API could be faster", `It took about ${avg} ms on average (slowest ${max} ms). Good APIs answer in under 500 ms.`, "Add caching or an index on the database field this endpoint searches.");
  if (max > 3 * Math.max(avg, 200) && max > 1500) add("speed_uneven", "low", "Answers vary a lot", `The slowest call (${max} ms) was much slower than the others, which points to cold starts or an overloaded server.`, "Keep the server warm and watch its load.");
  const enc = h("content-encoding");
  if (!enc && first.body.length > 2000) add("speed_nocompress", "low", "Answers aren't compressed", `A ${(first.body.length / 1024).toFixed(0)} KB answer was sent uncompressed, which wastes mobile data.`, "Turn on gzip or brotli compression at the web server.");

  // Security
  if (u.protocol === "http:") add("https_none", "high", "The API is used over plain HTTP", "Anything sent to it, including keys and passwords, travels readable by anyone on the way.", "Serve the API over HTTPS only and give apps the https:// address.");
  else {
    const cert = await net.tls(u.hostname).catch(() => null);
    if (cert?.validTo) {
      const days = Math.floor((new Date(cert.validTo) - Date.now()) / 86_400_000);
      if (days < 0) add("cert_expired", "critical", "The security certificate has expired", "Apps will refuse to connect to this API.", "Renew the SSL certificate now.");
      else if (days < 14) add("cert_expiring", "high", `The security certificate expires in ${days} days`, "When it expires, every app using this API stops working.", "Renew it now, and turn on automatic renewal.");
    }
    const plain = await call(`http://${u.host}${u.pathname}`, { redirect: "manual" });
    if (!plain.error && plain.r.status >= 200 && plain.r.status < 300) add("https_nored", "medium", "The API also answers over plain HTTP", "A mistyped http:// address works without protection instead of moving to HTTPS.", "Redirect all http:// requests to https://.");
    if (!h("strict-transport-security")) add("headers_hsts", "low", "No HSTS header", "Browsers aren't told to always use HTTPS for this API.", "Add Strict-Transport-Security: max-age=31536000.");
  }
  if (!/nosniff/i.test(h("x-content-type-options") ?? "")) add("headers_nosniff", "low", "Missing X-Content-Type-Options", "Browsers may guess a data type and run content they shouldn't.", "Add X-Content-Type-Options: nosniff.");
  const leak = [h("x-powered-by"), /\d/.test(h("server") ?? "") ? h("server") : null].filter(Boolean);
  if (leak.length) add("leak_version", "low", "The server reveals what it runs", `The headers say "${leak.join(", ")}". Attackers use version numbers to pick known weaknesses.`, "Remove X-Powered-By and hide version numbers from the Server header.");

  // Browser access (CORS), checked the way a website on another domain would call it.
  const cors = await call(u.href, { headers: { origin: "https://example.com" } });
  const allow = cors.r?.headers.get("access-control-allow-origin");
  if (allow === "*" && /true/i.test(cors.r?.headers.get("access-control-allow-credentials") ?? "")) add("cors_wildcard_creds", "high", "Any website can use your visitors' logins on this API", "The API allows every website to call it with the user's cookies, which lets a malicious site act as the user.", "Allow only your own website addresses, never * together with credentials.");
  else if (allow === "https://example.com") add("cors_reflect", "medium", "The API trusts any website that asks", "It echoes back whatever website calls it, so the browser protection (CORS) is effectively off.", "Keep a fixed list of your own website addresses and allow only those.");
  else if (!allow) add("cors_none", "low", "Websites on other domains can't call this API from the browser", "No CORS headers were sent. That is fine for server-to-server and mobile apps, but a website on another address will be blocked.", "If a website needs this API, allow its address with Access-Control-Allow-Origin.");

  // Does it answer unknown paths properly? A 200 for a path that can't exist hides mistakes in client apps.
  const probe = await call(`${u.origin}/__royalman_probe_${Date.now().toString(36)}`);
  if (!probe.error && probe.r.status === 200) add("notfound_soft", "low", "Unknown addresses answer \"OK\"", "A made-up path returned success, so apps can't tell a typo from a real answer.", "Return 404 with a short JSON error for paths that don't exist.");
  else if (!probe.error && probe.r.status >= 500) add("notfound_error", "medium", "Unknown addresses crash the API", `A made-up path caused a server error (${probe.r.status}) instead of a clean 404.`, "Add a catch-all route that returns 404.");

  return finish(u, issues, { reachable: true, foundFrom: u.href !== entered ? entered : undefined, status, avgMs: avg, maxMs: max, contentType: ct || null, compressed: !!enc });
}

function finish(u, issues, facts) {
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  issues.sort((p, q) => order[p.severity] - order[q.severity]);
  const count = (l) => issues.filter((i) => i.level === l).length;
  const areas = {};
  for (const a of ["Reliability", "Speed", "Security", "Standards"]) areas[a] = scoreOf(issues.filter((i) => i.area === a));
  return { kind: "api", target: `${u.host}${u.pathname === "/" ? "" : u.pathname}`, score: scoreOf(issues), issues, counts: { critical: count("critical"), important: count("important"), minor: count("minor") }, areas, facts };
}
