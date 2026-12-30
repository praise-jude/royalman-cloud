// LeadFinder for Nigeria and Africa: the countries we search, plain-English search over the lead pool, the
// website-first preview (a developer types their website, sees matching leads before signing up) and results maths.
// No AI here: the search is read by rules, so it costs nothing per search and always says what it understood.

// Countries we search (Google Maps region code). Nigeria first; dial codes turn a local number into a WhatsApp link.
export const COUNTRIES = {
  NG: { name: "Nigeria", dial: "234", tld: [".ng"], cities: ["lagos", "abuja", "port harcourt", "ibadan", "kano", "benin city", "enugu", "kaduna", "owerri", "uyo", "calabar", "jos", "ilorin", "abeokuta", "warri", "asaba", "onitsha", "lekki", "ikeja", "victoria island", "ikoyi", "yaba", "surulere", "ajah", "wuse", "maitama", "garki", "gwarimpa"] },
  GH: { name: "Ghana", dial: "233", tld: [".gh"], cities: ["accra", "kumasi", "tema", "takoradi", "tamale", "cape coast", "east legon", "osu"] },
  KE: { name: "Kenya", dial: "254", tld: [".ke"], cities: ["nairobi", "mombasa", "kisumu", "nakuru", "eldoret", "westlands", "kilimani"] },
  ZA: { name: "South Africa", dial: "27", tld: [".za"], cities: ["johannesburg", "cape town", "durban", "pretoria", "port elizabeth", "gqeberha", "sandton", "bloemfontein"] },
  RW: { name: "Rwanda", dial: "250", tld: [".rw"], cities: ["kigali"] },
  UG: { name: "Uganda", dial: "256", tld: [".ug"], cities: ["kampala", "entebbe", "jinja"] },
  TZ: { name: "Tanzania", dial: "255", tld: [".tz"], cities: ["dar es salaam", "arusha", "dodoma", "zanzibar", "mwanza"] },
  EG: { name: "Egypt", dial: "20", tld: [".eg"], cities: ["cairo", "alexandria", "giza"] },
  MA: { name: "Morocco", dial: "212", tld: [".ma"], cities: ["casablanca", "rabat", "marrakesh", "marrakech", "tangier"] },
  CM: { name: "Cameroon", dial: "237", tld: [".cm"], cities: ["douala", "yaounde", "yaoundé"] },
  CI: { name: "Côte d'Ivoire", dial: "225", tld: [".ci"], cities: ["abidjan"] },
  SN: { name: "Senegal", dial: "221", tld: [".sn"], cities: ["dakar"] },
  ET: { name: "Ethiopia", dial: "251", tld: [".et"], cities: ["addis ababa"] },
  ZM: { name: "Zambia", dial: "260", tld: [".zm"], cities: ["lusaka", "ndola", "kitwe"] },
  BW: { name: "Botswana", dial: "267", tld: [".bw"], cities: ["gaborone"] },
};
// Areas inside a city, so "Lagos" finds a lead filed under Lekki or Ikeja.
const AREAS = {
  lagos: ["lekki", "ikeja", "victoria island", "ikoyi", "yaba", "surulere", "ajah", "lagos island", "festac", "maryland", "gbagada", "magodo", "ogba", "oshodi", "apapa"],
  abuja: ["wuse", "maitama", "garki", "gwarimpa", "asokoro", "jabi", "utako", "kubwa", "lugbe"],
  accra: ["east legon", "osu", "airport residential", "cantonments", "tema"],
  nairobi: ["westlands", "kilimani", "karen", "upper hill"],
  johannesburg: ["sandton", "rosebank", "randburg"],
};
// Searches the engine runs by itself when no saved search is due: kinds of business that often need web work, in the
// biggest cities first (Nigeria, then the rest of Africa). Ordered so each day tries different kinds and cities.
export const AUTO_INDUSTRIES = ["law firm", "real estate company", "hotel", "private school", "hospital", "restaurant", "logistics company", "accounting firm",
  "construction company", "solar company", "car dealer", "supermarket", "event centre", "travel agency", "fashion boutique", "beauty salon", "pharmacy",
  "printing press", "gym", "insurance company", "dental clinic", "diagnostic centre", "architect", "furniture store", "estate agent"];
export const AUTO_CITIES = [["lagos", "NG"], ["abuja", "NG"], ["port harcourt", "NG"], ["ibadan", "NG"], ["benin city", "NG"], ["enugu", "NG"], ["kano", "NG"],
  ["kaduna", "NG"], ["owerri", "NG"], ["uyo", "NG"], ["abeokuta", "NG"], ["warri", "NG"], ["calabar", "NG"], ["ilorin", "NG"], ["asaba", "NG"], ["jos", "NG"],
  ["onitsha", "NG"], ["accra", "GH"], ["nairobi", "KE"], ["johannesburg", "ZA"], ["kumasi", "GH"], ["cape town", "ZA"], ["kigali", "RW"], ["kampala", "UG"],
  ["dar es salaam", "TZ"], ["mombasa", "KE"], ["lusaka", "ZM"], ["douala", "CM"], ["gaborone", "BW"], ["durban", "ZA"]];
// Every pair, nearest the front first: the first days mix Lagos and Abuja with many kinds of business, then spread out.
export const AUTO_SEARCHES = AUTO_CITIES.flatMap(([city, country], ci) => AUTO_INDUSTRIES.map((industry, ii) => ({ industry, city, country, rank: ci * 2 + ii })))
  .sort((a, b) => a.rank - b.rank).map(({ rank, ...q }) => q);

export const countryName = (code) => COUNTRIES[code]?.name ?? code;
export const isCountry = (code) => Object.hasOwn(COUNTRIES, String(code ?? ""));

// The country a website belongs to: its address ending first (.com.ng, .co.ke), then a dialling code on the page.
export function countryOf(domain, text = "") {
  const d = String(domain ?? "").toLowerCase();
  for (const [code, c] of Object.entries(COUNTRIES)) if (c.tld.some((t) => d.endsWith(t))) return code;
  // Longest dial codes first, so +254 isn't read as +25… and +27 doesn't catch +270.
  const byDial = Object.entries(COUNTRIES).sort((a, b) => b[1].dial.length - a[1].dial.length);
  for (const [code, c] of byDial) if (new RegExp(`\\+\\s?${c.dial}[\\s(-]?\\d`).test(text)) return code;
  return null;
}

// A WhatsApp link for a number as the business shows it: +233…, 233… or a local 0… number in its country.
export function waNumber(phone, country = "NG") {
  if (!phone) return null;
  const raw = String(phone).trim();
  const d = raw.replace(/\D/g, "");
  if (!d) return null;
  if (raw.startsWith("+")) return d;
  const dial = COUNTRIES[country]?.dial ?? "234";
  if (d.startsWith(dial) && d.length > 9) return d;
  return d.startsWith("0") ? `${dial}${d.slice(1)}` : d;
}

// ---------- plain-English search ----------
// Words people use for a kind of business → the word stems we look for in a lead's industry.
const INDUSTRY = [
  [/\b(law(yer)?s?|legal|attorneys?|solicitors?|barristers?|chambers)\b|law firm/, ["law", "legal", "lawyer", "attorney", "solicitor", "chambers"]],
  [/\b(real estate|propert(y|ies)|realtors?|estate agents?|landlords?)\b/, ["real estate", "propert", "realtor", "estate"]],
  [/\b(restaurants?|eater(y|ies)|food|kitchens?|cafes?|bakery|bakeries|caterers?|catering)\b/, ["restaurant", "eatery", "food", "kitchen", "cafe", "baker", "cater"]],
  [/\b(hotels?|hospitality|guest ?houses?|lodges?|shortlets?)\b/, ["hotel", "hospitality", "guest", "lodge", "shortlet"]],
  [/\b(schools?|education|colleges?|academ(y|ies)|creches?|tutors?)\b/, ["school", "education", "college", "academ", "creche", "tutor"]],
  [/\b(clinics?|hospitals?|pharmac(y|ies)|health|medical|dentists?|dental|labs?|diagnostics?)\b/, ["clinic", "hospital", "pharmac", "health", "medical", "dent", "lab", "diagnos"]],
  [/\b(churche?s?|ministr(y|ies)|mosques?)\b/, ["church", "ministr", "mosque"]],
  [/\b(logistics|delivery|couriers?|haulage|shipping|freight|transport)\b/, ["logistic", "deliver", "courier", "haulage", "shipping", "freight", "transport"]],
  [/\b(fashion|boutiques?|clothing|tailors?|designers?)\b/, ["fashion", "boutique", "cloth", "tailor", "design"]],
  [/\b(salons?|spas?|beauty|barbers?|barbing|makeup)\b/, ["salon", "spa", "beauty", "barb", "makeup"]],
  [/\b(account(ing|ants?)|audit(ors?)?|tax|bookkeep(ing|ers?))\b/, ["account", "audit", "tax", "bookkeep"]],
  [/\b(construction|builders?|contractors?|architects?|engineering)\b/, ["construct", "build", "contractor", "architect", "engineer"]],
  [/\b(solar|energy|inverters?|electrical)\b/, ["solar", "energy", "inverter", "electric"]],
  [/\b(cars?|auto|mechanics?|car dealers?|motors?)\b/, ["car", "auto", "mechanic", "motor"]],
  [/\b(supermarkets?|shops?|stores?|retail(ers?)?|malls?)\b/, ["supermarket", "shop", "store", "retail", "mall"]],
  [/\b(gyms?|fitness)\b/, ["gym", "fitness"]],
  [/\b(event(s| centres?| centers?| planners?)?|weddings?)\b/, ["event", "wedding"]],
  [/\b(insurance|banks?|finance|microfinance|loans?)\b/, ["insurance", "bank", "financ", "loan"]],
  [/\b(agricultur(e|al)|farms?|farming|agro)\b/, ["agric", "farm", "agro"]],
  [/\b(printing|printers?|branding)\b/, ["print", "brand"]],
  [/\b(travel|tours?|travel agenc(y|ies))\b/, ["travel", "tour"]],
];
// What the business needs → which confirmed findings count.
const NEEDS = [
  ["no_website", /\b(no|without( a)?|need(s|ing)?( a)?|lack(s|ing)?( a)?) ?(web)?site\b|\bno website\b/, "No website"],
  ["down", /\b(broken|down|not working|offline|dead)( (web)?sites?)?\b/, "Website not working"],
  ["Security", /\b(ssl|https|secure|security|not secure|padlock)\b/, "SSL / security"],
  ["Speed", /\b(slow|speed|loading|fast(er)?)\b/, "Speed"],
  ["Mobile", /\b(mobile|responsive|phone[- ]friendly)\b/, "Mobile-friendly"],
  ["Google", /\b(seo|google|ranking|search engine|visibility)\b/, "SEO / Google"],
  ["no_contact", /\b(contact form|whatsapp button|no contact)\b/, "Contact form / WhatsApp button"],
];

const norm = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

// Reads a search like "law firms in Lekki without SSL, with phone, 75+" into filters, against the leads we have.
// Returns what it understood (chips) so the developer sees how the search was read.
export function parseQuery(text, pool = []) {
  let q = ` ${norm(text)} `;
  const out = { industries: [], places: [], countries: [], needs: [], hasPhone: false, hasEmail: false, minScore: 0, words: [], understood: [] };
  if (!q.trim()) return out;
  const take = (re) => { const m = re.exec(q); if (m) q = q.replace(m[0], " "); return m; };
  // Score
  let m = take(/\b(?:score )?(\d{2,3}) ?(?:\+|plus|and above|or more)/);
  if (m) out.minScore = Math.min(100, Number(m[1]));
  else if (take(/\b(excellent)\b/)) out.minScore = 90;
  else if (take(/\b(best|top|hot|high(est)?( potential| score)?)\b/)) out.minScore = 75;
  if (out.minScore) out.understood.push(`score ${out.minScore}+`);
  // Can be reached
  if (take(/\b(with|has|have|having|on) (a )?(phone( number)?|whatsapp|number)s?\b/)) { out.hasPhone = true; out.understood.push("has a phone / WhatsApp"); }
  if (take(/\b(with|has|have|having) (an )?e-?mails?( address)?\b/)) { out.hasEmail = true; out.understood.push("has an email"); }
  // Needs
  for (const [key, re, label] of NEEDS) if (take(re)) { out.needs.push(key); out.understood.push(`needs: ${label}`); }
  // Countries, then cities (known ones plus every city in the pool)
  for (const [code, c] of Object.entries(COUNTRIES)) {
    const re = new RegExp(`\\b${norm(c.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
    if (take(re)) { out.countries.push(code); out.understood.push(c.name); }
  }
  const poolPlaces = new Set(pool.flatMap((l) => [norm(l.city), norm(l.state)]).filter((x) => x.length >= 3));
  const known = Object.values(COUNTRIES).flatMap((c) => c.cities);
  for (const p of [...new Set([...poolPlaces, ...known])].sort((a, b) => b.length - a.length)) {
    if (take(new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`))) { out.places.push(p); out.understood.push(`in ${p.replace(/\b\w/g, (x) => x.toUpperCase())}`); }
  }
  // Kinds of business. A word the pool itself uses ("bakeries") means just that; a general one ("food") means the group.
  const poolIndustry = pool.map((l) => norm(l.industry)).join(" | ");
  const stemOf = (w) => w.replace(/(ies)$/, "y").replace(/(es|s)$/, "").replace(/y$/, "");
  for (const [re, stems] of INDUSTRY) {
    const hit = take(re);
    if (!hit) continue;
    const own = hit[0].trim().split(" ").map(stemOf).filter((x) => x.length >= 3);
    out.industries.push(...(own.length && own.every((w) => poolIndustry.includes(w)) ? own : stems));
    out.understood.push(hit[0].trim());
  }
  // Whatever's left: words that may still name an industry in the pool ("hostels").
  const STOP = new Set(["in", "at", "the", "a", "an", "and", "or", "for", "of", "that", "who", "which", "with", "without", "near", "around", "show", "me", "find", "all", "any", "businesses", "business", "companies", "company", "firms", "firm", "leads", "lead", "need", "needs", "website", "websites", "site", "sites", "their", "has", "have", "is", "are", "not", "no", "on", "from", "state"]);
  for (const w of q.split(/[^a-z0-9']+/).filter((x) => x.length >= 3 && !STOP.has(x))) {
    const stem = w.replace(/(ies|es|s)$/, "");
    if (stem.length >= 3 && poolIndustry.includes(stem)) { out.industries.push(stem); out.understood.push(w); }
    else out.words.push(w);
  }
  return out;
}

const NEED_TEST = {
  no_website: (l) => !l.domain && !l.hasWebsite,
  down: (l) => (l.findings ?? []).some((f) => f.code === "site_down" || /^dns_/.test(f.code)),
  no_contact: (l) => (l.findings ?? []).some((f) => f.code === "no_contact"),
};
export function matchLead(l, f) {
  const ind = norm(l.industry), city = norm(l.city), state = norm(l.state);
  if (f.industries.length && !f.industries.some((s) => ind.includes(s))) return false;
  if (f.places.length && !f.places.some((p) => city.includes(p) || state.includes(p) || (p.length > 3 && p.includes(city) && city) || (AREAS[p] ?? []).some((a) => city.includes(a)))) return false;
  if (f.countries.length && !f.countries.includes(l.country ?? "NG")) return false;
  if (f.minScore && (l.score ?? 0) < f.minScore) return false;
  if (f.hasPhone && !(l.phone || l.hasPhone)) return false;
  if (f.hasEmail && !(l.email || l.hasEmail)) return false;
  for (const n of f.needs) {
    const ok = NEED_TEST[n] ? NEED_TEST[n](l) : (l.findings ?? []).some((x) => x.area === n);
    if (!ok) return false;
  }
  return true;
}

// ---------- website-first preview ----------
// What a developer offers, read from their own website's words → our skill keys.
const SKILL_WORDS = {
  website: /\b(web ?design|websites?|web development|web developer|wordpress|landing pages?|frontend|front-end|full[- ]?stack)\b/,
  ecommerce: /\b(e-?commerce|online stores?|shopify|woocommerce|online shops?)\b/,
  mobile_app: /\b(mobile apps?|android|ios|flutter|react native|app development)\b/,
  software: /\b(software|saas|custom (software|applications?)|web apps?|crm|erp|api)\b/,
  seo: /\b(seo|search engine|google ranking|digital marketing)\b/,
  hosting: /\b(hosting|domains?|cpanel|servers?)\b/,
  maintenance: /\b(maintenance|support plans?|website care|updates and backups)\b/,
};
export function skillsFrom(text) {
  const t = norm(text);
  return Object.entries(SKILL_WORDS).filter(([, re]) => re.test(t)).map(([k]) => k);
}
// Which lead findings each skill can fix.
const SKILL_FIXES = {
  website: (l) => !l.hasWebsite || l.findings.some((f) => ["Website", "Mobile", "Security", "Speed"].includes(f.area) || f.code === "site_down" || /^dns_/.test(f.code)),
  ecommerce: (l) => /shop|store|retail|fashion|boutique|supermarket|bakery|food/.test(norm(l.industry)),
  mobile_app: (l) => l.findings.some((f) => f.area === "Mobile") || /restaurant|logistic|delivery|school|clinic|hotel/.test(norm(l.industry)),
  software: (l) => /school|clinic|hospital|logistic|account|hotel|bank|insurance/.test(norm(l.industry)),
  seo: (l) => l.findings.some((f) => f.area === "Google"),
  hosting: (l) => l.findings.some((f) => f.area === "Security" || f.code === "site_down" || /^dns_/.test(f.code)),
  maintenance: (l) => l.findings.some((f) => ["Website", "Speed", "Security"].includes(f.area)),
};
export function fitScore(lead, skills) {
  return skills.filter((s) => SKILL_FIXES[s]?.(lead)).length;
}
export function placeIn(text) {
  const t = ` ${norm(text)} `;
  for (const [code, c] of Object.entries(COUNTRIES)) for (const city of c.cities) if (t.includes(` ${city} `) || t.includes(` ${city},`) || t.includes(` ${city}.`)) return { country: code, city };
  return null;
}
export const textOf = (html) => String(html ?? "").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").slice(0, 200_000);

// ---------- results ----------
// Money is kobo. A rate needs enough tries to mean something; below that it's null and the page says "not enough yet".
export function resultsOf(claims, { min = 5 } = {}) {
  const has = (st) => claims.filter((c) => st.includes(c.status)).length;
  const contactedOrLater = ["contacted", "responded", "interested", "proposal_sent", "negotiating", "won", "lost"];
  const replied = ["responded", "interested", "proposal_sent", "negotiating", "won"];
  const n = claims.length, contacted = has(contactedOrLater), replies = has(replied), won = has(["won"]), lost = has(["lost"]);
  const spent = claims.reduce((s, c) => s + Number(c.price ?? 0), 0);
  const revenue = claims.filter((c) => c.status === "won").reduce((s, c) => s + Number(c.final_value ?? 0), 0);
  const per = (x) => (x ? Math.round(spent / x) : null);
  return {
    claimed: n, contacted, replies, won, lost, spent, revenue,
    replyRate: contacted >= min ? Math.round((replies / contacted) * 100) : null,
    winRate: won + lost >= min ? Math.round((won / (won + lost)) * 100) : null,
    costPerLead: per(n), costPerReply: per(replies), costPerWin: per(won),
    returnOnSpend: spent > 0 ? Math.round((revenue / spent) * 10) / 10 : null,
  };
}
