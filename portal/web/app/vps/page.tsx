import Link from "next/link";
import { Info } from "@/components/info";
import VpsOrder from "@/components/vps-order";

export const metadata = {
  title: "Cloud VPS in Lagos, Nigeria and Europe — pay in naira",
  description: "Your own Linux server with full root access, hosted in Lagos, Nigeria (fastest for Nigerian visitors) or in Germany and Finland. Pay monthly in naira from your wallet, by card or bank transfer.",
};

export default function Page() {
  return (
    <Info title="Cloud VPS" badge="New" lead="Your own Linux server with full root access, in Lagos or Europe — billed monthly in naira.">
      <VpsOrder />
      <h2>What you get</h2>
      <ul>
        <li>Root access over SSH with Ubuntu, Debian or Rocky Linux — install anything.</li>
        <li>Fast SSD storage and a public IPv4 address (European servers include 20 TB of traffic a month).</li>
        <li>Lagos, Nigeria for the fastest speed in Nigeria (set up by our team within 24 hours on weekdays, up to 48 at weekends and holidays), or Germany and Finland (ready in about 2 minutes).</li>
        <li>Your login details are kept safe in your account; European servers also have reboot and power buttons there.</li>
        <li>We email you before each renewal. If a payment is missed, the server is switched off after 3 days (your files stay) and deleted after 14 more.</li>
      </ul>
      <h2>Good for</h2>
      <p>Websites and apps, bots, APIs, game servers, VPNs, databases, and learning Linux. Fully managed hosting is easier for WordPress — see <Link href="/hosting">web hosting</Link>.</p>
      <p className="small muted">Unmanaged: you look after the software on your server. Use must follow our <Link href="/legal/aup">acceptable use policy</Link> — no spam, attacks or crypto-mining.</p>
    </Info>
  );
}
