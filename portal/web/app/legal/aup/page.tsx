import Link from "next/link";
import { Info } from "@/components/info";
export const metadata = { title: "Acceptable use policy", description: "What you may and may not do with Royalman Cloud hosting, email and other services: spam, abuse, illegal content and how we handle reports." };
export default function Page() {
  return (
    <Info title="Acceptable use policy" draft>
      <p>You may not use Royalman Cloud services for:</p>
      <ul><li>Spam, phishing, malware or fraud</li><li>Content that infringes copyright, including pirated media</li><li>Content that is illegal under Nigerian law or the law where it's served</li><li>Attacks on other systems, crypto mining, or abuse of shared resources</li><li>Sending email through port 25 from VPSs unless we've enabled it for you</li></ul>
      <h2>What happens</h2><p>We investigate reports, may suspend the affected service to stop ongoing harm, and will contact you. Serious or repeated abuse can lead to termination without refund.</p>
      <p>Report abuse: <Link href="/contact?topic=abuse">abuse report form</Link>.</p>
    </Info>
  );
}
