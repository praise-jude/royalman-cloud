// NDPA kit (Nigeria Data Protection Act 2023 + the NDPC's General Application and Implementation Directive, GAID 2025).
//   1. ndpaCheck: the free website check (in the free SEO scan): privacy policy, cookie consent before trackers, Reject button.
//   2. tierOf: "Do I need to register with the NDPC?" (GAID Schedule 7 tiers and fees, Schedule 10 audit-return fees).
//   3. documents: the starter kit written from the owner's answers (privacy policy, cookie notice, data request steps,
//      breach plan, record of processing, staff checklist).
//   4. bannerJs: a cookie banner any website can load with one line; trackers wait until the visitor accepts.
// A starter kit, not legal advice. Royalman is not a licensed Data Protection Compliance Organisation (DPCO): audit
// returns for UHL/EHL tiers are filed through a licensed DPCO (GAID Art. 10(14)).

const SEV = { critical: 30, high: 15, medium: 7, low: 3 };
const scoreOf = (issues) => Math.max(0, 100 - issues.reduce((n, i) => n + (SEV[i.severity] ?? 0), 0));
const levelOf = (s) => (s === "critical" ? "critical" : s === "low" ? "minor" : "important");

// ---------- 1. website check ----------
export const TRACKERS = [
  ["Google Analytics", /googletagmanager\.com\/gtag\/js|google-analytics\.com\/(analytics|ga)\.js|gtag\(\s*['"]config['"]\s*,\s*['"]G-/i],
  ["Google Tag Manager", /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/],
  ["Google Ads", /googleadservices\.com|gtag\(\s*['"]config['"]\s*,\s*['"]AW-/i],
  ["Meta (Facebook) Pixel", /connect\.facebook\.net\/[^"']*fbevents\.js|fbq\(\s*['"]init['"]/i],
  ["TikTok Pixel", /analytics\.tiktok\.com/i],
  ["Hotjar", /static\.hotjar\.com|hotjar\.com\/c\/hotjar/i],
  ["Microsoft Clarity", /clarity\.ms\/tag/i],
  ["LinkedIn Insight", /snap\.licdn\.com/i],
  ["X (Twitter) Pixel", /static\.ads-twitter\.com/i],
  ["Yandex Metrica", /mc\.yandex\.ru/i],
  ["Tawk.to chat", /embed\.tawk\.to/i],
  ["Crisp chat", /client\.crisp\.chat/i],
  ["Intercom", /widget\.intercom\.io/i],
];
const CONSENT_TOOLS = /cookieyes|cookiebot|onetrust|cookielaw\.org|osano|termly|iubenda|complianz|cookie-law-info|cookie-notice|gdpr-cookie-compliance|klaro|tarteaucitron|consentmanager|cookiefirst|usercentrics|\/api\/public\/ndpa\/[a-z0-9]+\/banner\.js|gtag\(\s*['"]consent['"]\s*,\s*['"]default['"]/i;
const REJECT = /\b(reject|decline|refuse|deny|only (necessary|essential)|necessary only|essential only)\b/i;
const strip = (html) => String(html ?? "").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " ");

export function privacyLinkOf(html, base) {
  for (const m of String(html ?? "").matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = strip(m[2]).trim();
    if (/privacy|data protection|ndpa/i.test(text) || /privacy|data-protection/i.test(m[1])) {
      try { return new URL(m[1], base).toString(); } catch { /* bad link */ }
    }
  }
  return null;
}

// What the homepage HTML (and the privacy page, when found) shows. Pages that build everything with JavaScript may
// hide a banner from this check: the advice says so.
export function ndpaChecks({ html, policy }) {
  const out = [];
  const add = (code, severity, title, description, advice) => out.push({ code, severity, title, description, advice });
  const src = String(html ?? "");
  const trackers = TRACKERS.filter(([, re]) => re.test(src)).map(([n]) => n);
  const consentTool = CONSENT_TOOLS.test(src);
  const text = strip(src);
  const bannerText = /cookie/i.test(text) && /\b(accept|agree|allow|got it|ok)\b/i.test(text);
  const forms = /<input\b[^>]*type=["']?(email|tel|password)/i.test(src) || /<input\b[^>]*name=["']?[^"'>]*(email|phone|name)/i.test(src);
  const privacy = !!policy?.url;

  if (trackers.length && !consentTool && !bannerText) {
    add("ndpa_trackers_no_consent", "critical", `${trackers.length} tracker${trackers.length > 1 ? "s" : ""} start without asking the visitor`,
      `This website loads ${trackers.join(", ")} as soon as the page opens, with no cookie banner. Under the NDPA (GAID Article 19), cookies and trackers other than strictly necessary ones need the visitor's consent first.`,
      "Add a cookie banner with Accept and Reject buttons, and only start these trackers after Accept. The NDPA kit gives you a banner that does this with one line.");
  } else if ((consentTool || bannerText) && !REJECT.test(text) && !consentTool) {
    add("ndpa_no_reject", "high", "The cookie notice has no Reject button",
      "A cookie notice must let the visitor decline as easily as accept (GAID Articles 7(l) and 19(6)). Only an Accept or OK button was seen.",
      "Add a Reject (or \"Only necessary\") button next to Accept.");
  }
  if (!privacy) {
    add("ndpa_privacy_missing", "high", forms ? "Forms collect personal data, but there's no privacy policy" : "No privacy policy linked",
      `No link to a privacy policy was found on the homepage${forms ? ", although the website has forms that collect names, phone numbers or emails" : ""}. The NDPA requires a privacy policy on your platforms, and privacy notices on the homepage (GAID Article 7(j)–(l), Article 27).`,
      "Publish a privacy policy written for the NDPA and link it in the footer of every page.");
  } else if (policy.text) {
    const t = policy.text;
    if (!/nigeria data protection|ndpa|ndp act|ndpc|data protection commission/i.test(t))
      add("ndpa_policy_not_ndpa", "medium", "The privacy policy doesn't mention the Nigeria Data Protection Act",
        "The privacy policy found doesn't refer to the NDPA or to the Nigeria Data Protection Commission (NDPC). Visitors must be told they can complain to the NDPC (GAID Article 27(3)(j)).",
        "Update the privacy policy for the NDPA 2023, including the right to complain to the NDPC.");
    const rights = [/access/i, /correct|rectif/i, /delet|eras/i, /object/i, /withdraw/i].filter((re) => re.test(t)).length;
    if (rights < 4)
      add("ndpa_policy_rights", "medium", "The privacy policy doesn't list people's rights",
        "People must be told their rights: to see their data, correct it, have it deleted, object, withdraw consent, move it and complain (GAID Article 27(3)(h)).",
        "List these rights and how to use them.");
    if (!/@|contact (us|form)/i.test(t))
      add("ndpa_policy_contact", "low", "No contact for privacy questions",
        "The privacy policy should give an email or form for data requests and complaints (GAID Article 27(3)(i)).",
        "Add a privacy contact email.");
  }
  return { issues: out, facts: { trackers, consentTool, bannerText, forms, privacyUrl: policy?.url ?? null } };
}

export async function runNdpaCheck(domain, html, net) {
  const base = `https://${domain}/`;
  const url = privacyLinkOf(html, base);
  let policy = null;
  if (url) {
    policy = { url, text: "" };
    try {
      const u = new URL(url);
      // The website's own privacy page, or one hosted by the NDPA kit.
      if (u.hostname.replace(/^www\./, "") === domain.replace(/^www\./, "") || /^\/api\/public\/ndpa\/[a-z0-9]{10}\/privacy$/.test(u.pathname)) {
        const r = await net.fetch(url, { headers: { "user-agent": "RoyalmanSEO/1.0 (+https://royalmancloud.com/seo-scan)" } });
        if (r.status >= 200 && r.status < 300) policy.text = strip(await r.text()).slice(0, 200_000);
      }
    } catch { /* keep the link without the text */ }
  }
  const r = ndpaChecks({ html, policy });
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  const issues = r.issues.map((i) => ({ ...i, level: levelOf(i.severity), area: "Data protection" })).sort((a, b) => order[a.severity] - order[b.severity]);
  return { score: scoreOf(issues), issues, facts: r.facts };
}

// ---------- 2. tier calculator (GAID Schedule 7 and Schedule 10) ----------
export const SECTORS = {
  bank: ["Commercial bank", "UHL"], telecom: ["Telecommunications company", "UHL"], insurance: ["Insurance company", "UHL"], multinational: ["Multinational company", "UHL"],
  electricity: ["Electricity distribution company", "UHL"], oilgas: ["Oil and gas company", "UHL"], social_app: ["Public social media app", "UHL"], email_app: ["Public email app", "UHL"],
  devices: ["Communication devices maker", "UHL"], payment_gateway: ["Payment gateway", "UHL"], fintech: ["Fintech", "UHL"],
  mda: ["Government ministry, department or agency", "EHL"], microfinance: ["Microfinance bank", "EHL"], higher_institution: ["University, polytechnic or college", "EHL"],
  hospital: ["Secondary or tertiary hospital", "EHL"], mortgage_bank: ["Mortgage bank", "EHL"],
  school: ["Primary or secondary school", "OHL"], training: ["Corporate training provider", "OHL"], phc: ["Primary health centre", "OHL"], lab: ["Independent medical laboratory", "OHL"],
  hotel_small: ["Hotel or guest house (under 50 rooms)", "OHL"],
  other: ["Other business or organisation", null],
};
export const TIERS = {
  UHL: { name: "Ultra-High Level (UHL)", registration: 25_000_000, renewYearly: false, car: true },
  EHL: { name: "Extra-High Level (EHL)", registration: 10_000_000, renewYearly: false, car: true },
  OHL: { name: "Ordinary-High Level (OHL)", registration: 1_000_000, renewYearly: true, car: false },
};
const RANK = { UHL: 3, EHL: 2, OHL: 1 };
// Schedule 10: audit-return filing fee in kobo by tier and number of people.
export function carFee(tier, people) {
  if (tier === "UHL") return people >= 50_000 ? 100_000_000 : people >= 25_000 ? 75_000_000 : 50_000_000;
  if (tier === "EHL") return people >= 10_000 ? 25_000_000 : people >= 2_500 ? 20_000_000 : 10_000_000;
  return null;
}

// people: personal data of how many people in any 6 months. staff: employees. sensitive: health, biometrics, children, etc.
export function tierOf({ sector = "other", people = 0, staff = 0, sensitive = false, before2023 = true } = {}) {
  people = Math.max(0, Math.floor(Number(people) || 0));
  const bySector = SECTORS[sector]?.[1] ?? null;
  const byCount = people > 5000 ? "UHL" : people > 1000 ? "EHL" : people > 200 ? "OHL" : null;
  let tier = [bySector, byCount].filter(Boolean).sort((a, b) => RANK[b] - RANK[a])[0] ?? null;
  if (!tier && sensitive && people > 200) tier = "OHL";
  const why = [];
  if (bySector) why.push(`${SECTORS[sector][0]}s are named in the ${TIERS[bySector].name} list (GAID Schedule 7).`);
  if (byCount) why.push(`You handle the personal data of about ${people.toLocaleString("en-NG")} people in 6 months (${byCount === "UHL" ? "over 5,000" : byCount === "EHL" ? "over 1,000" : "over 200"}).`);
  if (!tier) {
    return {
      tier: null, majorImportance: false,
      why: [people <= 200 ? "You handle the personal data of 200 people or fewer in 6 months." : "", staff < 15 ? "Traders with fewer than 15 staff who keep only routine contacts and receipts are not of major importance." : ""].filter(Boolean),
      registration: null, car: null, dpo: false,
      duties: ["You don't need to register with the NDPC, but the NDPA still applies: publish a privacy policy, ask before using non-essential cookies, keep data safe, answer people's data requests and report serious breaches to the NDPC within 72 hours.",
        "Check again if you grow past 200 people's data in 6 months."],
    };
  }
  const t = TIERS[tier];
  const fee = carFee(tier, people);
  return {
    tier, name: t.name, majorImportance: true, why,
    registration: { fee: t.registration, renewYearly: t.renewYearly, note: t.renewYearly ? "Register with the NDPC and renew every year (no audit return needed)." : "Register once with the NDPC." },
    car: t.car ? { fee, lateFee: Math.round(fee * 1.5), due: before2023 ? "31 March every year" : "15 months after you started, then every year", viaDpco: true } : null,
    dpo: true,
    duties: [
      "Register with the NDPC on its portal (ndpc.gov.ng).",
      t.car ? `File your NDPA Compliance Audit Return (CAR) through a licensed Data Protection Compliance Organisation (DPCO) by ${before2023 ? "31 March each year" : "15 months after you started, then yearly"}. Filing late adds a 50% penalty.` : "Renew your NDPC registration every year.",
      "Name a Data Protection Officer (DPO).",
      "Publish a privacy policy and show privacy and cookie notices on your homepage.",
      "Do a data protection audit every year, and keep a data protection report every 6 months.",
      "Train staff on data privacy, and report serious breaches to the NDPC within 72 hours.",
    ],
  };
}

// ---------- 3. the kit's documents ----------
export const DATA_KINDS = {
  contact: "Names, phone numbers and email addresses", address: "Home or delivery addresses", payment: "Payment details (card and bank payments are handled by our payment provider; we don't keep full card numbers)",
  financial: "Bank account details", id: "ID details (NIN, BVN, ID cards)", health: "Health information", children: "Information about children or students",
  photos: "Photos, videos or CCTV recordings", location: "Location", online: "Online information (IP address, device, cookies)", employees: "Staff and job applicant records", biometrics: "Fingerprints or face scans",
};
export const SENSITIVE = ["health", "children", "biometrics", "id"];
export const PURPOSES = {
  orders: ["Process and deliver orders", "contract"], accounts: ["Create and manage customer accounts", "contract"], bookings: ["Take bookings and appointments", "contract"],
  payments: ["Take payments and issue receipts", "contract"], support: ["Answer questions and give support", "contract"], education: ["Teach students and keep school records", "contract"],
  healthcare: ["Give medical care and keep patient records", "contract"], recruitment: ["Hire staff and pay salaries", "contract"],
  legal: ["Keep tax and accounting records the law requires", "legal"], security: ["Keep our website, premises and systems secure", "legitimate"],
  marketing: ["Send offers and news (only if you agree)", "consent"], analytics: ["Understand how our website is used (only if you accept cookies)", "consent"],
};
const BASES = { contract: "to provide what you asked for (contract)", legal: "because the law requires it (legal obligation)", legitimate: "for our legitimate interests, which we balance against your rights", consent: "with your consent, which you can withdraw at any time" };
export const THIRD = {
  payment: ["Payment providers (e.g. Korapay, Paystack, Flutterwave)", "to take payments"], hosting: ["Our website and hosting provider", "to run our website and store data"],
  email: ["Our email and messaging providers", "to send emails and messages"], whatsapp: ["WhatsApp (Meta)", "to chat with you when you message us"],
  analytics: ["Google Analytics", "to measure website visits (only after you accept cookies)"], ads: ["Advertising platforms (Meta, Google, TikTok)", "to show our adverts (only after you accept cookies)"],
  sms: ["SMS providers", "to send texts and codes"], delivery: ["Delivery and logistics companies", "to deliver orders"], accountants: ["Our accountants and auditors", "to keep our books"],
  government: ["Government agencies (e.g. FIRS, CAC, the police) when the law requires", "to obey the law"],
};

const clean = (s, n = 300) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const list = (items) => items.map((x) => `- ${x}`).join("\n");

// Answers in, documents out (plain text with "# " headings and "- " bullets, shown and printed by the portal).
export function documents(a, { today = new Date().toISOString().slice(0, 10), privacyUrl = "" } = {}) {
  const name = clean(a.name, 120) || "Our business";
  const contact = clean(a.email, 120);
  const dpo = clean(a.dpoName, 80);
  const where = [clean(a.address, 200), clean(a.phone, 30)].filter(Boolean).join(" · ");
  const data = (a.data ?? []).filter((k) => DATA_KINDS[k]);
  const purposes = (a.purposes ?? []).filter((k) => PURPOSES[k]);
  const third = (a.thirdParties ?? []).filter((k) => THIRD[k]);
  const sensitive = data.filter((k) => SENSITIVE.includes(k));
  const bases = [...new Set(purposes.map((p) => PURPOSES[p][1]))];
  const retention = clean(a.retention, 300) || "only as long as we need it for the reasons above, and for up to 6 years afterwards for tax and accounting records the law requires";
  const usesCookies = third.includes("analytics") || third.includes("ads") || !!a.otherTrackers;
  const tier = tierOf({ sector: a.sector, people: a.people, staff: a.staff, sensitive: sensitive.length > 0, before2023: a.before2023 !== false });

  const privacy = `# Privacy policy — ${name}
Last updated: ${today}

${name} ("we") respects your privacy. This policy explains what personal data we collect, why, who we share it with and your rights under the Nigeria Data Protection Act 2023 (NDPA).

# Who we are
${name}${where ? `, ${where}` : ""}.${contact ? ` Privacy contact: ${contact}.` : ""}${dpo ? ` Data Protection Officer: ${dpo}.` : ""}

# What we collect
${list(data.length ? data.map((k) => DATA_KINDS[k]) : [DATA_KINDS.contact])}
${sensitive.length ? `\nSome of this is sensitive personal data (${sensitive.map((k) => DATA_KINDS[k].toLowerCase()).join("; ")}). We collect it only with your explicit consent or where the law allows, and protect it with extra care.${data.includes("children") ? " For children, we ask a parent or guardian." : ""}\n` : ""}
# How we collect it
From you (forms, orders, messages, calls and visits), from your use of our website${usesCookies ? " (including cookies, after you accept them)" : ""}, and from partners who send it with your permission.

# Why we use it, and our lawful basis
${list((purposes.length ? purposes : ["orders", "support"]).map((p) => `${PURPOSES[p][0]}: ${BASES[PURPOSES[p][1]]}`))}

# Who we share it with
We never sell your personal data. We share it only with:
${list(third.length ? third.map((k) => `${THIRD[k][0]}, ${THIRD[k][1]}`) : ["Service providers who help us run our business, under written agreements to protect it"])}
${a.abroad ? "\nSome of these providers store data outside Nigeria. When that happens we make sure your data stays protected as the NDPA requires (adequate protection, contracts or your consent).\n" : ""}
# How long we keep it
We keep personal data ${retention}. Then we delete it or make it anonymous.

# How we protect it
We use secure (HTTPS) connections, passwords and access only for staff who need it, trusted providers and regular backups. If a breach puts your data at serious risk, we will tell you straight away and report it to the Nigeria Data Protection Commission (NDPC) within 72 hours.

# Your rights
Under the NDPA you have the right to:
${list(["Know what personal data we hold about you and get a copy", "Have wrong or incomplete data corrected", "Have your data deleted when we no longer need it", "Ask us to limit how we use it", "Object to how we use it, including to stop marketing at any time", "Receive your data in a common format or have it sent to another organisation", "Withdraw your consent at any time (this doesn't affect what we did before)", "Not be subject to decisions made only by computers that affect you seriously", "Complain to the Nigeria Data Protection Commission (ndpc.gov.ng)"])}

To use any of these rights, contact us${contact ? ` at ${contact}` : ""}. We will reply as soon as we can and within 30 days, free of charge.
${usesCookies ? `\n# Cookies\nWe use cookies that are needed for the website to work. We use other cookies (${third.filter((k) => k === "analytics" || k === "ads").map((k) => THIRD[k][0]).join(", ") || "measurement and advertising"}) only if you click Accept on our cookie banner. You can change your choice at any time with "Cookie settings" at the bottom of our website.\n` : ""}
# Changes
We may update this policy. The date at the top shows the latest version.

# Complaints
If you're unhappy with how we handle your data, contact us first. You can also complain to the Nigeria Data Protection Commission (NDPC): ndpc.gov.ng.`;

  const cookies = `# Cookie notice — ${name}
${usesCookies ? `We use cookies on our website.

# Necessary cookies
These keep the website working and secure (for example sign-in, cart and security). They don't need your consent.

# Other cookies (only if you accept)
${list(third.filter((k) => k === "analytics" || k === "ads").map((k) => `${THIRD[k][0]}, ${THIRD[k][1]}`).concat(a.otherTrackers ? [clean(a.otherTrackers, 200)] : []))}

These start only after you click Accept. If you click Reject, they don't run.

# Your choice
You can change or withdraw your choice at any time with "Cookie settings" at the bottom of every page. The cookies are used by ${name}${contact ? ` (${contact})` : ""}.` : `Our website uses only the cookies it needs to work and stay secure (for example sign-in and cart). We don't use advertising or tracking cookies, so we don't ask for cookie consent. If this changes, we will ask you first with a cookie banner.`}`;

  const requests = `# Handling data requests — staff steps
For requests from customers, staff or anyone else about their personal data (access, correction, deletion, objection, moving data, withdrawing consent).

${list([
    `Requests can come by email${contact ? ` (${contact})` : ""}, phone, letter, WhatsApp or in person. Every staff member passes them to ${dpo || "the person in charge of privacy"} the same day.`,
    "Write it in the request log: date, name, what they asked for, who handles it.",
    "Check who they are (ask for the phone number or email we already have). Don't give data to anyone else.",
    "Find their data in every place we keep it: computers, phones, WhatsApp, paper files, email, apps.",
    "Do what they asked, or explain clearly why the law doesn't let us (for example tax records we must keep).",
    "Reply in writing within 30 days, free of charge. Keep a copy of the reply.",
    "Marketing objections: stop at once, and record it so they aren't messaged again.",
  ])}`;

  const breach = `# Data breach plan
A breach is when personal data is lost, stolen, seen by the wrong person, changed or destroyed by mistake or attack (for example a hacked website, a lost phone or laptop, an email sent to the wrong person).

${list([
    `Tell ${dpo || "the person in charge of privacy"} at once.`,
    "Stop it: change passwords, lock or wipe the lost device, take the affected system offline, ask anyone who got the data by mistake to delete it.",
    "Write down what happened, when it was found, what data and how many people are affected.",
    "If it is likely to put people's rights at risk, report it to the Nigeria Data Protection Commission (NDPC) within 72 hours of finding it (ndpc.gov.ng). Don't wait until you have every detail.",
    "If the risk to people is high, tell them straight away, in plain words: what happened, what data, what we're doing and what they should do (for example change a password, watch for scam calls).",
    "Fix the cause, and keep a record of every breach, even small ones not reported.",
  ])}`;

  const ropa = `# Record of processing activities
Organisation: ${name}${dpo ? ` · Data Protection Officer: ${dpo}` : ""}${contact ? ` · ${contact}` : ""}
Date: ${today}

${(purposes.length ? purposes : ["orders", "support"]).map((p) => `# ${PURPOSES[p][0]}
- Lawful basis: ${BASES[PURPOSES[p][1]]}
- People: ${p === "recruitment" ? "staff and job applicants" : p === "education" ? "students and parents" : p === "healthcare" ? "patients" : "customers and website visitors"}
- Data: ${(data.length ? data : ["contact"]).map((k) => DATA_KINDS[k].split(" (")[0]).join("; ")}
- Shared with: ${third.length ? third.map((k) => THIRD[k][0].split(" (")[0]).join("; ") : "no one outside the business"}
- Kept for: ${retention}
- Outside Nigeria: ${a.abroad ? "yes, by some providers" : "no"}`).join("\n\n")}`;

  const checklist = `# Staff privacy checklist
${list([
    "Only collect the personal data you need for the job.",
    "Lock your phone and computer with a PIN or password. Don't share passwords.",
    "Don't send customer lists or ID cards in group chats or personal email.",
    "Keep paper files with personal data in a locked drawer, and shred them when no longer needed.",
    "Before sending an email or WhatsApp with personal data, check the recipient.",
    "Pass every data request to the privacy contact the same day.",
    "Report a lost device, hacked account or wrong send at once. Don't hide it.",
    "Only send marketing to people who agreed, and stop as soon as they ask.",
    "Attend the yearly data privacy training.",
  ])}`;

  return { tier, usesCookies, docs: [
    { id: "privacy", title: "Privacy policy", body: privacy, publish: privacyUrl || null },
    { id: "cookies", title: "Cookie notice", body: cookies },
    { id: "requests", title: "Handling data requests", body: requests },
    { id: "breach", title: "Data breach plan", body: breach },
    { id: "ropa", title: "Record of processing activities", body: ropa },
    { id: "checklist", title: "Staff privacy checklist", body: checklist },
  ] };
}

// ---------- 4. cookie banner ----------
// One line on any website: <script src="https://royalmancloud.com/api/public/ndpa/CODE/banner.js" async></script>
// Trackers are marked type="text/plain" data-consent="analytics" (or "ads") and only run after Accept. The banner sits
// in the middle of the screen, Accept and Reject are the same size, and "Cookie settings" brings it back (GAID Art. 7(l), 19).
export function bannerJs({ code, name, policyUrl, categories = ["analytics"] }) {
  const cfg = JSON.stringify({ code, name: clean(name, 80), policyUrl, categories }).replace(/</g, "\\u003c");
  return `(function(){"use strict";var C=${cfg};var K="rc_consent_"+C.code;
function get(){try{return JSON.parse(localStorage.getItem(K)||"null")}catch(e){return null}}
function run(){var s=get();if(!s||!s.ok)return;document.querySelectorAll('script[type="text/plain"][data-consent]').forEach(function(o){if(o.dataset.done)return;o.dataset.done="1";var n=document.createElement("script");for(var i=0;i<o.attributes.length;i++){var a=o.attributes[i];if(a.name!=="type")n.setAttribute(a.name,a.value)}n.text=o.text;o.parentNode.insertBefore(n,o)});if(window.gtag)window.gtag("consent","update",{analytics_storage:"granted",ad_storage:"granted",ad_user_data:"granted",ad_personalization:"granted"})}
function save(ok){try{localStorage.setItem(K,JSON.stringify({ok:ok,at:Date.now()}))}catch(e){}close();if(ok)run();else if(get()&&!ok&&document.querySelector('script[data-done]'))location.reload()}
var box;function close(){if(box){box.remove();box=null}}
function el(t,css,txt){var e=document.createElement(t);if(css)e.style.cssText=css;if(txt)e.textContent=txt;return e}
function show(){if(box)return;box=el("div","position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px;font:15px/1.5 system-ui,sans-serif");box.setAttribute("role","dialog");box.setAttribute("aria-label","Cookie choice");
var c=el("div","background:#fff;color:#111;max-width:440px;width:100%;border-radius:14px;padding:20px;box-shadow:0 10px 40px rgba(0,0,0,.3)");
c.appendChild(el("b","display:block;font-size:17px;margin-bottom:6px","Cookies on this website"));
c.appendChild(el("p","margin:0 0 10px",C.name+" uses cookies the website needs to work. With your OK we also use cookies to measure visits"+(C.categories.indexOf("ads")>=0?" and show our adverts":"")+". You can change this any time with \\u201cCookie settings\\u201d at the bottom of the page."));
if(C.policyUrl){var a=el("a","color:#0b57d0","Read our privacy policy");a.href=C.policyUrl;a.target="_blank";a.rel="noopener";c.appendChild(a)}
var row=el("div","display:flex;gap:10px;margin-top:16px");var no=el("button","flex:1;padding:11px;border-radius:10px;border:1px solid #111;background:#fff;color:#111;font-weight:600;cursor:pointer","Reject");var yes=el("button","flex:1;padding:11px;border-radius:10px;border:1px solid #111;background:#111;color:#fff;font-weight:600;cursor:pointer","Accept");
no.onclick=function(){save(false)};yes.onclick=function(){save(true)};row.appendChild(no);row.appendChild(yes);c.appendChild(row);box.appendChild(c);document.body.appendChild(box)}
function link(){var l=el("button","position:fixed;left:10px;bottom:10px;z-index:2147483646;padding:6px 10px;border-radius:8px;border:1px solid #ccc;background:#fff;color:#333;font:12px system-ui,sans-serif;cursor:pointer;opacity:.85","Cookie settings");l.onclick=show;document.body.appendChild(l)}
function start(){link();var s=get();if(s===null)show();else run()}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start()})();`;
}
