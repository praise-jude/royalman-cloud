// LeadFinder AI: businesses that need digital work, found and checked by us, released to approved developers in
// batches (every 72 hours by default). Runs in the admin worker (routes/leadfinder-admin.js adds the check).
//
//   1. find      a saved search ("law firms in Abuja") goes to Google Maps. From Google we keep only the place id and
//                use the website address to visit the business's OWN website — Google's terms don't allow keeping or
//                passing on its names, phones or addresses. The owner can also add a business by its website.
//   2. inspect   the website is checked with our SEO scanner (public addresses only, never our own network) and its
//                home and contact pages are read for the business's name, email and phone. Only what the check
//                confirms is a finding; services we suggest from them are recommendations.
//   3. score     0-100 with the reasons shown. Leads wait for the owner's approval (or are approved by themselves
//                above a score, if the owner turns that on).
//   4. release   every N hours the best approved leads are released and approved developers are told.
//   5. claim     a developer reserves a lead (exclusive: one developer; shared: up to N), records contact, proposal
//                and outcome. A claim nobody acts on expires and the lead is free again for others.
// Nothing here sends a message to a business: developers send their own, after editing the AI draft.
import { publicNet, runSeoScan, normaliseDomain } from "./seo-scan.js";
import { emailIn, ownDomain } from "./leads.js";
import { walletMove } from "./vtu.js";
import { AUTO_SEARCHES, countryName, countryOf, isCountry, waNumber } from "./leadfinder-search.js";

export const DEFAULTS = {
  on: false,              // the whole engine (finding, checking, releasing)
  open: false,            // developers can apply and use it
  release_hours: 72,
  batch_size: 20,
  claims_per_cycle: 5,    // beta plan: claims per developer per release cycle
  claim_days: 7,          // a claim not marked contacted within this many days expires
  shared_max: 3,          // developers per shared lead
  min_score: 50,          // leads below this aren't released
  auto_approve: false,    // approve leads at or above min_score without the owner's review
  auto_search: true,      // when no saved search is due, start the next one from AUTO_SEARCHES (same daily Google allowance)
  daily_searches: 3,      // Google Maps searches a day (they cost money beyond Google's free allowance)
  stale_days: 30,         // released leads nobody claimed are archived after this
  drafts_per_day: 30,     // AI drafts per developer per day
  free_claims: 1,         // each developer's first lead(s) are free
  claim_price: 0,         // kobo per lead beyond the plan's monthly leads, from the wallet; 0 = no extra leads, upgrade instead
  // Monthly plans, paid from the wallet. leads = free claims a month; emails = autopilot emails a month.
  plans: {
    free: { name: "Free", price: 0, leads: 20, emails: 50 },
    starter: { name: "Starter", price: 990000, leads: 100, emails: 1000 },
    growth: { name: "Growth", price: 2990000, leads: 400, emails: 5000 },
    pro: { name: "Pro", price: 7990000, leads: 1500, emails: 20000 },
  },
  // Autopilot (lib/leadfinder-autopilot.js): the owner's master switch, follow-up days, and safety limits.
  autopilot_on: false,
  follow_up_days: [3, 7], // follow-ups this many days after the first email
  autopilot_daily_max: 200, // first emails a day across everyone, to protect the sending domain
  warmup: true,           // start a new sending domain slowly (lib/leadfinder-autopilot.js warmupLimit)
  review_links: { google: "", trustpilot: "", g2: "" },
};
export const PLAN_KEYS = ["free", "starter", "growth", "pro"];
export const SKILLS = { website: "Websites", ecommerce: "E-commerce", mobile_app: "Mobile apps", software: "Software", seo: "SEO", hosting: "Hosting & domains", maintenance: "Website maintenance" };
export const ACTIVE = ["claimed", "contacted", "responded", "interested", "proposal_sent", "negotiating", "won"];
export const STAGES = ["claimed", "contacted", "responded", "interested", "proposal_sent", "negotiating", "won", "lost"];

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const ngnText = (k) => `₦${(Number(k) / 100).toLocaleString("en-NG")}`;

export async function lfSettings(db) {
  const v = (await db.query("SELECT value FROM settings WHERE key = 'leadfinder'")).rows[0]?.value ?? {};
  const plans = Object.fromEntries(PLAN_KEYS.map((k) => [k, { ...DEFAULTS.plans[k], ...(v.plans?.[k] ?? {}) }]));
  return { ...DEFAULTS, ...v, plans, review_links: { ...DEFAULTS.review_links, ...(v.review_links ?? {}) } };
}
// A developer's plan right now: a paid plan only while it's paid up.
export function planOf(dev, s) {
  const key = dev && PLAN_KEYS.includes(dev.plan) && dev.plan !== "free" && dev.plan_until && new Date(dev.plan_until) > new Date() ? dev.plan : "free";
  return { key, ...s.plans[key] };
}
// Start of this month in Lagos time.
const MONTH = "(date_trunc('month', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos')";
export async function monthUse(db, customerId) {
  const { rows: [r] } = await db.query(`SELECT (SELECT count(*)::int FROM lf_claims WHERE customer_id = $1 AND claimed_at >= ${MONTH}) AS leads,
    (SELECT count(*)::int FROM lf_outreach WHERE customer_id = $1 AND status = 'sent' AND sent_at >= ${MONTH}) AS emails`, [customerId]);
  return r;
}
export async function saveSettings(db, patch) {
  const next = { ...(await lfSettings(db)), ...patch };
  await db.query("INSERT INTO settings (key, value) VALUES ('leadfinder', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(next)]);
  return next;
}
export const mapsLink = (placeId) => (placeId ? `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(placeId)}` : null);

// ---------- 1. find ----------
const today = () => new Date().toISOString().slice(0, 10);
async function takeSearch(db, max) {
  const { rows } = await db.query(`INSERT INTO settings (key, value) VALUES ('lf_searches_today', jsonb_build_object('day', $1::text, 'n', 1))
    ON CONFLICT (key) DO UPDATE SET value = CASE WHEN settings.value->>'day' = $1 THEN jsonb_set(settings.value, '{n}', to_jsonb((settings.value->>'n')::int + 1)) ELSE jsonb_build_object('day', $1::text, 'n', 1) END
    WHERE settings.value->>'day' <> $1 OR (settings.value->>'n')::int < $2 RETURNING 1`, [today(), max]);
  return rows.length > 0;
}

// The next built-in search nobody has run yet (lib/leadfinder-search.js AUTO_SEARCHES), saved so the owner sees it.
async function nextAutoSearch(db) {
  const { rows } = await db.query("SELECT industry, city, country FROM lf_searches");
  const seen = new Set(rows.map((r) => `${r.industry}|${r.city}|${r.country}`.toLowerCase()));
  const q = AUTO_SEARCHES.find((a) => !seen.has(`${a.industry}|${a.city}|${a.country}`.toLowerCase()));
  if (!q) return null;
  const { rows: [r] } = await db.query("INSERT INTO lf_searches (industry, city, country) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING *", [q.industry, q.city, q.country]);
  return r ?? null;
}

// Runs one saved search (the one waiting longest, at most once a day each), or the next built-in one when none is due.
// A search that finds nothing new is paused: Google gives the same top 20 again, so running it daily only wastes the
// allowance (the owner can turn it back on). Returns how many new leads it added.
export async function discover(ctx, { searchId = null } = {}) {
  const { db } = ctx;
  const s = await lfSettings(db);
  const key = ctx.cfg?.google?.placesKey;
  if (!key) throw fail(409, "The Google key isn't set on the server (GOOGLE_PLACES_API_KEY)");
  let { rows: [q] } = await db.query(searchId
    ? "SELECT * FROM lf_searches WHERE id = $1"
    : "SELECT * FROM lf_searches WHERE active AND (last_run_at IS NULL OR last_run_at < now() - interval '1 day') ORDER BY last_run_at NULLS FIRST, id LIMIT 1", searchId ? [searchId] : []);
  if (!q && !searchId && s.auto_search) {
    if (!(await takeSearch(db, s.daily_searches))) throw fail(429, `Today's ${s.daily_searches} Google searches are used up — more tomorrow`);
    q = await nextAutoSearch(db);
    if (!q) return { ran: false, added: 0 };
  } else if (!q) return { ran: false, added: 0 };
  else if (!(await takeSearch(db, s.daily_searches))) throw fail(429, `Today's ${s.daily_searches} Google searches are used up — more tomorrow`);
  const country = isCountry(q.country) ? q.country : "NG";
  const text = `${q.industry} in ${q.city}${q.state ? `, ${q.state}` : ""}, ${countryName(country)}`;
  const res = await (ctx.placesFetch ?? fetch)("https://places.googleapis.com/v1/places:searchText", {
    method: "POST", signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "places.id,places.websiteUri,places.businessStatus" },
    body: JSON.stringify({ textQuery: text, regionCode: country, languageCode: "en", pageSize: 20 }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw fail(502, `Google Maps: ${j.error?.message ?? res.status}`);
  let added = 0;
  for (const p of j.places ?? []) {
    if (!p.id || p.businessStatus !== "OPERATIONAL") continue;
    const domain = ownDomain(p.websiteUri);
    const { rows } = await db.query(`INSERT INTO lf_leads (source, place_id, domain, industry, city, state, search, status, country) VALUES ('maps', $1, $2, $3, $4, $5, $6, 'checking', $7)
      ON CONFLICT DO NOTHING RETURNING id`, [p.id, domain, q.industry, q.city, q.state, text, country]);
    added += rows.length;
  }
  await db.query("UPDATE lf_searches SET last_run_at = now(), last_found = $2, active = active AND $2 > 0 WHERE id = $1", [q.id, added]);
  return { ran: true, added, search: text };
}

// The owner adds a business by its website (one at a time, or many from a CSV: source 'import').
export async function addLead(db, { domain, industry, city, state, country }, by, { source = "admin" } = {}) {
  const d = normaliseDomain(String(domain ?? ""));
  if (!d || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) throw fail(400, "enter the business's website, e.g. abcproperties.ng");
  const c = isCountry(String(country ?? "").toUpperCase()) ? String(country).toUpperCase() : countryOf(d) ?? "NG";
  const { rows: [l] } = await db.query(`INSERT INTO lf_leads (source, domain, industry, city, state, status, created_by, country) VALUES ($6, $1, $2, $3, $4, 'checking', $5, $7)
    ON CONFLICT DO NOTHING RETURNING id`, [d, String(industry ?? "").slice(0, 60), String(city ?? "").slice(0, 60), String(state ?? "").slice(0, 60), by, source, c]);
  if (!l) throw fail(409, "that website is already a lead");
  return l.id;
}

// Adds parsed CSV rows in batches of 1,000. Returns how many were added, already there, or not a website.
export async function importLeads(db, rows, by) {
  let added = 0, invalid = 0;
  const seen = new Set(), ok = [];
  for (const r of rows) {
    const d = normaliseDomain(String(r.domain ?? ""));
    if (!d || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) { invalid++; continue; }
    if (seen.has(d)) continue;
    seen.add(d);
    const c = isCountry(String(r.country ?? "").toUpperCase()) ? String(r.country).toUpperCase() : countryOf(d) ?? "NG";
    ok.push([d, String(r.industry ?? "").slice(0, 60), String(r.city ?? "").slice(0, 60), String(r.state ?? "").slice(0, 60), c]);
  }
  for (let i = 0; i < ok.length; i += 1000) {
    const part = ok.slice(i, i + 1000);
    const { rowCount } = await db.query(`INSERT INTO lf_leads (source, domain, industry, city, state, country, status, created_by)
      SELECT 'import', d, i, c, s, co, 'checking', $6 FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[]) AS x(d, i, c, s, co)
      ON CONFLICT DO NOTHING`, [part.map((x) => x[0]), part.map((x) => x[1]), part.map((x) => x[2]), part.map((x) => x[3]), part.map((x) => x[4]), by]);
    added += rowCount;
  }
  return { rows: rows.length, added, skipped: ok.length - added + (rows.length - invalid - ok.length), invalid };
}

// Many websites at once from a CSV (up to 30,000 rows): website[,industry,city,state,country]. A header row is fine.
export function parseLeadCsv(text) {
  const rows = [];
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  const split = (line) => { const out = []; let cur = "", q = false; for (let i = 0; i < line.length; i++) { const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { out.push(cur.trim()); cur = ""; } else cur += ch; } out.push(cur.trim()); return out; };
  let cols = ["domain", "industry", "city", "state", "country"];
  lines.forEach((line, i) => {
    const cells = split(line);
    if (i === 0 && cells.some((c) => /^(website|domain|url|industry|city)$/i.test(c))) {
      cols = cells.map((c) => ({ website: "domain", url: "domain", domain: "domain", industry: "industry", category: "industry", city: "city", town: "city", state: "state", region: "state", country: "country" })[c.toLowerCase()] ?? "");
      return;
    }
    const r = {}; cols.forEach((k, j) => { if (k && cells[j] !== undefined) r[k] = cells[j]; });
    if (r.domain) rows.push(r);
  });
  return rows;
}

// ---------- 2. inspect ----------
const decode = (s) => String(s).replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/&[a-z]+;/g, "").replace(/\s+/g, " ").trim();
export function nameIn(html) {
  const og = /<meta[^>]+property=["']og:site_name["'][^>]*content=["']([^"']{2,80})["']/i.exec(html) ?? /<meta[^>]+content=["']([^"']{2,80})["'][^>]*property=["']og:site_name["']/i.exec(html);
  if (og) return decode(og[1]);
  const t = /<title[^>]*>([^<]{2,200})<\/title>/i.exec(html);
  if (!t) return null;
  const parts = decode(t[1]).split(/\s+[|–—-]\s+/).map((x) => x.trim()).filter((x) => x.length >= 2);
  const name = parts.find((x) => !/^(home|homepage|welcome|index)$/i.test(x)) ?? parts[0];
  return name ? name.slice(0, 80) : null;
}
// A Nigerian number the business shows: a tel: link first, else a number written on the page.
export function phoneIn(html) {
  const tel = /href=["']tel:([+\d][\d\s().-]{6,20})["']/i.exec(html);
  const raw = tel?.[1] ?? /(?:\+?234[\s-]?|\b0)[789][01]\d[\s-]?\d{3}[\s-]?\d{4}\b/.exec(html.replace(/<[^>]+>/g, " "))?.[0];
  if (!raw) return null;
  const d = raw.replace(/\D/g, "");
  const local = d.startsWith("234") ? `0${d.slice(3)}` : d;
  return /^0[789][01]\d{8}$/.test(local) ? local : /^\+?\d{8,15}$/.test(raw.replace(/[\s().-]/g, "")) ? raw.replace(/[\s().-]/g, "") : null;
}
async function page(ctx, url) {
  try {
    const r = await (ctx.lfFetch ?? publicNet().fetch)(url, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return "";
    return (await r.text()).slice(0, 600_000);
  } catch { return ""; }
}
// What the business itself publishes: home page, then its contact page for anything missing.
export async function siteFacts(ctx, domain) {
  const home = await page(ctx, `https://${domain}/`);
  let name = nameIn(home), email = emailIn(home, domain), phone = phoneIn(home), contactPage = false;
  if (home && (!email || !phone)) {
    const href = /href=["']([^"']*contact[^"']*)["']/i.exec(home)?.[1];
    let url = null;
    try { url = href ? new URL(href, `https://${domain}/`) : new URL(`https://${domain}/contact`); } catch { url = null; }
    if (url && url.hostname.replace(/^www\./, "") === domain.replace(/^www\./, "")) {
      const c = await page(ctx, url.toString());
      if (c) { contactPage = true; email ??= emailIn(c, domain); phone ??= phoneIn(c); }
    }
  }
  return { reached: !!home, name, email, phone, contactPage };
}

const SERVICE = {
  website: "New business website", repair: "Website repair and hosting", ssl: "SSL certificate and security setup", speed: "Speed optimisation",
  mobile: "Mobile-friendly redesign", seo: "SEO optimisation", maintenance: "Website maintenance (broken links and pages)", contact: "Contact form and WhatsApp button",
};
// Services we'd suggest, from confirmed findings only.
export function opportunitiesFor(findings) {
  const out = new Set();
  for (const f of findings) {
    if (f.code === "no_website") { out.add(SERVICE.website); continue; }
    if (f.code === "site_down" || /^dns_/.test(f.code)) { out.add(SERVICE.repair); continue; }
    if (f.code === "no_contact") { out.add(SERVICE.contact); continue; }
    if (f.area === "Security") out.add(SERVICE.ssl);
    else if (f.area === "Speed") out.add(SERVICE.speed);
    else if (f.area === "Mobile") out.add(SERVICE.mobile);
    else if (f.area === "Google") out.add(SERVICE.seo);
    else if (f.area === "Website") out.add(SERVICE.maintenance);
  }
  return [...out];
}

// 0-100, every point explained. Higher = a business that clearly needs work and can be reached.
export function scoreLead({ hasWebsite, reached, down, findings, email, phone, name, checkedAt = new Date() }) {
  const reasons = [];
  const add = (points, reason) => { if (points) reasons.push({ points, reason }); };
  const crit = findings.filter((f) => f.level === "critical").length, imp = findings.filter((f) => f.level === "important").length;
  // Need for work (up to 45)
  if (!hasWebsite) add(40, "No website listed on its Google Maps profile");
  else if (down) add(45, "Its website isn't working");
  else {
    add(Math.min(30, crit * 10), `${crit} serious website problem${crit === 1 ? "" : "s"} confirmed`);
    add(Math.min(15, imp * 5), `${imp} other website problem${imp === 1 ? "" : "s"} confirmed`);
  }
  // Can it be reached (up to 25)
  if (!hasWebsite) add(10, "Contact details on its Google Maps listing");
  else { add(email ? 15 : 0, "Email shown on its own website"); add(phone ? 10 : 0, "Phone number shown on its own website"); }
  // Is it a real, active business (up to 20)
  if (!hasWebsite) add(15, "Listed as operating on Google Maps");
  else if (reached && name) add(20, "Website answers and names the business");
  else if (reached) add(10, "Website answers");
  // Fresh (up to 10)
  const days = (Date.now() - new Date(checkedAt).getTime()) / 86_400_000;
  add(days <= 3 ? 10 : days <= 14 ? 5 : 0, days <= 3 ? "Checked in the last 3 days" : "Checked in the last 2 weeks");
  return { score: Math.max(0, Math.min(100, reasons.reduce((n, r) => n + r.points, 0))), reasons };
}

// Checks one lead and scores it.
export async function inspectLead(ctx, lead) {
  const { db } = ctx;
  const s = await lfSettings(db);
  let findings = [], facts = { reached: false, name: null, email: null, phone: null }, siteScore = null, down = false;
  if (lead.domain) {
    let timer;
    const r = await Promise.race([(ctx.lfScan ?? runSeoScan)(lead.domain), new Promise((_, no) => { timer = setTimeout(no, 150_000, new Error("the website check took too long")); })]).finally(() => clearTimeout(timer));
    down = r.issues.some((i) => i.code === "site_down" || /^dns_/.test(i.code));
    findings = r.issues.filter((i) => i.level !== "minor" || i.area === "Security").map((i) => ({ code: i.code, title: i.title, area: i.area, level: i.level }));
    siteScore = r.score;
    if (!down) {
      facts = await siteFacts(ctx, lead.domain);
      if (facts.reached && !facts.email && !facts.phone) findings.push({ code: "no_contact", title: "No email or phone number on its home or contact page", area: "Website", level: "important" });
    }
  } else {
    findings = [{ code: "no_website", title: "No website listed on its Google Maps profile", area: "Website", level: "critical" }];
  }
  const { score, reasons } = scoreLead({ hasWebsite: !!lead.domain, reached: facts.reached, down, findings, email: facts.email, phone: facts.phone, name: facts.name });
  const status = s.auto_approve && score >= s.min_score ? "approved" : "review";
  await db.query(`UPDATE lf_leads SET status = $2, findings = $3, opportunities = $4, site_score = $5, score = $6, score_reasons = $7, name = COALESCE($8, name),
    email = COALESCE($9, email), phone = COALESCE($10, phone), checked_at = now(), check_error = NULL WHERE id = $1 AND status = 'checking'`,
    [lead.id, status, JSON.stringify(findings), JSON.stringify(opportunitiesFor(findings)), siteScore, score, JSON.stringify(reasons), facts.name, facts.email, facts.phone]);
  return { score, status };
}

// ---------- 4. release ----------
export async function releaseBatch(ctx, { by = "auto", size = null } = {}) {
  const { db } = ctx;
  const s = await lfSettings(db);
  const n = Math.max(1, Math.min(500, Number(size) || s.batch_size));
  const out = await db.tx(async (t) => {
    const { rows: ids } = await t.query("SELECT id FROM lf_leads WHERE status = 'approved' AND score >= $1 ORDER BY score DESC, checked_at DESC LIMIT $2 FOR UPDATE SKIP LOCKED", [s.min_score, n]);
    const { rows: [c] } = await t.query("INSERT INTO lf_cycles (leads, by) VALUES ($1, $2) RETURNING id", [ids.length, by]);
    if (ids.length) await t.query("UPDATE lf_leads SET status = 'released', released_at = now(), cycle_id = $2 WHERE id = ANY($1::uuid[])", [ids.map((r) => r.id), c.id]);
    return { cycle: c.id, released: ids.length };
  });
  if (out.released) {
    const { rows: devs } = await db.query("SELECT d.customer_id FROM lf_developers d JOIN customers c ON c.id = d.customer_id WHERE d.status = 'approved' AND c.status NOT IN ('closed', 'suspended')");
    for (const d of devs) {
      await ctx.notify?.(d.customer_id, "leadfinder", `${out.released} new lead${out.released === 1 ? "" : "s"} on LeadFinder`,
        `${out.released} new business lead${out.released === 1 ? " is" : "s are"} ready to claim. Each one was checked by us; claim the ones that fit your skills before someone else does.\n\nOpen LeadFinder: ${ctx.cfg?.portalUrl ?? ""}/account/leadfinder`,
        `lf-release:${out.cycle}:${d.customer_id}`);
    }
  }
  return out;
}

// ---------- 5. claim ----------
export async function developer(db, customerId) {
  return (await db.query("SELECT d.*, c.status AS account_status, c.email_verified_at FROM lf_developers d JOIN customers c ON c.id = d.customer_id WHERE d.customer_id = $1", [customerId])).rows[0] ?? null;
}
const lastCycleStart = async (db) => (await db.query("SELECT released_at FROM lf_cycles ORDER BY id DESC LIMIT 1")).rows[0]?.released_at ?? new Date(0);
// Claims left in this release. Paid plans aren't held to the per-release limit (their monthly leads are the limit).
export async function claimsLeft(db, customerId, s, dev = null) {
  const d = dev ?? await developer(db, customerId);
  if (planOf(d, s).key !== "free") return 999;
  const since = await lastCycleStart(db);
  const { rows: [c] } = await db.query("SELECT count(*)::int AS n FROM lf_claims WHERE customer_id = $1 AND claimed_at >= $2", [customerId, since]);
  return Math.max(0, s.claims_per_cycle - c.n);
}

// One transaction with the lead row locked, so two developers pressing Claim at once can't both get an exclusive lead.
export async function claimLead(ctx, customerId, leadId) {
  const { db } = ctx;
  const s = await lfSettings(db);
  if (!s.open) throw fail(503, "LeadFinder isn't open yet");
  const d = await developer(db, customerId);
  if (!d || d.status !== "approved" || ["closed", "suspended"].includes(d.account_status)) throw fail(403, "your LeadFinder account isn't approved");
  if ((await claimsLeft(db, customerId, s, d)) <= 0) throw fail(429, `you've used this release's ${s.claims_per_cycle} claims — more with the next release`);
  return db.tx(async (t) => {
    await t.query("SELECT 1 FROM lf_developers WHERE customer_id = $1 FOR UPDATE", [customerId]); // one claim at a time per developer (the free one can't be taken twice)
    const { rows: [l] } = await t.query("SELECT * FROM lf_leads WHERE id = $1 FOR UPDATE", [leadId]);
    if (!l || l.status !== "released") throw fail(404, "that lead isn't available");
    const { rows: claims } = await t.query("SELECT customer_id, status FROM lf_claims WHERE lead_id = $1", [leadId]);
    if (claims.some((c) => c.customer_id === customerId)) throw fail(409, "you've already claimed this lead before");
    const active = claims.filter((c) => ACTIVE.includes(c.status)).length;
    if (active >= (l.exclusive ? 1 : s.shared_max)) throw fail(409, "someone else claimed this lead just now");
    // The first lead(s) free, then each one paid from the wallet — in this same transaction, so a refused payment
    // means no claim and a failed claim means no charge.
    const price = await priceFor(t, d, s);
    if (price == null) throw fail(429, `you've used this month's ${planOf(d, s).leads} leads on the ${planOf(d, s).name} plan — upgrade for more`);
    const { rows: [c] } = await t.query(`INSERT INTO lf_claims (lead_id, customer_id, cycle_id, expires_at, price) VALUES ($1, $2, $3, now() + make_interval(days => $4::int), $5) RETURNING *`,
      [leadId, customerId, l.cycle_id, s.claim_days, price]);
    if (price > 0) {
      try { await walletMove(t, customerId, -price, "charge", `LeadFinder lead: ${[l.industry, l.city].filter(Boolean).join(", ") || "business lead"}`); }
      catch (e) { if (e.statusCode === 402) throw fail(402, `this lead costs ${ngnText(price)} — top up your wallet first`); throw e; }
    }
    return c;
  });
}

// What a developer may see. Before claiming: what the business needs, never who it is. After: everything we have.
export function leadView(l, { claimed = false } = {}) {
  const base = {
    id: l.id, industry: l.industry, city: l.city, state: l.state, country: l.country ?? "NG", countryName: countryName(l.country ?? "NG"), score: l.score, scoreReasons: l.score_reasons, findings: l.findings, opportunities: l.opportunities,
    hasWebsite: !!l.domain, hasEmail: !!l.email, hasPhone: !!l.phone, exclusive: l.exclusive, releasedAt: l.released_at, siteScore: l.site_score,
  };
  if (!claimed) return base;
  return { ...base, name: l.name, website: l.domain ? `https://${l.domain}` : null, email: l.email, phone: l.phone, whatsapp: waNumber(l.phone, l.country ?? "NG"), maps: mapsLink(l.place_id) };
}
export const band = (score) => (score >= 90 ? "Excellent" : score >= 75 ? "High potential" : score >= 50 ? "Moderate" : "Low priority");

// ---------- the worker ----------
// Each pass: expire unused claims, archive stale leads, remind follow-ups, release when due, check up to 2 leads, and
// run one search a day while there are searches waiting. Safe to call every minute.
export function createLeadfinderWorker(ctx) {
  let busy = false, lastFind = 0;
  return async () => {
    if (busy) return [];
    busy = true;
    const { db } = ctx;
    const beat = (v) => db.query("INSERT INTO settings (key, value) VALUES ('leadfinder_worker', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ at: new Date().toISOString(), ...v })]).catch(() => {});
    try {
      const s = await lfSettings(db);
      await beat({ on: s.on });
      if (!s.on) return [];
      // Claims nobody acted on go back to the pool; the developer is told.
      const { rows: expired } = await db.query("UPDATE lf_claims SET status = 'expired', updated_at = now() WHERE status = 'claimed' AND expires_at < now() RETURNING customer_id, lead_id");
      for (const e of expired) await ctx.notify?.(e.customer_id, "leadfinder", "A LeadFinder claim expired", `You didn't mark one of your claimed leads as contacted within ${s.claim_days} days, so it went back to the pool for other developers.`, `lf-expired:${e.lead_id}:${e.customer_id}`);
      // A day's warning before a claim expires.
      const { rows: soon } = await db.query("SELECT customer_id, lead_id FROM lf_claims WHERE status = 'claimed' AND expires_at < now() + interval '1 day'");
      for (const e of soon) await ctx.notify?.(e.customer_id, "leadfinder", "A LeadFinder claim expires tomorrow", `Contact the business and mark the lead as contacted, or it goes back to the pool tomorrow.\n\n${ctx.cfg?.portalUrl ?? ""}/account/leadfinder`, `lf-soon:${e.lead_id}:${e.customer_id}`);
      // Follow-ups due today (once a day).
      const { rows: due } = await db.query(`UPDATE lf_claims SET reminded_on = current_date WHERE next_follow_up <= current_date AND (reminded_on IS NULL OR reminded_on < current_date)
        AND status IN ('contacted', 'responded', 'interested', 'proposal_sent', 'negotiating') RETURNING customer_id, lead_id`);
      for (const e of due) await ctx.notify?.(e.customer_id, "leadfinder", "Follow-up due on a LeadFinder lead", `You planned to follow up with one of your leads today.\n\n${ctx.cfg?.portalUrl ?? ""}/account/leadfinder`, `lf-follow:${e.lead_id}:${e.customer_id}:${today()}`);
      // Released leads nobody claimed in a month are too old.
      await db.query(`UPDATE lf_leads l SET status = 'archived' WHERE status = 'released' AND released_at < now() - make_interval(days => $1::int) AND NOT EXISTS (SELECT 1 FROM lf_claims c WHERE c.lead_id = l.id)`, [s.stale_days]);
      // Release when due.
      const last = await lastCycleStart(db);
      if (Date.now() - new Date(last).getTime() >= s.release_hours * 3_600_000) {
        const { rows: [w] } = await db.query("SELECT count(*)::int AS n FROM lf_leads WHERE status = 'approved' AND score >= $1", [s.min_score]);
        if (w.n) await releaseBatch(ctx, { by: "auto" });
      }
      // Check waiting leads, two per pass.
      const { rows: waiting } = await db.query("SELECT * FROM lf_leads WHERE status = 'checking' ORDER BY created_at LIMIT 2");
      for (const l of waiting) {
        await inspectLead(ctx, l).catch(async (e) => {
          await db.query("UPDATE lf_leads SET status = 'review', check_error = $2, checked_at = now() WHERE id = $1", [l.id, String(e.message).slice(0, 200)]);
        });
      }
      // One search an hour at most, within the daily allowance.
      if (Date.now() - lastFind > (ctx.cfg?.env === "test" ? 0 : 3_600_000) && ctx.cfg?.google?.placesKey) {
        lastFind = Date.now();
        await discover(ctx).catch((e) => { if (e.statusCode !== 429) ctx.log?.warn?.({ err: e.message }, "leadfinder search"); });
      }
      return [];
    } catch (e) {
      await beat({ on: true, error: String(e.message).slice(0, 200) });
      throw e;
    } finally { busy = false; }
  };
}

// ---------- AI drafts ----------
const KINDS = {
  whatsapp: "a short WhatsApp introduction message (under 90 words)",
  email: "a short business email with a subject line on the first line as 'Subject: ...' (under 170 words)",
  followup: "a polite follow-up message to send a few days after the first one went unanswered (under 70 words)",
  proposal: "a short project proposal outline: the problems found, what the developer would do, and a line saying the price will follow after a quick call (under 220 words)",
};
const SYSTEM = `You write outreach for a Nigerian web developer who wants to offer their services to a business. Use ONLY the facts given.
Mention a problem only if it is in "confirmed_findings", and say it plainly ("I noticed..."). "recommended_services" are suggestions, never claims about the business.
Never invent names, prices, numbers, results, guarantees or details about the business. Don't claim to work for or with Royalman Cloud or Google.
If the business name is missing, don't guess one ("Hello," is fine). Sign off with the developer's name. Friendly, professional, plain text, no markdown.
For email, end with one line saying they can reply "no thanks" and won't be contacted again.`;
export function createLeadfinderAI(cfg, { fetchImpl = fetch } = {}) {
  const ai = cfg.supportAi ?? {};
  const provider = ai.apiKey ? "claude" : ai.groqKey ? "groq" : null;
  let claude = null;
  const facts = (lead, dev, kind) => JSON.stringify({
    write: KINDS[kind], business: { name: lead.name ?? null, industry: lead.industry || null, city: lead.city || null, website: lead.domain ?? null },
    confirmed_findings: (lead.findings ?? []).map((f) => f.title), recommended_services: lead.opportunities ?? [],
    developer: { name: dev.name, skills: (dev.skills ?? []).map((k) => SKILLS[k] ?? k), portfolio: dev.portfolio || null },
  });
  const plain = (lead, dev, kind) => {
    const hi = lead.name ? `Hello ${lead.name} team,` : "Hello,";
    const seen = (lead.findings ?? []).slice(0, 3).map((f) => `- ${f.title}`).join("\n");
    const offer = (lead.opportunities ?? []).slice(0, 3).join(", ").toLowerCase();
    const body = lead.domain ? `I took a quick look at ${lead.domain} and noticed:\n${seen}` : "I couldn't find a website for your business online.";
    if (kind === "followup") return `${hi}\n\nJust following up on my earlier message. I'd be glad to help with ${offer || "your website"} — would a short call this week work?\n\n${dev.name}`;
    if (kind === "email") return `Subject: A few things I noticed${lead.name ? ` about ${lead.name}` : ""}\n\n${hi}\n\n${body}\n\nI'm a web developer and I can help with ${offer || "this"}. Could we have a quick call?\n\nBest regards,\n${dev.name}${dev.portfolio ? `\n${dev.portfolio}` : ""}\n\nIf you'd rather not hear from me, reply "no thanks" and I won't contact you again.`;
    if (kind === "proposal") return `${hi}\n\nWhat I found:\n${seen || "- No website listed for your business"}\n\nWhat I'd do:\n${(lead.opportunities ?? []).map((o) => `- ${o}`).join("\n")}\n\nI'll send a price after a quick call to understand what you need.\n\n${dev.name}`;
    return `${hi} ${body.replace(/\n/g, " ")} I'm a web developer and can help with ${offer || "this"}. Can I send you a few ideas? — ${dev.name}`;
  };
  return {
    provider,
    async draft(lead, dev, kind) {
      if (!KINDS[kind]) throw fail(400, "choose WhatsApp, email, follow-up or proposal");
      if (!provider) return { text: plain(lead, dev, kind), by: "template" };
      try {
        await (await import("./ai-usage.js")).assertAiAllowed("leadfinder");
        let t;
        if (provider === "claude") {
          const { default: Anthropic } = await import("@anthropic-ai/sdk");
          claude ??= new Anthropic({ apiKey: ai.apiKey, maxRetries: 2, timeout: 60_000 });
          const r = await claude.messages.create({ model: ai.model || "claude-opus-5-5", max_tokens: 1500, output_config: { effort: "low" }, system: SYSTEM, messages: [{ role: "user", content: facts(lead, dev, kind) }] });
          (await import("./ai-usage.js")).trackAi("leadfinder", "anthropic", ai.model || "claude-opus-5-5", r.usage);
          t = r.stop_reason === "refusal" ? null : r.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
        } else {
          const res = await fetchImpl(`${ai.groqBaseURL ?? "https://api.groq.com/openai/v1"}/chat/completions`, { method: "POST", signal: AbortSignal.timeout(45_000),
            headers: { authorization: `Bearer ${ai.groqKey}`, "content-type": "application/json" },
            body: JSON.stringify({ model: ai.groqModel || "openai/gpt-oss-120b", max_completion_tokens: 900, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: facts(lead, dev, kind) }] }) });
          if (!res.ok) throw new Error(`AI ${res.status}`);
          const j = await res.json();
          (await import("./ai-usage.js")).trackAi("leadfinder", "groq", ai.groqModel || "openai/gpt-oss-120b", j.usage);
          t = String(j.choices?.[0]?.message?.content ?? "").trim();
        }
        return t ? { text: t.replace(/\*\*/g, ""), by: provider } : { text: plain(lead, dev, kind), by: "template" };
      } catch { return { text: plain(lead, dev, kind), by: "template" }; }
    },
  };
}

export const money = ngnText;
// What this developer's next claim costs: free within the plan's monthly leads (and their very first lead), then
// claim_price from the wallet. null = no more leads this month (claim_price is 0, so upgrade instead).
export async function priceFor(db, dev, s) {
  const { rows: [n] } = await db.query(`SELECT count(*)::int AS ever, count(*) FILTER (WHERE claimed_at >= ${MONTH})::int AS month FROM lf_claims WHERE customer_id = $1`, [dev.customer_id]);
  if (n.ever < s.free_claims || n.month < planOf(dev, s).leads) return 0;
  return Number(s.claim_price) > 0 ? Number(s.claim_price) : null;
}
export async function nextPrice(db, customerId, s) {
  const d = await developer(db, customerId);
  return d ? priceFor(db, d, s) : 0;
}

// Buy or renew a plan from the wallet: one month from now (or from the end of the current paid month when renewing).
export async function buyPlan(db, customerId, key) {
  const s = await lfSettings(db);
  if (!PLAN_KEYS.includes(key) || key === "free") throw fail(400, "choose Starter, Growth or Pro");
  const p = s.plans[key];
  return db.tx(async (t) => {
    const { rows: [d] } = await t.query("SELECT * FROM lf_developers WHERE customer_id = $1 FOR UPDATE", [customerId]);
    if (!d || d.status !== "approved") throw fail(403, "your LeadFinder account isn't approved");
    if (Number(p.price) > 0) {
      try { await walletMove(t, customerId, -Number(p.price), "charge", `LeadFinder ${p.name} plan (1 month)`); }
      catch (e) { if (e.statusCode === 402) throw fail(402, `the ${p.name} plan is ${ngnText(p.price)} a month — top up your wallet first`); throw e; }
    }
    const from = d.plan === key && d.plan_until && new Date(d.plan_until) > new Date() ? "plan_until" : "now()";
    const { rows: [u] } = await t.query(`UPDATE lf_developers SET plan = $2, plan_until = ${from} + interval '1 month', plan_renew = true WHERE customer_id = $1 RETURNING plan, plan_until`, [customerId, key]);
    return u;
  });
}
// Paid plans that ran out: renewed from the wallet when it can pay, otherwise back to Free. Run by the worker.
export async function renewPlans(ctx) {
  const { db } = ctx;
  const { rows } = await db.query("SELECT customer_id, plan, plan_renew FROM lf_developers WHERE plan <> 'free' AND plan <> 'beta' AND plan_until IS NOT NULL AND plan_until < now() LIMIT 100");
  for (const d of rows) {
    let ok = false;
    if (d.plan_renew) ok = await buyPlan(db, d.customer_id, d.plan).then(() => true).catch(() => false);
    if (!ok) {
      await db.query("UPDATE lf_developers SET plan = 'free', plan_until = NULL WHERE customer_id = $1", [d.customer_id]);
      await ctx.notify?.(d.customer_id, "leadfinder", "Your LeadFinder plan ended", `Your LeadFinder plan ended${d.plan_renew ? " because your wallet couldn't pay the renewal" : ""}, so you're on the Free plan now. Top up and pick a plan again any time:\n\n${ctx.cfg?.portalUrl ?? ""}/account/leadfinder`, `lf-plan-end:${d.customer_id}:${new Date().toISOString().slice(0, 10)}`);
    }
  }
}
