import Link from "next/link";
import { Info } from "@/components/info";
export const metadata = { title: "Website migration", description: "Move your website to Royalman Cloud without downtime: we copy it, you check it, then we switch your domain." };
export default function Page() {
  return (
    <Info title="Website migration" lead="Moving an existing website to Royalman Cloud without downtime.">
      <h2>How it works</h2>
      <ol>
        <li>Tell us where your site is hosted now and what it's built with.</li>
        <li>We copy your files and database to a staging address and you check everything works.</li>
        <li>Only when you approve do we switch your domain's DNS. Your old hosting stays live until the switch is confirmed.</li>
      </ol>
      <p>We never change your DNS or close your old account without your go-ahead.</p>
      <p><Link href="/contact?topic=sales" className="btn primary">Request a migration</Link></p>
    </Info>
  );
}
