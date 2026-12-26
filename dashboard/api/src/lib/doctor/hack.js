// AI Website Doctor — signs that a website was hacked, read from what any visitor's browser gets (nothing is changed):
//   - spam put on the page: hidden blocks of links to other websites, gambling/pharmacy spam words in links, the title or
//     the description (the "SEO spam" hack);
//   - harmful code: hidden (encoded) JavaScript that runs itself, crypto-mining scripts;
//   - defacement ("hacked by …") and a home page that suddenly lost most of its text since the last scan;
//   - new outside scripts compared with the ones the owner already accepted;
//   - a redirect to another website that only phone visitors coming from Google get (the most common hidden hack).
// Strong signals only: words like "bet" or "casino" alone are not flagged (a betting website is allowed to use them).

const SPAM = /\b(viagra|cialis|levitra|kamagra|tramadol|xanax|phentermine|slot\s*gacor|situs\s*(?:judi|slot|togel)|judi\s*(?:online|bola|slot)|togel|bandar\s*(?:judi|togel|bola)|replica\s*(?:watches|rolex|handbags)|payday\s*loans?|essay\s*writing\s*service|porn\w*|xxx\s*videos?|escort\s*(?:service|girls)|cheap\s*(?:jerseys|nfl)|buy\s*(?:followers|instagram\s*followers))\b/i;
const DEFACED = /\b(?:h[a4]ck[e3]d|defaced|pwned)\s+by\b/i;
const MINERS = /coinhive|coin-hive|cryptoloot|crypto-loot|webminepool|coinimp|minero\.cc|deepminer|jsecoin|cryptonight\.wasm/i;
const EVIL_JS = [/\beval\s*\(\s*(?:window\.)?(?:atob|unescape|decodeURIComponent|String\.fromCharCode)\s*\(/i, /document\.write\s*\(\s*unescape\s*\(/i, /String\.fromCharCode\(\s*(?:\d+\s*,\s*){60,}/, /\beval\s*\(\s*["'](?:\\x[0-9a-f]{2}){20,}/i];
const HIDDEN = /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px)?\s*[;"']|(?:left|top|text-indent)\s*:\s*-\d{3,}px|height\s*:\s*0(?:px)?\s*;[^"']*overflow\s*:\s*hidden/i;
// Outside scripts any normal website may use (they never count as "new").
const KNOWN_SCRIPTS = /(^|\.)(google|googleapis|gstatic|googletagmanager|google-analytics|googlesyndication|googleadservices|doubleclick|youtube|cloudflare|cloudflareinsights|jsdelivr|unpkg|cdnjs|jquery|bootstrapcdn|facebook|fbcdn|connect\.facebook|twitter|x|linkedin|licdn|instagram|tiktok|paystack|flutterwave|korapay|stripe|paypal|hotjar|clarity|ms|microsoft|bing|tawk|crisp|intercom|hubspot|hs-scripts|mailchimp|wp|wordpress|jetpack|gravatar|shopify|wixstatic|wix|parastorage|squarespace|vimeo|calendly|recaptcha|hcaptcha|fontawesome|typekit|adobe|sentry|vercel|vercel-insights|netlify|royalmancloud)\.[a-z.]+$/i;

const textOf = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
// The part of a name a company owns: shop.example.com.ng → example.com.ng.
export function siteOf(host) {
  const p = String(host || "").toLowerCase().replace(/^www\./, "").split(".");
  if (p.length <= 2) return p.join(".");
  const second = p[p.length - 2];
  return (p[p.length - 1].length === 2 && /^(com|org|net|gov|edu|co|ac|sch|name|mil|ltd|plc|mobi|info)$/.test(second) ? p.slice(-3) : p.slice(-2)).join(".");
}
const hostOf = (u, base) => { try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x.host.toLowerCase() : null; } catch { return null; } };

// What the home page is: kept with each full scan so the next one can see what changed.
export function fingerprint(html, pageUrl) {
  const title = (/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const words = textOf(html).split(" ").filter((w) => /[a-z]{2}/i.test(w)).length;
  const own = siteOf(hostOf(pageUrl) ?? "");
  const scripts = [...new Set([...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map((m) => hostOf(m[1].replace(/&amp;/g, "&"), pageUrl)).filter((h) => h && siteOf(h) !== own))].sort();
  return { title, words, scripts };
}
// Which website builder or CMS it is (for the fix guides), and whether Cloudflare is in front.
export function platformOf(html, headers) {
  const h = (k) => headers?.get?.(k) ?? "";
  const cms = /wp-content\/|wp-includes\/|<meta[^>]+generator[^>]+WordPress/i.test(html) ? "wordpress"
    : /cdn\.shopify\.com|Shopify\.theme|myshopify\.com/i.test(html) ? "shopify"
    : /static\.wixstatic\.com|<meta[^>]+generator[^>]+Wix/i.test(html) ? "wix"
    : /<meta[^>]+generator[^>]+Joomla/i.test(html) ? "joomla"
    : /squarespace\.com|static1\.squarespace/i.test(html) ? "squarespace" : null;
  return { cms, cloudflare: /cloudflare/i.test(h("server")) || !!h("cf-ray") };
}

/** Checks on one home page. prev: the last full scan's fingerprint; known: outside script hosts the owner accepted. */
export function hackChecks(html, pageUrl, { prev = null, known = null } = {}) {
  const issues = [], own = siteOf(hostOf(pageUrl) ?? "");
  const add = (i) => issues.push(i);
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? "";
  const desc = /<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1] ?? "";
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1]?.replace(/<[^>]+>/g, " ") ?? "";

  // Defacement.
  const defaced = [title, h1].find((t) => DEFACED.test(t));
  if (defaced) add({ code: "hack_defaced", severity: "critical", title: "The website shows a \"hacked by\" message", description: `The home page says "${defaced.replace(/\s+/g, " ").trim().slice(0, 120)}". Someone has replaced or changed your page.`, cause: "An attacker got in — usually through an old plugin or theme, or a stolen password — and changed the page.", evidence: { text: defaced.slice(0, 200) }, advice: "Change every password (hosting, website admin, FTP, database), restore a clean backup and update everything." });

  // Spam in what Google shows.
  const spamHead = [title, desc].map((t) => SPAM.exec(t)?.[0]).find(Boolean);
  if (spamHead) add({ code: "hack_spam_title", severity: "critical", title: "Spam words in your Google title or description", description: `Your page title or description contains "${spamHead}". Google shows this text in search results, so customers see spam under your name.`, cause: "This is the \"SEO spam\" hack: an attacker changed your page to advertise their websites.", evidence: { title: title.slice(0, 200), description: desc.slice(0, 300), word: spamHead }, advice: "Restore the real title and description, then remove the hack (see the steps) and ask Google to check again in Search Console." });

  // Links: hidden blocks of outside links, and spam words in outside links.
  const outLinks = (chunk) => [...chunk.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map((m) => ({ host: hostOf(m[1].replace(/&amp;/g, "&"), pageUrl), href: m[1], text: m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() }))
    .filter((l) => l.host && siteOf(l.host) !== own);
  const hidden = [];
  for (const m of html.matchAll(/<(div|span|p|section|ul|font)\b([^>]*\bstyle=["'][^"']*(?:display|visibility|font-size|left|top|text-indent|height)[^>]*)>([\s\S]{0,8000}?)<\/\1>/gi)) {
    const style = /style=["']([^"']*)["']/i.exec(m[2])?.[1] ?? "";
    if (!HIDDEN.test(style + ";")) continue;
    const links = outLinks(m[3]);
    const hosts = new Set(links.map((l) => siteOf(l.host)));
    if (links.some((l) => SPAM.test(l.text) || SPAM.test(l.href)) || hosts.size >= 4) hidden.push(...links);
  }
  const spamLinks = outLinks(html).filter((l) => SPAM.test(l.text) || SPAM.test(l.href));
  const hiddenHrefs = new Set(hidden.map((l) => l.href));
  const bad = [...new Map([...spamLinks, ...hidden].map((l) => [l.href, l])).values()];
  if (bad.length) add({ code: "hack_spam_links", severity: hidden.length ? "critical" : "high", title: hidden.length ? "Hidden spam links on your home page" : "Spam links on your home page",
    description: `${bad.length} link${bad.length > 1 ? "s" : ""} to other websites ${hidden.length ? "are hidden from visitors but read by Google" : "advertise spam"}: ${bad.slice(0, 4).map((l) => `${l.text.slice(0, 40) || "(no text)"} → ${l.host}`).join("; ")}${bad.length > 4 ? "…" : ""}. Google punishes websites that carry them.`,
    cause: "Links like these are almost always added by an attacker (through an old plugin, theme or a stolen password) to sell \"backlinks\".", evidence: { links: bad.slice(0, 20).map((l) => ({ host: l.host, text: l.text.slice(0, 80), hidden: hiddenHrefs.has(l.href) })) },
    advice: "Find and delete the hidden links in your theme or page files, then change your passwords and update everything." });

  // Harmful scripts.
  const inline = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const srcs = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map((m) => m[1]);
  const miner = [...srcs, ...inline].map((s) => MINERS.exec(s)?.[0]).find(Boolean);
  if (miner) add({ code: "hack_miner", severity: "critical", title: "A crypto-mining script runs on your website", description: `The page loads "${miner}", which uses your visitors' phones and computers to mine cryptocurrency. Their devices slow down and browsers may block your website.`, cause: "Mining scripts are added by attackers or by a compromised plugin.", evidence: { found: miner }, advice: "Remove the script from your theme or plugins, change your passwords and update everything." });
  const evil = inline.map((s) => { const p = EVIL_JS.find((r) => r.test(s)); return p ? (p.exec(s)?.[0] ?? "").slice(0, 80) : null; }).filter(Boolean);
  if (evil.length) add({ code: "hack_hidden_code", severity: "high", title: "Hidden code that runs itself", description: `The page contains scrambled JavaScript that decodes and runs itself (${evil[0]}…). Real website code almost never hides like this; injected code often sends visitors to scam websites.`, cause: "Most likely injected by an attacker into a theme, plugin or the database.", evidence: { samples: evil.slice(0, 3) }, advice: "Find the code in your theme files, plugins or posts and remove it; a security plugin or your host can scan the files." });

  const fp = fingerprint(html, pageUrl);
  // A page that suddenly lost most of its text, with a new title.
  if (prev?.words >= 150 && fp.words < prev.words * 0.2 && prev.title && fp.title !== prev.title)
    add({ code: "content_changed", severity: "medium", title: "Your home page changed a lot since the last scan", description: `It had about ${prev.words} words and the title "${prev.title.slice(0, 80)}"; now it has ${fp.words} words and the title "${fp.title.slice(0, 80) || "(none)"}".`, cause: "If you didn't change it, the website may have been replaced (hacked) or a broken update emptied the page.", evidence: { before: prev, now: { title: fp.title, words: fp.words } }, advice: "Open your website and check it looks right. If it doesn't, restore your last good backup." });
  // Outside scripts the owner hasn't accepted (the first scan's scripts are accepted by themselves).
  if (known) {
    const fresh = fp.scripts.filter((h) => !known.includes(h) && !KNOWN_SCRIPTS.test(h));
    if (fresh.length) add({ code: "scripts_new", severity: "medium", title: `New outside script${fresh.length > 1 ? "s" : ""} on your home page`, description: `Your page now loads code from ${fresh.join(", ")}, which wasn't there before. If you or your developer added ${fresh.length > 1 ? "them" : "it"}, press "These are mine". If not, someone may have changed your website.`, cause: "A new plugin, chat widget or advert — or code injected by an attacker.", evidence: { hosts: fresh }, advice: "Check with whoever manages your website. Remove scripts nobody recognises." });
  }
  return { issues, fingerprint: fp };
}

// A redirect that only phone visitors arriving from Google get (cloaked mobile redirect).
export const PHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
export function phoneRedirectIssue(domain, phone, desktopUrl = null) {
  if (!phone || phone.error || phone.loop || !phone.url) return null;
  if (desktopUrl && siteOf(hostOf(desktopUrl)) !== siteOf(domain)) return null; // computers are sent away too: not phone-only
  const to = hostOf(phone.url);
  const meta = /<meta[^>]+http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"'>\s]+)/i.exec(phone.text || "")?.[1];
  const metaTo = meta ? hostOf(meta, phone.url) : null;
  const away = [to, metaTo].find((h) => h && siteOf(h) !== siteOf(domain));
  if (!away) return null;
  return { code: "hack_phone_redirect", severity: "critical", title: "Phone visitors are sent to another website", description: `When someone opens ${domain} on a phone from a Google search, they end up on ${away} instead of your website. Computer visitors (and you) may never see it.`, cause: "This is a common hidden hack: injected code or a changed .htaccess file sends only phone visitors from Google to scam or adult websites.", evidence: { chain: (phone.chain ?? []).slice(0, 8), landed: away }, advice: "Check .htaccess and your theme/plugin files for redirects to that website, remove them, then change all passwords." };
}
