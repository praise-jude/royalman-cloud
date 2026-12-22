import Link from "next/link";
import { Info } from "@/components/info";
import { TierCalculator } from "./calculator";

export const metadata = {
  title: "NDPA kit: privacy policy, cookie banner and NDPC registration check for Nigerian businesses",
  description: "Do you need to register with the NDPC? Free calculator from the GAID 2025 tiers (UHL, EHL, OHL) and fees, plus an NDPA 2023 kit: privacy policy, cookie banner with Accept and Reject, breach plan and deadline reminders.",
};

const BASE = "https://royalmancloud.com";
const FAQ: [string, string][] = [
  ["Does the Nigeria Data Protection Act apply to my small business?", "Yes, if you keep personal data such as customers' names, phone numbers or emails. Every business must have a privacy policy, ask before using non-essential cookies, keep data safe and report serious breaches to the NDPC within 72 hours. Registering with the NDPC is only for organisations of major importance."],
  ["Who must register with the NDPC?", "Under the GAID 2025, organisations that handle the personal data of over 200 people in 6 months, and some sectors whatever their size (for example banks, fintechs, telecoms, schools, hospitals, hotels with under 50 rooms), are of major importance and must register. Traders with fewer than 15 staff who keep only routine contacts and receipts don't."],
  ["How much is NDPC registration?", "₦10,000 a year for the Ordinary-High Level (OHL), ₦100,000 for the Extra-High Level (EHL) and ₦250,000 for the Ultra-High Level (UHL), according to Schedule 7 of the GAID 2025."],
  ["When is the NDPA compliance audit return due?", "Ultra-High and Extra-High Level organisations file a Compliance Audit Return (CAR) every year by 31 March (or 15 months after starting, for those founded after 12 June 2023), through a licensed DPCO. Filing fees run from ₦100,000 to ₦1,000,000, plus 50% if late. Ordinary-High Level organisations renew their registration yearly instead."],
  ["What must a cookie banner do under the NDPA?", "Ask before any cookie that isn't strictly needed, with clear Accept and Reject choices, shown where visitors see it without scrolling (not hidden at the bottom), saying who uses the cookies and how to change the choice later (GAID Articles 7 and 19)."],
];
const LD = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };

export default function Page() {
  return (
    <Info title="NDPA kit: data protection made simple" badge="New" lead="The Nigeria Data Protection Act 2023 applies to every business that keeps customers' details. Find out what you must do, and get it done in an afternoon.">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(LD).replace(/</g, "\\u003c") }} />
      <h2>Do I need to register with the NDPC? Free check</h2>
      <TierCalculator />
      <h2>What the NDPA kit gives you</h2>
      <ul>
        <li><b>Your privacy policy</b>, written for the NDPA from your answers: what you collect, why, who you share it with, how long you keep it and people&apos;s rights. We host it and keep it up to date.</li>
        <li><b>A cookie banner</b> with Accept and Reject in the middle of the screen, as the NDPC asks, added to any website with one line. Google Analytics, Meta Pixel and other trackers wait until the visitor accepts.</li>
        <li><b>Your NDPC tier</b>, registration and audit-return fees, and every deadline added to your <Link href="/business-reminders">business reminders</Link>.</li>
        <li><b>Staff documents:</b> steps for data requests, a breach plan (72 hours to report), your record of processing activities and a staff privacy checklist.</li>
      </ul>
      <h2>Check your website free</h2>
      <p>Our <Link href="/seo-scan">free website scan</Link> now gives a <b>data protection score</b>: is there a privacy policy, do trackers start before the visitor agrees, does the cookie notice have a Reject button.</p>
      <h2>Price</h2>
      <p><b>₦25,000, once.</b> Change your answers any time and the documents update.</p>
      <p className="small">A starter kit, not legal advice. Royalman Cloud is not a licensed Data Protection Compliance Organisation (DPCO). If your tier must file an audit return, it is filed through a licensed DPCO; we&apos;ll point you to one.</p>
      <h2>Questions people ask</h2>
      {FAQ.map(([q, a]) => <details key={q}><summary><b>{q}</b></summary><p>{a}</p></details>)}
      <p className="small">Source: the NDPC&apos;s General Application and Implementation Directive (GAID) 2025. Check ndpc.gov.ng for the latest fees.</p>
      <p><Link className="btn primary" href="/account/ndpa">Get the NDPA kit</Link> <Link className="btn" href="/seo-scan">Free data protection score</Link></p>
    </Info>
  );
}
