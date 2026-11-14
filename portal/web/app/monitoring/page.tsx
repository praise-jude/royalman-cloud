import Link from "next/link";
import { Info } from "@/components/info";

export const metadata = { title: "Free website monitoring", description: "We check your website every 5 minutes and email you the moment it goes down. Free with a Royalman Cloud account." };

export default function Page() {
  return (
    <Info badge="Free" title="Website monitoring" lead="Know your website is down before your customers tell you. We check it every 5 minutes and email you the moment it stops answering.">
      <p><Link href="/register?next=/account/monitoring" className="btn primary">Start monitoring, free</Link> <Link href="/account/monitoring" className="btn">I have an account</Link></p>
      <h2>How it works</h2>
      <ol>
        <li><b>Add your website</b> in your account: just type its address, e.g. <i>mybusiness.com.ng</i>.</li>
        <li><b>We check it every 5 minutes</b>, day and night, from our servers.</li>
        <li><b>If it stops answering twice in a row</b>, you get an email straight away, with the reason (no answer, an error page, the name no longer exists).</li>
        <li><b>When it's back</b>, you get another email telling you how long it was down.</li>
      </ol>
      <h2>What you get</h2>
      <ul>
        <li>Up to 5 websites per account, free</li>
        <li>Works for any website, hosted with us or anywhere else</li>
        <li>Uptime percentage and response time for each site</li>
        <li>No false alarms from one slow moment: we only alert after two failed checks</li>
      </ul>
      <p className="muted small">Want us to fix it when it goes down? Our <Link href="/services">yearly care plan</Link> covers that.</p>
    </Info>
  );
}
