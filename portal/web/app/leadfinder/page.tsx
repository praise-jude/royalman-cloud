import Link from "next/link";
import { Info } from "@/components/info";
import { LeadPreview, Plans } from "./preview";

const BASE = "https://royalmancloud.com";

export const metadata = {
  title: "LeadFinder AI: find clients for your web or app business in Nigeria and Africa",
  description: "Get clients in Nigeria, Ghana, Kenya, South Africa and across Africa: businesses that need a website, SEO, an app or a fix, checked and scored. Search in plain English, let autopilot email them with follow-ups, or send on WhatsApp. 20 free leads a month, plans in naira.",
  keywords: ["find clients in Nigeria", "leads for web developers", "web design clients Lagos", "B2B leads Nigeria", "business leads Africa", "get clients as a freelancer in Nigeria", "lead generation Nigeria", "digital agency leads Ghana Kenya South Africa"],
  alternates: { canonical: `${BASE}/leadfinder` },
  openGraph: { title: "LeadFinder AI: clients for web and app developers in Nigeria and Africa", description: "Checked businesses that need a website, SEO or an app. Plain-English search, autopilot emails and WhatsApp. 20 free leads a month.", url: `${BASE}/leadfinder`, type: "website", images: [{ url: "/og-image.png", width: 1200, height: 630 }] },
  twitter: { card: "summary_large_image", title: "LeadFinder AI: find clients in Nigeria and Africa", description: "Checked business leads for web and app developers. 20 free leads a month.", images: ["/og-image.png"] },
};

// Answers people search for; shown on the page and given to Google and AI assistants as an FAQ.
const FAQ: [string, string][] = [
  ["How do I find clients for my web design business in Nigeria?", "Sign up to LeadFinder AI, say what you build and where you work, and search in plain English, like \"hotels in Abuja with no website\" or \"law firms in Lekki without SSL\". You get checked businesses that need that work, each with a score and the problems we found, and a ready email or WhatsApp message."],
  ["Is LeadFinder free?", "Yes, to start. The free plan gives 20 leads a month. Paid monthly plans give more leads and more autopilot emails, priced in naira and paid from your Royalman Cloud wallet by card, bank transfer or USSD. No dollar card needed."],
  ["Which countries does LeadFinder cover?", "Nigeria first (Lagos, Abuja, Port Harcourt, Ibadan, Kano and more), then Ghana, Kenya, South Africa, Rwanda, Uganda, Tanzania, Egypt, Morocco, Cameroon, Côte d'Ivoire, Senegal, Ethiopia, Zambia and Botswana."],
  ["Can LeadFinder email the businesses for me?", "Yes. Turn on autopilot and tell it who to go after. It claims matching leads, writes a personal email for each, sends it with your name and follows up until they reply, click \"I'm interested\" or book a call. Replies come straight to your own email."],
  ["Where do the leads come from?", "Only from what each business publishes on its own website and public business listing. We never buy or scrape personal data, and every email has a one-click opt-out that we respect for everyone on LeadFinder."],
  ["Does LeadFinder work with HubSpot or my own tools?", "Yes. Connect HubSpot to send contacts and won deals there, upload a CSV of up to 30,000 businesses, or connect AI tools like Claude through our MCP server with your developer API key."],
];
const LD = [
  { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  { "@context": "https://schema.org", "@type": "SoftwareApplication", name: "LeadFinder AI", applicationCategory: "BusinessApplication", operatingSystem: "Web",
    description: "Finds businesses in Nigeria and across Africa that need a website, SEO, an app or a fix, checks and scores them, and emails them for web developers and agencies with follow-ups.",
    url: `${BASE}/leadfinder`, areaServed: ["Nigeria", "Ghana", "Kenya", "South Africa", "Rwanda", "Uganda", "Tanzania", "Egypt", "Morocco", "Cameroon", "Senegal", "Ethiopia", "Zambia", "Botswana"].map((name) => ({ "@type": "Country", name })),
    offers: { "@type": "Offer", price: "0", priceCurrency: "NGN", description: "Free plan: 20 leads a month. Paid monthly plans in naira." },
    publisher: { "@type": "Organization", name: "Royalman Cloud", url: BASE } },
];

export default function Page() {
  return (
    <Info title="LeadFinder AI" badge="Nigeria & Africa" lead="Find clients for your web, app or digital business — in Nigeria and across Africa. We find businesses that need digital work, check them, and can email them for you, with follow-ups, until they reply.">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(LD).replace(/</g, "\\u003c") }} />
      <LeadPreview />
      <h2>How it works</h2>
      <ol>
        <li>We find businesses in Nigeria first, then Ghana, Kenya, South Africa, Rwanda, Uganda, Egypt and more: real estate, law, schools, clinics, restaurants, logistics, retail and others.</li>
        <li>We check each business&apos;s website: whether it works, speed, security (SSL), mobile view, Google visibility, broken pages, and whether it shows a way to contact them. Businesses with no website are leads too.</li>
        <li>Each lead gets a score from 0 to 100, with the reasons shown. New batches come every 3 days.</li>
        <li>Search in plain English — &ldquo;law firms in Lekki without SSL, with phone&rdquo; — and claim the leads you want.</li>
        <li><b>Autopilot</b> (optional): tell us who to go after. We claim matching leads, write a personal email for each, send it with your name, and follow up — until they reply, click &ldquo;I&apos;m interested&rdquo; or book a call with you. Replies come straight to your own email.</li>
        <li>Prefer WhatsApp? Every lead with a phone number gets a ready WhatsApp message, one tap to send.</li>
        <li>Track every lead — contacted, replied, proposal, won — and see your cost per lead and per reply. Connect HubSpot if you use it.</li>
      </ol>
      <h2>Price — in naira, from your Royalman wallet</h2>
      <p>Start free. Pay with card, bank transfer or USSD by topping up your wallet. No dollar card needed. Change or cancel any time.</p>
      <Plans />
      <h2>What we promise, and what we don&apos;t</h2>
      <ul>
        <li>Every problem we list was found by our check. Services we suggest are marked as suggestions.</li>
        <li>We only use what a business publishes on its own website. We never buy or scrape personal data.</li>
        <li>Every email has a one-click opt-out. Once a business opts out, nobody on LeadFinder can email it again.</li>
        <li>Your plan has a fixed monthly price. We never take more from your wallet than the plan or lead price you chose.</li>
        <li>We can&apos;t promise any lead becomes a paying client — but we show our real results, live: <Link href="/leadfinder/results">see the numbers</Link>.</li>
      </ul>
      <h2>Questions people ask</h2>
      {FAQ.map(([q, a]) => <div key={q}><h3>{q}</h3><p>{a}</p></div>)}
      <h2>Who can join</h2>
      <p>Web developers, programmers, app developers, SEO specialists and digital agencies in Africa. We review every application.</p>
      <p><Link className="btn primary" href="/register?next=%2Faccount%2Fleadfinder">Start free</Link> <Link className="btn" href="/leadfinder/results">Live results</Link></p>
    </Info>
  );
}
