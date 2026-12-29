import Link from "next/link";
import { Info } from "@/components/info";
import { LiveResults } from "./live";

export const metadata = {
  title: "LeadFinder AI results: real replies and cost per lead",
  description: "Live LeadFinder numbers across all developers: leads checked, emails sent, replies, jobs won and the real cost per lead and per reply. No made-up figures.",
  alternates: { canonical: "https://royalmancloud.com/leadfinder/results" },
  openGraph: { title: "LeadFinder AI results, live", description: "Real replies, jobs won and cost per lead for developers finding clients in Nigeria and Africa.", url: "https://royalmancloud.com/leadfinder/results", type: "website", images: [{ url: "/og-image.png", width: 1200, height: 630 }] },
};

export default function Page() {
  return (
    <Info title="LeadFinder results, live" lead="The real numbers across every developer on LeadFinder, updated as they happen. We show a rate only once there are enough tries for it to mean something.">
      <LiveResults />
      <p className="small muted">A &ldquo;reply&rdquo; is a business that answered, said it&apos;s interested or asked for a proposal. Revenue is what developers report for jobs won. Opt-outs count as lost.</p>
      <p><Link className="btn primary" href="/leadfinder">See your leads</Link></p>
    </Info>
  );
}
