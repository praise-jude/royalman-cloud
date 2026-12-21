import Link from "next/link";
import type { Metadata } from "next";
import { Info } from "@/components/info";
import NumberOrder from "@/components/number-order";
import { serverGet } from "@/lib/server-api";

// The UK number's own page, written for people searching "UK phone number from Nigeria" and similar. The price
// comes from the live product, so the page never states a price that isn't on sale.
export const revalidate = 600;
const BASE = "https://royalmancloud.com";
export const metadata: Metadata = {
  title: "UK phone number (+44) from Nigeria, paid in naira",
  description: "Get a real +44 UK mobile number in your own name from Nigeria. Receive texts in your account and by email, voicemail and calls forwarded to your Nigerian phone. Pay monthly in naira.",
  alternates: { canonical: "/uk-number" },
  openGraph: { title: "UK phone number (+44) from Nigeria", description: "A real +44 UK mobile number in your name. Texts, voicemail and call forwarding. Pay in naira.", url: `${BASE}/uk-number` },
};

type Products = { products: { id: string; price: number }[]; calls: { perMinute: number } | null };
const naira = (kobo: number) => "₦" + (kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 0 });

export default async function UkNumber() {
  const d = await serverGet<Products>("/api/numbers/products", 600);
  const uk = d?.products.find((p) => p.id === "gb-mobile");
  const faq: [string, string][] = [
    ["Can I get a UK phone number while living in Nigeria?", "Yes. You don't need to live in the UK. You pay in naira, send your ID and a proof of address from your account, and the number is given to you once the UK carrier approves them."],
    ["How much is a UK number?", uk ? `${naira(uk.price)} a month, paid in naira by card or bank transfer. Pay for 1, 3, 6 or 12 months at a time.` : "UK numbers are opening soon. US and Canada numbers are available now at royalmancloud.com/numbers."],
    ["What papers do I need?", "An ID (international passport, national ID or NIN slip, driver's licence or voter's card) and a proof of address from the last 3 months, such as an electricity bill, bank statement or phone bill. A business uses its CAC certificate and its website. UK rules require this for every number."],
    ["How long does it take?", "The UK carrier checks your papers, which can take a few working days. Your paid month starts on the day the number is ready, not the day you pay."],
    ["Can I receive texts and calls on it?", `Yes. Texts (SMS) show in your account and are emailed to you. Callers can leave a voicemail, and calls can ring your Nigerian phone with call forwarding${d?.calls ? `, ${naira(d.calls.perMinute)} a minute from your wallet` : ", paid per minute from your wallet"}. Sending texts is not included.`],
    ["Will it work for WhatsApp, banks or other apps?", "You can receive sign-up codes from many services, but some apps and banks don't accept virtual numbers. We can't promise any particular app will send to it."],
    ["What if my papers are declined or I change my mind?", "You'll see the reason in your account and can send them again. Until the number is ready you can cancel, and the money goes back to your Royalman wallet."],
  ];
  const ld = [
    { "@context": "https://schema.org", "@type": "Service", name: "UK phone number (+44)", serviceType: "Virtual phone number", url: `${BASE}/uk-number`,
      provider: { "@type": "Organization", name: "Royalman Cloud", url: BASE }, areaServed: { "@type": "Country", name: "Nigeria" },
      description: "A real +44 United Kingdom mobile number in the customer's name, with texts in the account and by email, voicemail and call forwarding to a Nigerian phone.",
      ...(uk ? { offers: { "@type": "Offer", price: String(uk.price / 100), priceCurrency: "NGN", availability: "https://schema.org/InStock", url: `${BASE}/uk-number` } } : {}) },
    { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: BASE }, { "@type": "ListItem", position: 2, name: "Phone numbers", item: `${BASE}/numbers` }, { "@type": "ListItem", position: 3, name: "UK phone number", item: `${BASE}/uk-number` }] },
  ];
  return (
    <Info title="UK phone number (+44) from Nigeria" badge="🇬🇧 +44" lead="A real UK mobile number in your own name, for your business or your family abroad. Texts arrive in your account and by email, callers can leave voicemail, and calls can ring your Nigerian phone. Pay monthly in naira.">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <NumberOrder only="gb-mobile" />
      <h2>What you get</h2>
      <ul>
        <li>Your own +44 UK mobile number, registered in your name or your business&apos;s name, kept for as long as you renew it.</li>
        <li>Every text sent to it shows in <b>My account → Phone numbers</b> and is emailed to you straight away.</li>
        <li><b>Voicemail</b> with your own greeting, an email alert for new messages, and caller blocking.</li>
        <li><b>Call forwarding</b> to your Nigerian phone, paid per minute from your wallet, switched on and off from your account.</li>
        <li>Renewal reminders by email, paid in naira by card or bank transfer.</li>
      </ul>
      <h2>How it works</h2>
      <ol>
        <li>Choose how many months and pay in naira.</li>
        <li>In your account, fill in a short form and upload your ID and a recent bill (a clear phone photo is fine).</li>
        <li>We send them to the UK carrier. Once they approve, your number is ready and we email it to you.</li>
      </ol>
      <h2>Questions people ask</h2>
      {faq.map(([q, a]) => <div key={q} style={{ marginBottom: 14 }}><h3 style={{ fontSize: 17, margin: "0 0 4px" }}>{q}</h3><p style={{ margin: 0 }}>{a}</p></div>)}
      <p className="small">Also available: <Link href="/numbers">US and Canada numbers</Link>, ready minutes after payment. Use must follow our <Link href="/legal/aup">acceptable use policy</Link>: no fraud, spam or pretending to be someone else.</p>
    </Info>
  );
}
