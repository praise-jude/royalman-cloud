import Link from "next/link";
import { Info } from "@/components/info";

export const metadata = {
  title: "LeadFinder AI: find clients for your web and software business",
  description: "Nigerian businesses that need a website, SEO, an app or a fix, found and checked by Royalman Cloud and released to approved developers every 3 days. Your first lead is free.",
};

export default function Page() {
  return (
    <Info title="LeadFinder AI" badge="New" lead="Find clients. Discover jobs. Grow your business. We find businesses that need digital work, check them, and release them to approved developers every 3 days.">
      <h2>How it works</h2>
      <ol>
        <li>We look for businesses, starting in Nigeria: real estate, law, accounting, restaurants, logistics, retail and more.</li>
        <li>We check each business&apos;s website: whether it works, its speed, security (SSL), mobile view, Google visibility, broken pages, and whether it shows a way to contact them. Businesses with no website are leads too.</li>
        <li>Each lead gets a score from 0 to 100, with the reasons shown.</li>
        <li>Every 3 days a new batch is released and approved developers get an alert.</li>
        <li>You claim a lead. Most leads go to one developer only. You then see the business&apos;s name, website and the contact details it publishes.</li>
        <li>Our AI drafts a WhatsApp message, email or proposal from what we found. You edit it and send it yourself.</li>
        <li>You record each step (contacted, proposal, won) and get follow-up reminders.</li>
      </ol>
      <h2>What we promise, and what we don&apos;t</h2>
      <ul>
        <li>Every problem we list was found by our check. Services we suggest are clearly marked as suggestions.</li>
        <li>We only keep what a business publishes openly on its own website. We never collect private or personal data.</li>
        <li>We can&apos;t promise any lead becomes a paying client. That&apos;s up to your pitch.</li>
        <li>We never send messages to businesses for you, and never in bulk. If a business says no, stop.</li>
      </ul>
      <h2>Price</h2>
      <p>Your first lead is free. After that, each lead you claim is paid from your Royalman wallet; the price is shown before you claim. A lead you don&apos;t contact within the time shown goes back to other developers.</p>
      <h2>Who can join</h2>
      <p>Web developers, programmers, app developers, SEO specialists and digital agencies. We review every application.</p>
      <p><Link className="btn primary" href="/account/leadfinder">Apply as a developer</Link></p>
    </Info>
  );
}
