import Link from "next/link";
import { Info } from "@/components/info";
import VpsOrder from "@/components/vps-order";

export const metadata = {
  title: "Cloud VPS in naira",
  description: "Your own Linux cloud server with full root access: 2 vCPU, 4 GB RAM, 40 GB SSD, ready in minutes. Pay monthly in naira by card or bank transfer.",
};

export default function Page() {
  return (
    <Info title="Cloud VPS" badge="New" lead="Your own Linux server with full root access — ready about 2 minutes after you pay, billed monthly in naira.">
      <VpsOrder />
      <h2>What you get</h2>
      <ul>
        <li>Root access over SSH with Ubuntu, Debian or Rocky Linux — install anything.</li>
        <li>Fast SSD storage, a public IPv4 address and 20 TB of traffic a month.</li>
        <li>Data centres in Germany and Finland on enterprise hardware.</li>
        <li>Reboot and power buttons in your account; the root password is kept safe there for you.</li>
        <li>We email you before each renewal. If a payment is missed, the server is switched off after 3 days (your files stay) and deleted after 14 more.</li>
      </ul>
      <h2>Good for</h2>
      <p>Websites and apps, bots, APIs, game servers, VPNs, databases, and learning Linux. Fully managed hosting is easier for WordPress — see <Link href="/hosting">web hosting</Link>.</p>
      <p className="small muted">Unmanaged: you look after the software on your server. Use must follow our <Link href="/legal/aup">acceptable use policy</Link> — no spam, attacks or crypto-mining.</p>
    </Info>
  );
}
