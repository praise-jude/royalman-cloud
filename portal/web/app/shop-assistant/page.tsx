import Link from "next/link";
import { Info } from "@/components/info";

export const metadata = {
  title: "Shop assistant: a chat page that sells for you",
  description: "Share one link on WhatsApp. An AI assistant answers your buyers from your price list, takes the order and collects payment.",
};

export default function Page() {
  return (
    <Info title="Shop assistant" badge="Coming soon" lead="Buyers ask the same questions all day. Let your own chat page answer them and take the order.">
      <h2>How it works</h2>
      <ul>
        <li>Write your products, prices, delivery and opening hours.</li>
        <li>Share your page link on WhatsApp, your status or social media.</li>
        <li>The assistant answers from what you wrote and works out the total from your prices.</li>
        <li>The buyer pays online and the order shows in your account.</li>
      </ul>
      <p>It is a web page you link to, not a bot inside your WhatsApp number. What it cannot answer, it sends to your WhatsApp.</p>
      <p>Free to set up. The payment link fee applies to money paid online.</p>
      <p><Link className="btn primary" href="/account/shop">Create my shop page</Link></p>
    </Info>
  );
}
