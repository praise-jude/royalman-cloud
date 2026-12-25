import Link from "next/link";
import { Info } from "@/components/info";

export const metadata = {
  title: "AI chatbot for your website and WhatsApp: Shop assistant",
  description: "An AI assistant that answers your customers from what you write, takes orders and collects payment: a chat bubble on your own website and a chat link for WhatsApp. No programmer needed.",
};

export default function Page() {
  return (
    <Info title="Shop assistant: your AI chatbot" badge="New" lead="Customers ask the same questions all day. Let your own AI assistant answer them on your website and on WhatsApp, and take the order.">
      <h2>How it works</h2>
      <ul>
        <li>Write your products, prices, delivery and opening hours.</li>
        <li>Share your page link on WhatsApp, your status or social media, and paste one line on your website to add a chat bubble.</li>
        <li>The assistant answers from what you wrote and works out the total from your prices.</li>
        <li>The buyer pays online and the order shows in your account.</li>
      </ul>
      <h2>A chatbot on your own website</h2>
      <p>No programmer needed: copy one line from your account and paste it into your website (WordPress, Wix or any other). A chat bubble appears in the corner; visitors ask about your products, prices, delivery and opening hours, and can order and pay. Nothing on your website is changed.</p>
      <p>On WhatsApp it is a web page you link to, not a bot inside your WhatsApp number. What it cannot answer, it sends to your WhatsApp.</p>
      <p>Free to set up, with 300 website chat messages a month. <b>Chatbot Pro</b> (₦5,000 a month, or ₦50,000 a year) answers without a monthly limit and removes the &quot;Powered by Royalman Cloud&quot; line. Your Royalman shop page stays free. The payment link fee applies to money paid online.</p>
      <p><Link className="btn primary" href="/account/shop">Create my shop page</Link></p>
    </Info>
  );
}
