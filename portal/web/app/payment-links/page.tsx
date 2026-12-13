import Link from "next/link";
import { Info } from "@/components/info";

export const metadata = {
  title: "Payment links: get paid without a website",
  description: "Sell with a link. Share it on WhatsApp, buyers pay through Korapay and the money lands in your wallet, ready to withdraw to your Nigerian bank. 3% per payment, minimum ₦50.",
};

export default function Page() {
  return (
    <Info title="Payment links" badge="New" lead="Sell with a link. No website needed: share it, your buyer pays, and the money lands in your wallet.">
      <h2>How it works</h2>
      <ul>
        <li>Make a link with a name and a price.</li>
        <li>Share it on WhatsApp, social media, SMS or email.</li>
        <li>Your buyer pays through Korapay.</li>
        <li>The money is added to your wallet, less the fee.</li>
        <li>Withdraw to your own bank account. Our team checks each withdrawal first.</li>
      </ul>
      <h2>What it costs</h2>
      <p>3% of each payment, with a minimum of ₦50. No monthly fee.</p>
      <p><Link className="btn primary" href="/account/payment-links">Make your first link</Link></p>
    </Info>
  );
}
