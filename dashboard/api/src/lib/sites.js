// Site Builder (migration 012_sites.sql): customers fill in a form, pick a template, and publish a one-page website at
// <slug>.<APPS_BASE_DOMAIN>. A site is data, not code — this file turns the data into one HTML page.
//
// Safety: every customer value is escaped; there is no raw HTML, no customer script, no customer URL except image ids
// (UUIDs served by us), social handles (we build the link) and phone numbers (digits only). Pages carry a strict CSP
// (router.js) with no scripts at all.
import { z } from "zod";

export const MAX_SITES_PER_CUSTOMER = 1;
export const MAX_IMAGES_PER_CUSTOMER = 40;
export const MAX_IMAGE_BYTES = 700 * 1024;
// Free sites show the first 8 photos and 20 items (no item photos, no extra pages) and the "Made with" badge.
// Website Pro (paid, migration 013_site_pro.sql) lifts that. Prices in kobo; SITE_PRO_MONTHLY_NGN / _ANNUAL_NGN override.
export const FREE_LIMITS = { gallery: 8, services: 20 };
export const PRO_LIMITS = { gallery: 24, services: 60, pages: 4 };
export const sitePrices = (env = process.env) => ({
  monthly: (Number(env.SITE_PRO_MONTHLY_NGN) || 2500) * 100,
  annual: (Number(env.SITE_PRO_ANNUAL_NGN) || 25000) * 100,
});
export const isPro = (s, now = Date.now()) => !!s?.pro_until && new Date(s.pro_until).getTime() > now;

// Names that must never be a customer site: our own hosts, and anything that could pass as us, a bank or a big brand.
const RESERVED = new Set(["www", "cloud", "admin", "api", "mail", "status", "my", "app", "apps", "portal", "dashboard", "help", "support", "billing",
  "shop", "store", "blog", "docs", "ns1", "ns2", "smtp", "imap", "pop", "ftp", "test", "dev", "staging", "cdn", "static", "assets", "vpn", "forex",
  "login", "signin", "account", "accounts", "secure", "verify", "payment", "payments", "pay", "invoice", "webmail", "email", "sites", "site", "builder"]);
const BRANDS = ["royalman", "korapay", "paystack", "flutterwave", "paypal", "google", "facebook", "instagram", "whatsapp", "apple", "microsoft",
  "bank", "gtbank", "firstbank", "zenith", "access", "uba", "opay", "palmpay", "moniepoint", "kuda", "cbn", "efcc", "nnpc", "jamb", "waec"];

export function slugProblem(slug, appIds = []) {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/.test(slug)) return "use 3–30 letters, numbers or dashes (no dash at the start or end)";
  if (slug.includes("--")) return "no double dashes";
  if (RESERVED.has(slug) || appIds.includes(slug)) return "this name is taken";
  if (BRANDS.some((b) => slug.includes(b))) return "this name isn't allowed (it looks like another company's)";
  return null;
}

export const TEMPLATES = {
  boutique: { name: "Boutique", for: "Shops, fashion, beauty, gifts", color: "#B0306A", listTitle: "Our products" },
  food: { name: "Kitchen", for: "Restaurants, food, catering, bakeries", color: "#D9480F", listTitle: "Our menu" },
  pro: { name: "Professional", for: "Services, consultants, clinics, agencies", color: "#1F5FBF", listTitle: "Our services" },
  beauty: { name: "Glow", for: "Salons, spas, barbers, makeup artists", color: "#9B4F96", listTitle: "Our treatments" },
  community: { name: "Gather", for: "Churches, mosques, schools, clubs, events", color: "#0F766E", listTitle: "What we do" },
  personal: { name: "Profile", for: "Freelancers, artists, coaches, CVs", color: "#1E293B", listTitle: "What I offer" },
};

const id = z.string().uuid();
const text = (max) => z.string().trim().max(max).default("");
const handle = z.string().trim().max(60).regex(/^@?[A-Za-z0-9._-]*$/, "only the handle, e.g. @adasfabrics").transform((s) => s.replace(/^@/, "")).default("");
export const contentSchema = z.object({
  name: z.string().trim().min(2, "add your business name").max(60),
  tagline: text(120),
  about: text(1500),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  logo: id.nullable().default(null),
  hero: id.nullable().default(null),
  gallery: z.array(id).max(PRO_LIMITS.gallery).default([]),
  services: z.array(z.object({ name: z.string().trim().min(1).max(60), price: text(30), description: text(200), image: id.nullable().default(null), soldOut: z.boolean().default(false) })).max(PRO_LIMITS.services).default([]),
  pages: z.array(z.object({ title: z.string().trim().min(2, "give each page a title").max(40), body: text(5000), image: id.nullable().default(null) })).max(PRO_LIMITS.pages).default([]),
  hours: text(400),
  address: text(200),
  phone: z.string().trim().max(30).regex(/^[0-9+()\s-]*$/, "phone: numbers only").default(""),
  whatsapp: z.string().trim().max(30).regex(/^[0-9+()\s-]*$/, "WhatsApp: numbers only").default(""),
  email: z.union([z.literal(""), z.string().trim().email().max(100)]).default(""),
  instagram: handle, facebook: handle, tiktok: handle,
  contactForm: z.boolean().default(true),
  // Google Search Console "HTML tag" check: only the code inside content="…".
  googleVerification: z.string().trim().max(100).regex(/^[A-Za-z0-9_-]*$/, "paste only the code from Google's tag").default(""),
});
const STARTER_TAGLINES = { boutique: "Quality you can feel", food: "Fresh food, made with love", pro: "Reliable service you can count on",
  beauty: "Look good, feel amazing", community: "Everyone is welcome", personal: "Let's work together" };
export const starterContent = (name, template) => contentSchema.parse({
  name, tagline: STARTER_TAGLINES[template] ?? STARTER_TAGLINES.pro,
  about: "", services: [], contactForm: true,
});

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const digits = (s) => String(s || "").replace(/\D/g, "");
// Nigerian numbers written locally (0803…) become international (234803…) for wa.me and tel: links.
export const intl = (s) => { const d = digits(s); return d.length === 11 && d.startsWith("0") ? `234${d.slice(1)}` : d; };
function contrast(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#111" : "#fff";
}
const nl2br = (s) => esc(s).replace(/\n/g, "<br>");

const THEMES = {
  boutique: { font: `Georgia, "Times New Roman", serif`, body: `-apple-system, "Segoe UI", Roboto, sans-serif`, bg: "#FFF9F7", ink: "#2B1D22", soft: "#7A6168", card: "#fff", line: "#F0E1E4", radius: "18px", heroAlign: "center" },
  food: { font: `"Trebuchet MS", "Segoe UI", sans-serif`, body: `-apple-system, "Segoe UI", Roboto, sans-serif`, bg: "#FFFBF5", ink: "#2A1A0E", soft: "#7B6450", card: "#fff", line: "#F2E4D3", radius: "14px", heroAlign: "left" },
  beauty: { font: `Georgia, "Times New Roman", serif`, body: `-apple-system, "Segoe UI", Roboto, sans-serif`, bg: "#FCF8FB", ink: "#2C1A2B", soft: "#7A6378", card: "#fff", line: "#F0E3EE", radius: "26px", heroAlign: "center" },
  community: { font: `"Trebuchet MS", "Segoe UI", sans-serif`, body: `-apple-system, "Segoe UI", Roboto, sans-serif`, bg: "#F4FAF9", ink: "#0F2A27", soft: "#56716D", card: "#fff", line: "#DAEAE7", radius: "12px", heroAlign: "center" },
  personal: { font: `-apple-system, "Segoe UI", Roboto, sans-serif`, body: `-apple-system, "Segoe UI", Roboto, sans-serif`, bg: "#FFFFFF", ink: "#0F172A", soft: "#64748B", card: "#F8FAFC", line: "#E2E8F0", radius: "6px", heroAlign: "left" },
  pro: { font: `-apple-system, "Segoe UI", Roboto, sans-serif`, body: `-apple-system, "Segoe UI", Roboto, sans-serif`, bg: "#F6F8FB", ink: "#0F1B2D", soft: "#5A6B80", card: "#fff", line: "#E2E8F0", radius: "10px", heroAlign: "left" },
};

// Extra pages live at /p/<slug>; slugs come from the titles ("Our work" → our-work), numbered if two match.
export function pageSlugs(pages) {
  const seen = new Map();
  return pages.map((p) => {
    const b = p.title.toLowerCase().replace(/['’`]/g, "").normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "page";
    const n = (seen.get(b) ?? 0) + 1; seen.set(b, n);
    return n === 1 ? b : `${b}-${n}`;
  });
}
// Every photo id a site uses (to check the customer owns them).
export const imageIds = (c) => [c.logo, c.hero, ...c.gallery, ...c.services.map((s) => s.image), ...c.pages.map((p) => p.image)].filter(Boolean);

// opts: { imgBase: "https://royalmancloud.com", preview: bool, sent: bool, pro: bool, page: "<page slug>", url }
// Returns null when opts.page names a page that doesn't exist.
// For AI assistants and Google (GEO / AEO): the business card as schema.org data, only from what the owner typed in.
export function businessSchema(c, { url = "", imgBase = "" } = {}) {
  const tel = intl(c.phone);
  const same = [c.instagram && `https://instagram.com/${c.instagram}`, c.facebook && `https://facebook.com/${c.facebook}`, c.tiktok && `https://tiktok.com/@${c.tiktok}`].filter(Boolean);
  const data = {
    "@context": "https://schema.org", "@type": c.address ? "LocalBusiness" : "Organization", name: c.name,
    ...(c.tagline || c.about ? { description: (c.about || c.tagline).slice(0, 500) } : {}),
    ...(url ? { url } : {}), ...(tel ? { telephone: `+${tel}` } : {}), ...(c.email ? { email: c.email } : {}),
    ...(c.address ? { address: c.address } : {}), ...(c.hours ? { openingHours: c.hours.replace(/\s+/g, " ").slice(0, 200) } : {}),
    ...(c.logo ? { logo: `${imgBase}/api/public/site-images/${c.logo}` } : {}), ...(c.hero ? { image: `${imgBase}/api/public/site-images/${c.hero}` } : {}),
    ...(same.length ? { sameAs: same } : {}),
    ...(c.services.length ? { makesOffer: c.services.slice(0, 30).map((x) => ({ "@type": "Offer", itemOffered: { "@type": "Service", name: x.name, ...(x.description ? { description: x.description } : {}) }, ...(x.price ? { description: `Price: ${x.price}` } : {}) })) } : {}),
  };
  // Inside <script>: "<" written as \u003c so nothing a customer typed can close the tag.
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

// /llms.txt for a builder site: a plain summary for AI assistants, only from the owner's own content.
export function siteLlms(raw, url, { pro = false } = {}) {
  const c = contentSchema.parse(raw);
  const tel = intl(c.phone), wa = intl(c.whatsapp);
  const lines = [`# ${c.name}`, "", c.tagline ? `> ${c.tagline}` : null, c.tagline ? "" : null, c.about || null, c.about ? "" : null,
    c.address ? `Address: ${c.address}` : null, c.hours ? `Opening hours: ${c.hours.replace(/\s+/g, " ")}` : null,
    tel ? `Phone: +${tel}` : null, wa ? `WhatsApp: https://wa.me/${wa}` : null, c.email ? `Email: ${c.email}` : null, `Website: ${url}`];
  const services = (pro ? c.services : c.services.slice(0, FREE_LIMITS.services)).filter((x) => !x.soldOut);
  if (services.length) lines.push("", "## What we offer", ...services.map((x) => `- ${x.name}${x.price ? ` (${x.price})` : ""}${x.description ? `: ${x.description}` : ""}`));
  const slugs = pageSlugs(c.pages);
  if (pro && c.pages.length) lines.push("", "## Pages", ...c.pages.map((p, i) => `- [${p.title}](${url.replace(/\/$/, "")}/p/${slugs[i]})`));
  return `${lines.filter((l) => l !== null).join("\n").replace(/\n{3,}/g, "\n\n")}\n`;
}

export function renderSite(template, raw, opts = {}) {
  let c = contentSchema.parse(raw);
  if (!opts.pro) c = { ...c, gallery: c.gallery.slice(0, FREE_LIMITS.gallery), services: c.services.slice(0, FREE_LIMITS.services).map((x) => ({ ...x, image: null })), pages: [] };
  const slugs = pageSlugs(c.pages);
  const pageIdx = opts.page ? slugs.indexOf(opts.page) : -1;
  if (opts.page && pageIdx < 0) return null;
  const home = pageIdx < 0 ? "" : "/"; // section links point back to the home page from an extra page
  const t = TEMPLATES[template] ? template : "pro";
  const th = THEMES[t];
  const color = c.color || TEMPLATES[t].color;
  const on = contrast(color);
  const img = (i) => `${opts.imgBase ?? ""}/api/public/site-images/${i}`;
  const wa = intl(c.whatsapp);
  const tel = intl(c.phone);
  const waLink = wa ? `https://wa.me/${wa}?text=${encodeURIComponent(`Hello ${c.name}, I found you on your website.`)}` : "";
  const desc = (c.tagline || c.about || c.name).slice(0, 160);
  const sections = [];

  const nav = [["about", c.about], ["list", c.services.length], ["gallery", c.gallery.length], ["visit", c.address || c.hours], ["contact", true]]
    .filter(([, v]) => v).map(([k]) => `<a href="${home}#${k}">${{ about: "About", list: (([w]) => w[0].toUpperCase() + w.slice(1))([TEMPLATES[t].listTitle.replace(/^Our /, "")]), gallery: "Photos", visit: "Visit", contact: "Contact" }[k]}</a>`).join("") + c.pages.map((p, i) => `<a href="/p/${slugs[i]}"${i === pageIdx ? ' aria-current="page"' : ""}>${esc(p.title)}</a>`).join("");

  if (c.about) sections.push(`<section id="about" class="wrap about"><h2>${t === "personal" ? "About me" : "About us"}</h2><p>${nl2br(c.about)}</p></section>`);
  if (c.services.length) {
    sections.push(`<section id="list" class="wrap"><h2>${TEMPLATES[t].listTitle}</h2><div class="items">${c.services.map((s) => `
      <div class="item">${s.image ? `<img class="pic" src="${img(s.image)}" alt="" loading="lazy">` : ""}<div class="row"><h3>${esc(s.name)}</h3>${s.price ? `<span class="price">${esc(s.price)}</span>` : ""}</div>${s.description ? `<p>${esc(s.description)}</p>` : ""}${s.soldOut ? `<p class="soldout">Sold out</p>` : wa ? `<a class="order" href="https://wa.me/${wa}?text=${encodeURIComponent(`Hello ${c.name}, I'd like to order: ${s.name}${s.price ? ` (${s.price})` : ""}`)}" rel="noopener" target="_blank">Order on WhatsApp</a>` : ""}</div>`).join("")}</div>
      ${waLink ? `<p class="center"><a class="btn" href="${waLink}" rel="noopener" target="_blank">Order on WhatsApp</a></p>` : ""}</section>`);
  }
  if (c.gallery.length) sections.push(`<section id="gallery" class="wrap"><h2>Photos</h2><div class="gallery">${c.gallery.map((g) => `<img src="${img(g)}" alt="" loading="lazy">`).join("")}</div></section>`);
  if (c.address || c.hours) {
    const map = c.address ? (opts.preview
      ? `<div class="map ph">Map of ${esc(c.address)} shows here on your live site</div>`
      : `<iframe class="map" title="Map" loading="lazy" referrerpolicy="no-referrer" src="https://www.google.com/maps?q=${encodeURIComponent(c.address)}&output=embed"></iframe>`) : "";
    sections.push(`<section id="visit" class="wrap visit"><div><h2>Visit us</h2>${c.address ? `<p class="addr">📍 ${esc(c.address)}</p>` : ""}${c.hours ? `<h3>Opening hours</h3><p>${nl2br(c.hours)}</p>` : ""}</div>${map}</section>`);
  }
  const ways = [
    waLink && `<a class="way" href="${waLink}" target="_blank" rel="noopener">💬 WhatsApp</a>`,
    tel && `<a class="way" href="tel:+${tel}">📞 ${esc(c.phone)}</a>`,
    c.email && `<a class="way" href="mailto:${esc(c.email)}">✉️ ${esc(c.email)}</a>`,
  ].filter(Boolean).join("");
  const form = c.contactForm ? (opts.sent
    ? `<div class="sent">Thank you — your message was sent. We'll get back to you soon.</div>`
    : `<form method="post" action="/_contact" class="form">
        <input name="name" required maxlength="80" placeholder="Your name" autocomplete="name">
        <input name="reply" required maxlength="120" placeholder="Your phone or email" autocomplete="tel">
        <textarea name="message" required maxlength="2000" rows="4" placeholder="Your message"></textarea>
        <input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
        <button class="btn" type="submit"${opts.preview ? " disabled" : ""}>Send message</button></form>`) : "";
  sections.push(`<section id="contact" class="wrap contact"><h2>Get in touch</h2><div class="ways">${ways}</div>${form}</section>`);

  const socials = [["instagram", "Instagram", "https://instagram.com/"], ["facebook", "Facebook", "https://facebook.com/"], ["tiktok", "TikTok", "https://tiktok.com/@"]]
    .filter(([k]) => c[k]).map(([k, l, base]) => `<a href="${base}${encodeURIComponent(c[k])}" target="_blank" rel="noopener">${l}</a>`).join(" · ");

  const pageMain = (p) => `<section class="hero page-hero"><div class="wrap"><h1>${esc(p.title)}</h1></div></section>
<section class="wrap page-body">${p.image ? `<img src="${img(p.image)}" alt="">` : ""}<p>${nl2br(p.body)}</p>
${waLink ? `<p><a class="btn" href="${waLink}" target="_blank" rel="noopener">Chat on WhatsApp</a></p>` : `<p><a class="btn" href="/#contact">Contact us</a></p>`}</section>`;
  const hero = c.hero ? `background-image:linear-gradient(rgba(0,0,0,.45),rgba(0,0,0,.55)),url('${img(c.hero)}');` : "";
  const css = `*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:${th.bg};color:${th.ink};font:16px/1.6 ${th.body};-webkit-font-smoothing:antialiased}
img{max-width:100%;display:block}a{color:${color}}h1,h2,h3{font-family:${th.font};line-height:1.2;margin:0 0 .5em}h2{font-size:clamp(24px,4vw,32px)}h3{font-size:18px}
.wrap{max-width:1080px;margin:0 auto;padding:56px 20px}.center{text-align:center}
header{position:sticky;top:0;z-index:5;background:${th.bg}ee;backdrop-filter:blur(8px);border-bottom:1px solid ${th.line}}
.bar{max-width:1080px;margin:0 auto;padding:12px 20px;display:flex;align-items:center;gap:16px}.brand{display:flex;align-items:center;gap:10px;font-weight:700;color:${th.ink};text-decoration:none;font-family:${th.font};font-size:19px;min-width:0}
.brand img{width:40px;height:40px;object-fit:cover;border-radius:10px}.brand span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
nav{margin-left:auto;display:flex;gap:18px}nav a{color:${th.soft};text-decoration:none;font-size:15px}nav a:hover{color:${color}}
.btn{display:inline-block;background:${color};color:${on};padding:13px 22px;border-radius:${th.radius};text-decoration:none;font-weight:700;border:0;font-size:16px;cursor:pointer}
.btn.ghost{background:transparent;color:inherit;box-shadow:inset 0 0 0 2px currentColor}
.hero{${hero}background-color:${hero ? "#222" : color};background-size:cover;background-position:center;color:${hero ? "#fff" : on}}
.hero .wrap{padding:${t === "pro" ? "88px" : "110px"} 20px;text-align:${th.heroAlign}}.hero h1{font-size:clamp(34px,7vw,60px);margin-bottom:12px}
.hero p{font-size:clamp(17px,2.4vw,21px);opacity:.92;max-width:640px;${th.heroAlign === "center" ? "margin:0 auto 28px" : "margin:0 0 28px"}}
.hero .btn{background:${hero ? color : on};color:${hero ? on : color};margin:4px 8px 4px 0}.hero .btn.ghost{background:transparent;color:inherit}
.about p{font-size:18px;max-width:760px;color:${th.soft}}
.items{display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(min(280px,100%),1fr))}
.item{background:${th.card};border:1px solid ${th.line};border-radius:${th.radius};padding:20px}.item .row{display:flex;justify-content:space-between;gap:12px;align-items:baseline}.item h3{margin:0}
.item p{margin:8px 0 0;color:${th.soft};font-size:15px}.item .order{display:inline-block;margin-top:12px;padding:8px 14px;border-radius:999px;background:#25D366;color:#fff;font-weight:700;font-size:14px;text-decoration:none}.item .soldout{display:inline-block;margin-top:12px;padding:4px 10px;border-radius:999px;background:${th.line};color:${th.soft};font-weight:700;font-size:13px}.price{font-weight:800;color:${color};white-space:nowrap}
.gallery{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(min(220px,100%),1fr))}.gallery img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:${th.radius}}
.visit{display:grid;gap:28px;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));align-items:start}.addr{font-size:17px}
.map{width:100%;height:300px;border:0;border-radius:${th.radius};background:${th.line}}.map.ph{display:grid;place-items:center;color:${th.soft};text-align:center;padding:20px}
.form{max-width:640px}.ways{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:22px}.way{background:${th.card};border:1px solid ${th.line};border-radius:999px;padding:10px 16px;text-decoration:none;color:${th.ink};overflow-wrap:anywhere}
.form{display:grid;gap:10px}.form input,.form textarea{font:inherit;padding:12px 14px;border:1px solid ${th.line};border-radius:${th.radius};background:${th.card};color:${th.ink};width:100%}
.hp{position:absolute;left:-9999px;width:1px;height:1px}.sent{background:${th.card};border:1px solid ${color};border-radius:${th.radius};padding:18px}
footer{border-top:1px solid ${th.line};color:${th.soft};font-size:14px}footer .wrap{padding:28px 20px;display:flex;flex-wrap:wrap;gap:10px 20px;justify-content:space-between}footer a{color:${th.soft}}
.made{font-size:12px;opacity:.8}.wa{position:fixed;right:18px;bottom:18px;background:#25D366;color:#fff;width:58px;height:58px;border-radius:50%;display:grid;place-items:center;font-size:28px;text-decoration:none;box-shadow:0 6px 20px rgba(0,0,0,.25);z-index:9}
section.wrap+section.wrap{padding-top:8px}
.item .pic{width:calc(100% + 40px);max-width:none;margin:-20px -20px 14px;aspect-ratio:4/3;object-fit:cover;border-radius:${th.radius} ${th.radius} 0 0}
.page-hero .wrap{padding:64px 20px 40px}.page-body{font-size:18px;max-width:760px}.page-body img{border-radius:${th.radius};margin:0 0 24px;width:100%;max-height:520px;object-fit:cover}
nav a[aria-current]{color:${color};font-weight:700}
@media (max-width:640px){nav{display:none}.wrap{padding:40px 16px}.hero .wrap{padding:72px 16px}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${pageIdx >= 0 ? `${esc(c.pages[pageIdx].title)} — ` : ""}${esc(c.name)}${pageIdx < 0 && c.tagline ? ` — ${esc(c.tagline)}` : ""}</title><meta name="description" content="${esc(desc)}"><meta name="theme-color" content="${color}">
<meta property="og:title" content="${esc(c.name)}"><meta property="og:description" content="${esc(desc)}">${c.hero ? `<meta property="og:image" content="${img(c.hero)}">` : ""}${opts.url ? `<link rel="canonical" href="${esc(opts.url)}">` : ""}
${pageIdx < 0 ? `<script type="application/ld+json">${businessSchema(c, { url: opts.url ?? "", imgBase: opts.imgBase ?? "" })}</script>` : ""}${c.logo ? `<link rel="icon" href="${img(c.logo)}">` : ""}${c.googleVerification ? `<meta name="google-site-verification" content="${esc(c.googleVerification)}">` : ""}<style>${css}</style></head><body>
<header><div class="bar"><a class="brand" href="${home || "#top"}">${c.logo ? `<img src="${img(c.logo)}" alt="">` : ""}<span>${esc(c.name)}</span></a><nav>${nav}</nav></div></header>
<main id="top">${pageIdx >= 0 ? pageMain(c.pages[pageIdx]) : `<section class="hero"><div class="wrap"><h1>${esc(c.name)}</h1>${c.tagline ? `<p>${esc(c.tagline)}</p>` : ""}
${waLink ? `<a class="btn" href="${waLink}" target="_blank" rel="noopener">Chat on WhatsApp</a>` : ""}${tel ? `<a class="btn ghost" href="tel:+${tel}">Call us</a>` : ""}${!waLink && !tel ? `<a class="btn" href="#contact">Contact us</a>` : ""}</div></section>
${sections.join("\n")}`}</main>
<footer><div class="wrap"><span>© ${new Date().getFullYear()} ${esc(c.name)}${socials ? ` · ${socials}` : ""}</span>${opts.pro ? "" : `<a class="made" href="https://royalmancloud.com/website-builder" target="_blank" rel="noopener">Made with Royalman Cloud</a>`}</div></footer>
${waLink ? `<a class="wa" href="${waLink}" target="_blank" rel="noopener" aria-label="Chat on WhatsApp">💬</a>` : ""}
</body></html>`;
}

// Content-Security-Policy for a published site: no scripts at all; images only from us; Google Maps embed only.
export const siteCsp = (imgOrigin) => `default-src 'none'; img-src 'self' ${imgOrigin} data:; style-src 'unsafe-inline'; frame-src https://www.google.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;

export function imageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}
