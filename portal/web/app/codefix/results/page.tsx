import Link from "next/link";
import { Info } from "@/components/info";
import { LiveResults } from "./live";

const URL = "https://royalmancloud.com/codefix/results";

export const metadata = {
  title: "CodeFix results, live: code errors fixed, apps built and how often it worked",
  description: "Live CodeFix numbers across everyone: repairs and builds, people helped, files written, languages, and how many answers people marked “It worked”. Real counts, no made-up figures.",
  alternates: { canonical: URL },
  // Kept out of Google until there are enough real users for the numbers to mean something (owner, 29 Dec 2026).
  robots: { index: false, follow: true },
  openGraph: { title: "CodeFix results, live", description: "Real numbers from Royalman CodeFix, the AI coding assistant: code fixed, apps built, languages and answers that worked.", url: URL, type: "website", images: [{ url: "/og-image.png", width: 1200, height: 630 }] },
};

export default function Page() {
  return (
    <Info title="CodeFix results, live" lead="The real numbers across everyone using CodeFix on the website, in VS Code, in Chrome and on GitHub, updated as they happen. We only count; we never show anyone's code, files or name.">
      <LiveResults />
      <p className="small muted">A repair or build is one request CodeFix answered. &ldquo;It worked&rdquo; is counted only when the person pressed It worked on the answer, so the real number is higher: many people don&apos;t press it.</p>
      <p><Link className="btn primary" href="/account/codefix">Fix my code free</Link> <Link className="btn" href="/codefix">See what CodeFix does</Link></p>
    </Info>
  );
}
