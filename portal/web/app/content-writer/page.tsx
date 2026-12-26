import Link from "next/link";
import { Info } from "@/components/info";
import { WriterOpen } from "./open";

export const metadata = {
  title: "AI content writer for Nigerian businesses: blogs, ads, social posts",
  description: "Drafts of blog posts, product listings, social posts, ads, WhatsApp and SMS messages in your voice, in English, Pidgin, Yoruba, Hausa, Igbo or French. 3 versions, rewrites, SEO pack and a month plan.",
};

export default function Page() {
  return (
    <Info title="AI content writer" badge="New" lead="Blog posts, product listings, social posts, ads, WhatsApp and SMS messages, written for your business in your voice and language. You get a draft, you decide what goes out.">
      <WriterOpen />
      <h2>What it writes</h2>
      <ul>
        <li>Blog posts, website pages, About us pages and FAQ sections</li>
        <li>Product and service descriptions, and listings for Jumia, Jiji or Konga</li>
        <li>Social posts, Instagram and Facebook captions with hashtags</li>
        <li>Facebook, Instagram and Google ads, and Google Business Profile posts</li>
        <li>WhatsApp broadcasts, SMS messages, emails and newsletters</li>
        <li>Job adverts, press releases, and TikTok, Reels or YouTube scripts</li>
      </ul>
      <p>In English, Nigerian Pidgin, Yoruba, Hausa, Igbo or French, in the tone you choose.</p>
      <h2>More than a first draft</h2>
      <ul>
        <li><b>Your business profile</b>: save your name, facts, customers and voice once; every draft uses them.</li>
        <li><b>3 versions</b> of short posts and ads to choose from.</li>
        <li><b>Rewrite buttons</b>: improve, shorter, longer, change the tone, translate, or say how to change it, with undo.</li>
        <li><b>SEO pack</b> for blog posts and pages: Google title, description, web address, FAQs and a quick check.</li>
        <li><b>Picture idea</b> and alt text with every draft.</li>
        <li><b>Month plan</b>: one goal becomes a calendar of post ideas that fit Nigerian dates; each idea becomes a draft in one click.</li>
        <li><b>Download</b> as Word or PDF, or copy.</li>
      </ul>
      <h2>Honest by design</h2>
      <ul>
        <li>It uses only the facts you give it. Prices, numbers, names and reviews it doesn&apos;t have are left in [brackets] for you to fill in, so nothing false goes out under your name.</li>
        <li>It only writes drafts. Nothing is ever posted, published or sent for you: you check it, approve it and publish it yourself.</li>
      </ul>
      <p>Free drafts and rewrites every month with your Royalman Cloud account. Step by step: <Link href="/blog/how-to-write-blog-posts-and-product-descriptions-with-ai">how to use the AI content writer</Link>.</p>
    </Info>
  );
}
