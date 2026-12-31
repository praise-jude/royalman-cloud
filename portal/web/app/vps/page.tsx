import Link from "next/link";
import { Info } from "@/components/info";
import VpsOrder from "@/components/vps-order";
import { serverGet } from "@/lib/server-api";

// VPS sales page. Prices come from /api/vps/plans (set in admin) and are rendered on the server, so search engines see them.
export const revalidate = 300;
const BASE = "https://royalmancloud.com";

export const metadata = {
  title: { absolute: "VPS in Nigeria: Lagos VPS hosting paid in naira · Royalman Cloud" },
  description: "Rent a Linux VPS in Lagos, Nigeria, with full root access, paid monthly in naira. No dollar card. Also servers in Germany and Finland, ready in 2 minutes.",
  keywords: ["VPS Nigeria", "Lagos VPS", "Nigeria VPS hosting", "VPS paid in naira", "cheap VPS Nigeria", "Linux server Nigeria", "cloud server Lagos", "VPS without dollar card", "Ubuntu VPS Nigeria"],
  alternates: { canonical: `${BASE}/vps` },
  openGraph: { title: "Your own server in Lagos, paid in naira", description: "Lagos VPS with full root access, billed monthly in naira from your wallet. No dollar card.", url: `${BASE}/vps`, type: "website", images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Royalman Cloud VPS" }] },
  twitter: { card: "summary_large_image", title: "Lagos VPS paid in naira", description: "Your own Linux server in Lagos, Nigeria. No dollar card.", images: ["/og-image.png"] },
};

type Plan = { id: string; name: string; vcpu: number; ramGb: number; diskGb: number; transferTb: number; price: number; location?: string | null; manual?: boolean };
const naira = (k: number) => `₦${(k / 100).toLocaleString("en-NG")}`;
const spec = (p: Plan) => `${p.vcpu} vCPU, ${p.ramGb} GB RAM, ${p.diskGb} GB SSD`;

const FAQ = (lagosFrom: string | null, euFrom: string | null): [string, string][] => [
  ["Can I get a VPS hosted in Nigeria?", `Yes. Our Lagos VPS plans run in a data centre in Lagos, Nigeria${lagosFrom ? `, from ${lagosFrom} a month` : ""}. They're the fastest choice when your visitors or users are in Nigeria.`],
  ["Can I pay for a VPS in naira, without a dollar card?", "Yes. Every plan is billed in naira from your Royalman Cloud wallet, which you top up by card, bank transfer or USSD. You can also switch on automatic renewal from your wallet."],
  ["How fast is a Lagos VPS set up?", "Our team sets it up by hand, usually within 24 hours on weekdays, or up to 48 hours at weekends and on public holidays. We email you as soon as it's ready, and the login details are in your account."],
  ["What do I get with the VPS?", "Full root access over SSH and a public IPv4 address. Choose Ubuntu, Debian or Rocky Linux when you order, then install any software you like."],
  ["Do you have servers outside Nigeria?", `Yes, in Germany and Finland${euFrom ? `, from ${euFrom} a month` : ""}. They're ready about 2 minutes after you pay and include 20 TB of traffic a month.`],
  ["Is it managed hosting?", "No, a VPS is unmanaged: you look after the software on it. For WordPress or a simple business website, our managed web hosting is easier."],
];

export default async function Page() {
  const data = await serverGet<{ plans: Plan[] }>("/api/vps/plans");
  const plans = data?.plans ?? [];
  const lagos = plans.filter((p) => p.location === "lagos");
  const eu = plans.filter((p) => !p.location);
  const lagosFrom = lagos.length ? naira(Math.min(...lagos.map((p) => p.price))) : null;
  const euFrom = eu.length ? naira(Math.min(...eu.map((p) => p.price))) : null;
  const faq = FAQ(lagosFrom, euFrom);
  const LD: object[] = [
    { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  ];
  if (lagos.length) LD.push({
    "@context": "https://schema.org", "@type": "Product", name: "Lagos VPS", description: "Linux virtual private server in Lagos, Nigeria, with full root access, billed monthly in naira.",
    brand: { "@type": "Brand", name: "Royalman Cloud" }, url: `${BASE}/vps`,
    offers: { "@type": "AggregateOffer", priceCurrency: "NGN", lowPrice: String(Math.min(...lagos.map((p) => p.price)) / 100), highPrice: String(Math.max(...lagos.map((p) => p.price)) / 100), offerCount: lagos.length, availability: "https://schema.org/InStock" },
  });

  return (
    <Info title="VPS in Nigeria and Europe" badge="New" lead="Your own Linux server with full root access, in Lagos, Nigeria or in Europe. Billed monthly in naira, no dollar card.">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(LD).replace(/</g, "\\u003c") }} />
      <VpsOrder />
      {lagos.length > 0 && (<>
        <h2>Lagos VPS prices</h2>
        <ul>{lagos.map((p) => <li key={p.id}>{spec(p)}: <b>{naira(p.price)}</b> a month</li>)}</ul>
      </>)}
      <h2>What you get</h2>
      <ul>
        <li>Root access over SSH with Ubuntu, Debian or Rocky Linux — install anything.</li>
        <li>Fast SSD storage and a public IPv4 address (European servers include 20 TB of traffic a month).</li>
        <li>Lagos, Nigeria for the fastest speed in Nigeria (set up by our team within 24 hours on weekdays, up to 48 at weekends and holidays), or Germany and Finland (ready in about 2 minutes).</li>
        <li>Your login details are kept safe in your account; European servers also have reboot and power buttons there.</li>
        <li>We email you before each renewal, or renew automatically from your wallet. If a payment is missed, the server is switched off after 3 days (your files stay) and deleted after 14 more.</li>
      </ul>
      <h2>Good for</h2>
      <p>Websites and apps, bots, APIs, game servers, VPNs, databases, and learning Linux. Fully managed hosting is easier for WordPress — see <Link href="/hosting">web hosting</Link>.</p>
      <h2>Questions people ask</h2>
      {faq.map(([q, a]) => (<div key={q}><h3 style={{ fontSize: 17, marginBottom: 4 }}>{q}</h3><p style={{ marginTop: 0 }}>{a}</p></div>))}
      <p className="small muted">Unmanaged: you look after the software on your server. Use must follow our <Link href="/legal/aup">acceptable use policy</Link> — no spam, attacks or crypto-mining.</p>
    </Info>
  );
}
