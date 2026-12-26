import Link from "next/link";
import { Info } from "@/components/info";

export const metadata = {
  title: "AI Visibility (GEO & AEO): get recommended by ChatGPT, Gemini and Perplexity",
  description: "Generative Engine Optimization and Answer Engine Optimization for Nigerian businesses: we check every week whether AI assistants recommend you, and fix what stops them. From ₦10,000 a month.",
};

export default function Page() {
  return (
    <Info title="AI Visibility: GEO & AEO" badge="New" lead="People now ask ChatGPT, Gemini and Perplexity “where can I…” instead of searching Google. We make sure the answer includes your business.">
      <h2>What GEO and AEO mean</h2>
      <p><b>GEO (Generative Engine Optimization)</b> helps AI assistants like ChatGPT, Gemini and Perplexity find, trust and recommend your business when they write an answer. <b>AEO (Answer Engine Optimization)</b> shapes your website so its answers are the ones quoted, in AI answers and in Google&apos;s answer boxes. Both work together with SEO.</p>
      <h2>Find the problem: free</h2>
      <p>Our <Link href="/seo-scan">free website scan</Link> now gives an <b>AI answers score</b>: whether AI tools are allowed to read your website, whether they can understand your business details, and whether your pages answer the questions customers ask.</p>
      <h2>We fix it for you</h2>
      <ul>
        <li><b>Every week</b> we ask AI assistants the questions your customers ask (“best braids salon in Ikeja?”) and show whether they named you, quoted your website, who they recommended instead, and your share of voice.</li>
        <li><b>Google rankings:</b> where your website appears in Google Nigeria for the searches you choose, week by week, and who is above you.</li>
        <li><b>AI robots let in:</b> we visit your website as ChatGPT&apos;s, Claude&apos;s and Perplexity&apos;s robots do. If a firewall turns them away, you get the exact steps to let them in.</li>
        <li><b>Automatic fixes:</b> an llms.txt summary for AI, your business details in the format AI reads (schema), and letting AI search tools read your website. Done by itself on Royalman websites and hosting and on WordPress with our plugin; anywhere else you get the code ready to paste, or we do it.</li>
        <li><b>Questions and answers</b> written for your website, added only after you check them.</li>
        <li>We never make up facts about your business: everything comes from your website and what you tell us.</li>
      </ul>
      <h2>Prices</h2>
      <ul>
        <li><b>Starter: ₦10,000 a month.</b> 1 website, 10 customer questions and 5 Google searches checked weekly, AI answers score, automatic fixes.</li>
        <li><b>Business: ₦25,000 a month.</b> 30 questions, 30 Google searches tracked, monthly report by email.</li>
        <li>Starter is included free with <Link href="/services">Monthly SEO</Link>.</li>
      </ul>
      <p className="small">AI answers change from day to day and differ a little between people, so we show what the AI companies&apos; official connections answer each week. Nobody can promise a place in AI answers; we make sure nothing on your website stands in the way.</p>
      <p><Link className="btn primary" href="/seo-scan">Get my free AI answers score</Link> <Link className="btn" href="/account/ai-visibility">See plans</Link></p>
    </Info>
  );
}
