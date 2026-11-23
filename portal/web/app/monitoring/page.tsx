import Link from "next/link";
import { Info } from "@/components/info";
import { DevPrice } from "@/components/dev-products";

export const metadata = { title: "Website monitoring", description: "Free: we check your website every 5 minutes and email you when it goes down. Monitoring Pro: 1-minute checks, keyword checks, Slack/Discord/webhook alerts and public status pages, paid in naira." };

export default function Page() {
  return (
    <Info badge="Free · Pro" title="Website monitoring" lead="Know your website is down before your customers tell you. We check it around the clock and alert you the moment it stops answering.">
      <p><Link href="/register?next=/account/monitoring" className="btn primary">Start monitoring, free</Link> <Link href="/account/monitoring" className="btn">I have an account</Link></p>
      <h2>How it works</h2>
      <ol>
        <li><b>Add your website</b> in your account: just type its address, e.g. <i>mybusiness.com.ng</i>.</li>
        <li><b>We check it</b> every 5 minutes (every minute on Pro), day and night, from our servers.</li>
        <li><b>If it stops answering twice in a row</b>, you get an alert straight away, with the reason (no answer, an error page, the name no longer exists).</li>
        <li><b>When it's back</b>, you get another alert telling you how long it was down.</li>
      </ol>
      <h2>Free</h2>
      <ul>
        <li>Up to 5 websites per account, checked every 5 minutes</li>
        <li>Email alerts, uptime percentage, response time and 7 days of history</li>
        <li>Works for any website, hosted with us or anywhere else</li>
        <li>No false alarms from one slow moment: we only alert after two failed checks</li>
      </ul>
      <h2>Monitoring Pro — for developers and businesses</h2>
      <ul>
        <li><b>Up to 50 websites</b>, APIs or apps, checked <b>every minute</b></li>
        <li><b>Keyword checks</b>: alert if a word is missing from the page (catches error pages that still load)</li>
        <li><b>Webhook alerts</b> to Slack, Discord or your own app, besides email</li>
        <li><b>Public status pages</b> at royalmancloud.com/status/your-name for your customers</li>
        <li><b>90 days</b> of response times, daily uptime and incident history</li>
        <li>Paid in naira, monthly or yearly — no dollar card needed</li>
      </ul>
      <p><DevPrice id="monitoring_pro" account="/account/monitoring" /></p>
      <p className="muted small">More developer tools: <Link href="/developers">Developers</Link>. Want us to fix your site when it goes down? Our <Link href="/services">yearly care plan</Link> covers that.</p>
    </Info>
  );
}
