// A one-page sample website for a business found in Find clients, so they can see what they'd be buying. It is clearly
// marked as a sample, hidden from search engines, and uses only what Google Maps already shows (name, phone, address).
// Everything else is an obvious placeholder: nothing is made up about the business.
import { intlPhone } from "./reviews.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Colour and the three things to offer, by the kind of business Google says it is.
const STYLES = [
  [/hotel|lodg|suite|apartment|guest|inn\b|resort/i, "#7a4b12", ["Our rooms", "Food and drinks", "Events and meetings"], "Book your stay"],
  [/school|academy|college|nursery|education/i, "#14507a", ["Our classes", "Admissions", "School life"], "Ask about admission"],
  [/clinic|hospital|pharm|dental|medical|health|laborator/i, "#0f6b5c", ["Our services", "Our team", "Opening hours"], "Book a visit"],
  [/restaurant|food|bakery|cafe|eatery|kitchen|bar\b/i, "#8a2b1d", ["Our menu", "Delivery and takeaway", "Parties and catering"], "Order now"],
  [/salon|beauty|spa|barber/i, "#7a1e5c", ["Our services", "Our prices", "Our work"], "Book an appointment"],
  [/church|mosque|ministry/i, "#3b2b78", ["Service times", "Our programmes", "Join us"], "Get in touch"],
];
const OTHER = [null, "#1f3a5f", ["What we do", "Why choose us", "Our prices"], "Get in touch"];

export function renderSample(lead, { price, portal, contact }) {
  const [, colour, offers, action] = STYLES.find(([re]) => re.test(`${lead.kind ?? ""} ${lead.name}`)) ?? OTHER;
  const name = esc(lead.name), wa = intlPhone(lead.phone);
  const cost = price ? `₦${(price / 100).toLocaleString("en-NG")}, paid once` : "";
  const buttons = [
    wa ? `<a class="b" href="https://wa.me/${wa}">${esc(action)} on WhatsApp</a>` : "",
    lead.phone ? `<a class="b o" href="tel:${esc(String(lead.phone).replace(/[^\d+]/g, ""))}">Call ${esc(lead.phone)}</a>` : "",
  ].join("");
  return `<!doctype html><html lang="en-NG"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Sample website for ${name}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1c1c1e;line-height:1.55;background:#fff}
.note{background:#fff4ce;color:#5c4400;padding:10px 16px;text-align:center;font-size:14px}
header{background:${colour};color:#fff;padding:64px 20px;text-align:center}h1{margin:0 0 8px;font-size:clamp(30px,7vw,52px);line-height:1.15}header p{margin:0 0 22px;opacity:.9}
.b{display:inline-block;margin:6px;padding:12px 20px;border-radius:8px;background:#fff;color:${colour};font-weight:700;text-decoration:none}.b.o{background:transparent;color:#fff;border:2px solid #fff}
section{max-width:900px;margin:0 auto;padding:40px 20px}h2{color:${colour};margin-top:0}
.g{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}.c{border:1px solid #e5e5ea;border-radius:12px;padding:18px}
.p{height:130px;border-radius:8px;background:linear-gradient(135deg,${colour}22,${colour}55);display:flex;align-items:center;justify-content:center;color:${colour};font-size:14px;margin-bottom:10px}
.buy{background:#111;color:#fff;text-align:center;padding:40px 20px}.buy a.b{background:#e8b64c;color:#111}.buy small{opacity:.75}
</style></head><body>
<div class="note"><b>This is a sample.</b> Royalman Cloud made it to show what a website for ${name} could look like. It is not their official website.</div>
<header><h1>${name}</h1>${lead.kind || lead.address ? `<p>${esc([lead.kind, lead.address].filter(Boolean).join(" · "))}</p>` : ""}${buttons}</header>
<section><h2>Welcome</h2><p>This space tells customers about ${name} in your own words: what you offer, who it is for and why they should come to you.</p></section>
<section><div class="g">${offers.map((o) => `<div class="c"><div class="p">Your photo here</div><h3>${esc(o)}</h3><p>Your details and prices go here.</p></div>`).join("")}</div></section>
<section><h2>Find us</h2><p>${esc(lead.address ?? "Your address goes here.")}</p>${lead.maps_url && /^https:\/\//.test(lead.maps_url) ? `<p><a href="${esc(lead.maps_url)}">Open in Google Maps →</a></p>` : ""}</section>
<div class="buy"><h2 style="color:#fff">Want this website for ${name}?</h2><p>We add your own words and photos and put it online${cost ? ` for <b>${cost}</b>` : ""}.</p>
<a class="b" href="${esc(portal)}/services?pay=website-starter">Get this website</a><a class="b o" href="mailto:${esc(contact)}?subject=${encodeURIComponent(`Website for ${lead.name}`)}">Ask a question</a>
<p><small>Royalman Cloud · ${esc(contact)}</small></p></div>
</body></html>`;
}
