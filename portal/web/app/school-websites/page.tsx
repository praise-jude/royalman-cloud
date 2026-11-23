import Link from "next/link";
import { COMPANY } from "@/lib/company";
import { HeroShapes } from "@/components/backdrop";

export const metadata = {
  title: "School websites",
  description: "A professional website for your nursery, primary or secondary school: online admission form, admin dashboard, WhatsApp, news and gallery. ₦150,000 one-time, hosted in Nigeria.",
};

// The demo school runs on our own hosting (client-sites/fand-triple-d-academy, installed with tools/deploy.sh).
const DEMO = "https://h-hbh86cv.royalmancloud.com/school-demo/";
const SETUP = 150000;
const HOSTING = 2500;
const DOMAIN = 15900;
const naira = (n: number) => "₦" + n.toLocaleString("en-NG");
const wa = (text: string) => `${COMPANY.whatsappHref}?text=${encodeURIComponent(text)}`;

const FEATURES: [string, string, string][] = [
  ["📝", "Online admission form", "Parents apply from their phone in two minutes. Each application gets a reference number and lands in your dashboard."],
  ["📊", "Admin dashboard", "See new applications, call or WhatsApp parents, track each one from “New” to “Admitted”, and download everything to Excel."],
  ["💬", "WhatsApp everywhere", "A chat button on every page and an enquiry button on the admission page, straight to your school’s WhatsApp."],
  ["📰", "News & announcements", "Post resumption dates, events, exams and holidays yourself, in minutes, without calling a developer."],
  ["🖼️", "Photo gallery", "Upload pictures from your phone; they are resized automatically so the site stays fast on mobile data."],
  ["🪪", "Digital contact card", "One link for WhatsApp status and flyers: call, WhatsApp, directions, save contact and apply online."],
  ["🎨", "Your name, crest and colours", "Your school’s name, motto, colours and logo on every page — or a crest drawn for you in your colours."],
  ["👥", "Staff accounts", "Give the admissions officer their own login. Only administrators can change settings."],
  ["📱", "Made for phones", "Looks right on every phone, tablet and computer, with free HTTPS and Google-friendly pages."],
];

const FAQ: [string, string][] = [
  ["How long does it take?", "Your website is ready within 3 days of receiving your school’s details and photos. Connecting your domain can add up to a day while it registers."],
  ["Can we update the website ourselves?", "Yes. From the admin dashboard you change text, photos, news, gallery, facilities, school hours and contact details — no technical knowledge needed."],
  ["What do you need from us?", "Your school name, motto, colours or logo, address, phone and WhatsApp number, and some photos of the school. We do the rest."],
  ["Who owns the domain?", "The domain (e.g. yourschool.com.ng) is registered in the school’s name. You can move it any time."],
  ["Is there a monthly fee?", `Hosting is ${naira(HOSTING)} a month after the first month, which is included. The domain renews yearly.`],
  ["What about photos of pupils?", "Only upload photos of children with their parents’ permission. Until your photos arrive, the site uses tidy drawn pictures."],
];

export default function SchoolWebsites() {
  return (
    <>
      <section className="hero wrap" style={{ position: "relative" }}>
        <HeroShapes />
        <div className="stack" style={{ gap: 14, maxWidth: 780, margin: "0 auto", position: "relative" }}>
          <span className="tag gold" style={{ alignSelf: "center" }}>For nursery, primary &amp; secondary schools</span>
          <h1 style={{ fontSize: "clamp(32px, 6vw, 52px)" }}>A professional website <span className="grad">for your school</span></h1>
          <p className="soft" style={{ fontSize: 18 }}>Take admissions online, keep parents informed and look trusted on Google — with a website your staff can update themselves. <b>Ready in 3 days.</b></p>
          <div className="row" style={{ justifyContent: "center", flexWrap: "wrap", gap: 10 }}>
            <a className="btn primary" href={DEMO} target="_blank" rel="noopener noreferrer">See the live demo school</a>
            <a className="btn" href={wa("Hello Royalman Cloud, I want a website for my school.")} target="_blank" rel="noopener noreferrer">Request on WhatsApp</a>
          </div>
        </div>
      </section>

      <section className="wrap">
        <div className="grid g3">
          <div className="card hl">
            <h3 style={{ fontSize: 16 }}>School website</h3>
            <div style={{ fontSize: 34, fontWeight: 800, margin: "4px 0" }}>{naira(SETUP)}</div>
            <p className="muted small">One-time. Set up with your name, crest, colours, content and photos, plus a short training for your staff. Ready within 3 days of receiving your details and photos.</p>
          </div>
          <div className="card">
            <h3 style={{ fontSize: 16 }}>Hosting</h3>
            <div style={{ fontSize: 34, fontWeight: 800, margin: "4px 0" }}>{naira(HOSTING)}<span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>/month</span></div>
            <p className="muted small">First month included. Fast Nigerian-friendly hosting with free HTTPS and daily care.</p>
          </div>
          <div className="card">
            <h3 style={{ fontSize: 16 }}>Domain</h3>
            <div style={{ fontSize: 34, fontWeight: 800, margin: "4px 0" }}>{naira(DOMAIN)}<span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>/year</span></div>
            <p className="muted small">yourschool.com.ng in the school’s name — or bring the domain you already have.</p>
          </div>
        </div>
      </section>

      <section className="section wrap stack" style={{ gap: 18 }}>
        <h2 style={{ fontSize: 28 }}>Everything a school needs</h2>
        <div className="grid g3">
          {FEATURES.map(([icon, title, text]) => (
            <div key={title} className="card">
              <div style={{ fontSize: 26 }} aria-hidden="true">{icon}</div>
              <h3 style={{ fontSize: 16, marginTop: 8 }}>{title}</h3>
              <p className="muted small" style={{ marginTop: 6 }}>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section wrap stack" style={{ gap: 18 }}>
        <h2 style={{ fontSize: 28 }}>Try the demo</h2>
        <div className="card" style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))" }}>
          <div><h3 style={{ fontSize: 16 }}>Demo school website</h3><p className="muted small">Open the menu, read the pages and try the admission form on your phone.</p>
            <a className="btn sm" href={DEMO} target="_blank" rel="noopener noreferrer">Open the demo</a></div>
          <div><h3 style={{ fontSize: 16 }}>Admission form</h3><p className="muted small">The form parents fill. (It’s a demo: please don’t send real details.)</p>
            <a className="btn sm" href={`${DEMO}admissions.php#apply`} target="_blank" rel="noopener noreferrer">See the form</a></div>
          <div><h3 style={{ fontSize: 16 }}>Contact card</h3><p className="muted small">The link schools share on WhatsApp status and flyers.</p>
            <a className="btn sm" href={`${DEMO}card.php`} target="_blank" rel="noopener noreferrer">Open the card</a></div>
        </div>
      </section>

      <section className="section wrap stack" style={{ gap: 18 }}>
        <h2 style={{ fontSize: 28 }}>How it works</h2>
        <div className="grid g3">
          {[["1", "Tell us about your school", "Send your name, colours or logo, address, phone and some photos on WhatsApp."],
            ["2", "We build and you review", "Within 3 days, your website and contact card are ready on a preview address for you to check."],
            ["3", "Go live", "We connect your domain, train your staff, and parents can start applying online."]].map(([n, t, d]) => (
            <div key={n} className="card"><div className="tag gold" style={{ marginBottom: 10 }}>Step {n}</div><h3 style={{ fontSize: 16 }}>{t}</h3><p className="muted small" style={{ marginTop: 6 }}>{d}</p></div>
          ))}
        </div>
      </section>

      <section className="section wrap stack" style={{ gap: 12, maxWidth: 820 }}>
        <h2 style={{ fontSize: 28 }}>Questions</h2>
        {FAQ.map(([q, a]) => (
          <details key={q} className="card"><summary style={{ fontWeight: 700, cursor: "pointer" }}>{q}</summary><p className="muted" style={{ marginTop: 10 }}>{a}</p></details>
        ))}
      </section>

      <section className="section wrap">
        <div className="card hl" style={{ textAlign: "center", display: "grid", gap: 12, justifyItems: "center" }}>
          <h2 style={{ fontSize: 26 }}>Ready to take admissions online?</h2>
          <p className="muted">Chat with us on WhatsApp — we’ll answer your questions and show you the demo.</p>
          <div className="row" style={{ justifyContent: "center", flexWrap: "wrap", gap: 10 }}>
            <a className="btn primary" href={wa("Hello Royalman Cloud, I want a website for my school. My school's name is: ")} target="_blank" rel="noopener noreferrer">Request on WhatsApp</a>
            <Link className="btn" href="/templates">See websites for other businesses</Link>
          </div>
          <p className="muted small">Prices in naira. Hosting renews at {naira(HOSTING)} a month after the first month; the domain renews yearly.</p>
        </div>
      </section>
    </>
  );
}
