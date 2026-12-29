import Link from "next/link";
import { Info } from "@/components/info";
import { LeadPreview, Plans } from "./preview";

export const metadata = {
  title: "LeadFinder AI: find clients in Nigeria and across Africa",
  description: "Businesses in Nigeria, Ghana, Kenya, South Africa and more that need a website, SEO, an app or a fix — found, checked and emailed for you. 20 free leads a month, plans in naira.",
};

export default function Page() {
  return (
    <Info title="LeadFinder AI" badge="Nigeria & Africa" lead="Find clients for your web, app or digital business — in Nigeria and across Africa. We find businesses that need digital work, check them, and can email them for you, with follow-ups, until they reply.">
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
      <h2>Who can join</h2>
      <p>Web developers, programmers, app developers, SEO specialists and digital agencies in Africa. We review every application.</p>
      <p><Link className="btn primary" href="/register?next=%2Faccount%2Fleadfinder">Start free</Link> <Link className="btn" href="/leadfinder/results">Live results</Link></p>
    </Info>
  );
}
