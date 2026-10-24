import Link from "next/link";
import { Info } from "@/components/info";
export const metadata = { title: "SSL certificates" };
export default function Page() {
  return (
    <Info title="SSL certificates" lead="The padlock in the browser. It encrypts traffic between your visitors and your site.">
      <h2>Included free with our hosting</h2>
      <p>Every site we host gets a Let's Encrypt certificate that is issued and renewed automatically. There's nothing to buy or install. Certificates renew about 30 days before they expire, and we monitor expiry for every domain.</p>
      <h2>Hosting elsewhere?</h2>
      <p>Most hosts now include free certificates too. Paid certificates (OV/EV) aren't sold here yet.</p>
      <p><Link href="/hosting">See hosting plans</Link></p>
    </Info>
  );
}
