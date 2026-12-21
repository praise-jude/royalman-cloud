import Link from "next/link";
import { COMPANY } from "@/lib/company";
import { HeroShapes } from "@/components/backdrop";

export const metadata = { title: "Website templates", description: "Ready-made business websites for Nigerian businesses, set up for you with your name, photos and prices. From ₦35,000." };

// The ready-made designs live on our own demo hosting account. Cards show small saved pictures
// (public/templates-preview, 640×400 WebP) so the page stays light; "Live preview" opens the real site.
const TEMPLATE_HOST = "https://h-hbh86cv.royalmancloud.com";
const HOSTING_MONTHLY = 2500;

type T = { slug: string; cat: string; name: string; does: string; price: number };
const TEMPLATES: T[] = [
  { slug: "restaurant", cat: "Restaurant & food", name: "Ẹ̀wà Kitchen", does: "Menu with tabs, story, reviews and table booking.", price: 35000 },
  { slug: "church", cat: "Church & ministry", name: "Grace Harvest Assembly", does: "Service times, sermons, events, giving details and first-visit form.", price: 35000 },
  { slug: "salon", cat: "Salon, barber & spa", name: "Glow & Crown Studio", does: "Price list, looks gallery, stylists and WhatsApp booking.", price: 35000 },
  { slug: "school", cat: "School & crèche", name: "Brightpath Academy", does: "Programmes, admission steps, fees table and tour booking.", price: 35000 },
  { slug: "fashion", cat: "Fashion & boutique", name: "ADIRE HOUSE", does: "Product grid with filters, bag, made-to-measure and newsletter.", price: 50000 },
  { slug: "realestate", cat: "Real estate", name: "Keystone Properties", does: "Property search, listings, saved favourites and inspection requests.", price: 50000 },
  { slug: "logistics", cat: "Logistics & dispatch", name: "SwiftDrop", does: "Instant delivery price calculator, parcel tracking and business plans.", price: 50000 },
  { slug: "law", cat: "Law firm & consultant", name: "Okafor & Bello", does: "Practice areas, partners, questions and answers, consultation request.", price: 35000 },
  { slug: "events", cat: "Events & photography", name: "Lumen Studios", does: "Photo gallery with zoom, packages and date check.", price: 35000 },
  { slug: "clinic", cat: "Clinic & pharmacy", name: "CarePoint Clinic", does: "Appointment booking with time slots, doctors, HMOs and live opening hours.", price: 50000 },
  { slug: "hotel", cat: "Hotel & shortlet", name: "Palmview Suites", does: "Rooms with nightly prices, date check with the total, and booking on WhatsApp.", price: 50000 },
  { slug: "autos", cat: "Car dealer", name: "Prime Motors", does: "Car search by make, price and year, inspection requests and a monthly payment calculator.", price: 50000 },
  { slug: "gym", cat: "Gym & fitness", name: "IronHouse Fitness", does: "Class timetable by day, membership plans, BMI check and free-session booking.", price: 35000 },
  { slug: "farm", cat: "Farm & food produce", name: "GreenAcre Farms", does: "Produce basket with prices, delivery areas and bulk orders for restaurants.", price: 35000 },
  { slug: "bakery", cat: "Bakery & cakes", name: "Sugar & Crumb", does: "Cake builder with live price, pastry menu and party orders.", price: 35000 },
  { slug: "ngo", cat: "NGO & foundation", name: "Hope Rising Foundation", does: "Programmes with progress bars, donation amounts, bank details and volunteer form.", price: 35000 },
];

const naira = (n: number) => "₦" + n.toLocaleString("en-NG");
const order = (t: T) => `${COMPANY.whatsappHref}?text=${encodeURIComponent(`Hello Royalman Cloud, I want the ${t.cat} website template (${t.name} design, ${naira(t.price)}).`)}`;

export default function TemplatesPage() {
  return (
    <>
      <section className="hero wrap" style={{ position: "relative" }}>
        <HeroShapes />
        <div className="stack" style={{ gap: 14, maxWidth: 760, margin: "0 auto", position: "relative" }}>
          <span className="tag gold" style={{ alignSelf: "center" }}>Done for you</span>
          <h1 style={{ fontSize: "clamp(32px, 6vw, 52px)" }}>Ready-made websites, <span className="grad">set up for you</span></h1>
          <p className="soft" style={{ fontSize: 18 }}>Pick a design for your kind of business. We put in your name, logo, photos, prices and WhatsApp number and put it live on Royalman hosting with free HTTPS.</p>
        </div>
      </section>

      <section className="wrap">
        <div className="grid g3">
          {[
            ["Standard website", 35000, "One-time. Restaurant, church, salon, school, law firm, events, gym, farm, bakery and NGO designs."],
            ["Advanced website", 50000, "One-time. Shop, property, delivery, clinic, hotel and car dealer designs with search, calculators or booking."],
            ["Hosting", HOSTING_MONTHLY, "Per month. First month included. Use your own .com or .com.ng name."],
          ].map(([h, p, d], i) => (
            <div key={h as string} className={`card${i === 1 ? " hl" : ""}`}>
              <h3 style={{ fontSize: 16 }}>{h}</h3>
              <div style={{ fontSize: 30, fontWeight: 800, margin: "4px 0" }}>{naira(p as number)}{i === 2 && <span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>/month</span>}</div>
              <p className="muted small">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="wrap" style={{ marginTop: 20 }}>
        <Link href="/school-websites" className="card hl" style={{ display: "flex", gap: 14, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", textDecoration: "none", color: "inherit" }}>
          <span><b>Run a school?</b> <span className="muted">Get a full school website with online admissions and an admin dashboard.</span></span>
          <span className="btn sm primary">School websites →</span>
        </Link>
      </section>

      <section className="section wrap stack" style={{ gap: 18 }}>
        <h2 style={{ fontSize: 28 }}>Pick a design</h2>
        <div className="grid g3">
          {TEMPLATES.map((t) => {
            const url = `${TEMPLATE_HOST}/templates/${t.slug}/`;
            return (
              <div key={t.slug} className="card stack" style={{ gap: 10, padding: 14 }}>
                <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open the ${t.name} preview`}><img src={`/templates-preview/${t.slug}.webp`} alt={`${t.name} website design`} width={640} height={400} loading="lazy" decoding="async" style={{ display: "block", width: "100%", height: "auto", aspectRatio: "16 / 10", borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)" }} /></a>
                <span className="small" style={{ fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--gold)" }}>{t.cat}</span>
                <h3 style={{ margin: 0 }}>{t.name}</h3>
                <p className="muted small" style={{ margin: 0, flex: 1 }}>{t.does}</p>
                <a href={url} target="_blank" rel="noopener noreferrer" className="small" style={{ overflowWrap: "anywhere" }}>{url.replace("https://", "")}</a>
                <div className="row between" style={{ alignItems: "baseline", borderTop: "1px dashed var(--border)", paddingTop: 10 }}>
                  <b style={{ fontSize: 22 }}>{naira(t.price)}</b><span className="muted small">one-time setup</span>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <a href={url} target="_blank" rel="noopener noreferrer" className="btn sm" style={{ flex: 1 }}>Live preview</a>
                  <a href={order(t)} target="_blank" rel="noopener noreferrer" className="btn sm primary" style={{ flex: 1 }}>Order on WhatsApp</a>
                </div>
              </div>
            );
          })}
        </div>
        <p className="muted small">Previews use sample businesses: names, numbers and pictures are placeholders, and their forms don't send anything. Hosting renews at {naira(HOSTING_MONTHLY)} a month after the first month. Want it for free and do it yourself? Try the <Link href="/website-builder">Website builder</Link>.</p>
      </section>
    </>
  );
}
