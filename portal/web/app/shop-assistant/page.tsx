import Link from "next/link";
import { Info } from "@/components/info";

export const metadata = {
  title: "AI chatbot for your website and WhatsApp: Shop assistant",
  description: "An AI chatbot for your website and WhatsApp: answers from your FAQs and documents, takes enquiries and orders, and collects payment. Read every chat. No programmer needed.",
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
      <h2>Teach it your business</h2>
      <ul>
        <li><b>Questions and answers:</b> add the questions people always ask and your answers; the chatbot gives your answer.</li>
        <li><b>Documents:</b> upload or paste your price guide, delivery policy, menu or service details.</li>
        <li>It only answers from what you give it, never invents a price, and sends anything else to your WhatsApp.</li>
      </ul>
      <h2>Enquiries, conversations and results</h2>
      <ul>
        <li><b>Enquiries:</b> when a visitor wants a quote or a call back, the chatbot takes their name and phone or email, and we email it to you straight away.</li>
        <li><b>Conversations:</b> read every chat in your account (kept for 180 days).</li>
        <li><b>Last 30 days:</b> conversations, replies, enquiries, paid orders and sales the chatbot brought in.</li>
      </ul>
      <h2>A chatbot on your own website</h2>
      <p>No programmer needed: copy one line from your account and paste it into your website (WordPress, Wix or any other). A chat bubble appears in the corner; visitors ask about your products, prices, delivery and opening hours, and can order and pay. Nothing on your website is changed.</p>
      <p>On WhatsApp it is a web page you link to, not a bot inside your WhatsApp number. What it cannot answer, it sends to your WhatsApp.</p>
      <p>Free to set up, with 300 website chat messages a month. <b>Chatbot Pro</b> (₦5,000 a month, or ₦50,000 a year) answers without a monthly limit, removes the &quot;Powered by Royalman Cloud&quot; line and lets you run up to 5 chatbots, for example one per branch or brand.</p>
      <p>Step by step: <Link href="/blog/how-to-add-an-ai-chatbot-to-your-website">how to add an AI chatbot to your website</Link>. Your Royalman shop page stays free. The payment link fee applies to money paid online.</p>
      <p><Link className="btn primary" href="/account/shop">Create my shop page</Link></p>
    </Info>
  );
}
