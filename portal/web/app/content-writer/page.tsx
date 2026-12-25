import Link from "next/link";
import { Info } from "@/components/info";
import { WriterOpen } from "./open";

export const metadata = {
  title: "AI content writer for Nigerian businesses: blog posts, product descriptions, social posts",
  description: "Drafts of blog posts, product descriptions, social and WhatsApp posts, emails and website pages in your tone, in English, Pidgin, Yoruba, Hausa, Igbo or French. You approve and publish them yourself.",
};

export default function Page() {
  return (
    <Info title="AI content writer" badge="New" lead="Blog posts, product descriptions, social and WhatsApp posts, written for your business in your tone and language. You get a draft, you decide what goes out.">
      <WriterOpen />
      <h2>What it writes</h2>
      <ul>
        <li>Blog posts and website pages</li>
        <li>Product and service descriptions</li>
        <li>Social media posts and WhatsApp broadcast messages</li>
        <li>About us pages, emails and newsletters</li>
      </ul>
      <p>In English, Nigerian Pidgin, Yoruba, Hausa, Igbo or French; friendly, professional, persuasive, simple, fun or formal; short, medium or long.</p>
      <h2>Honest by design</h2>
      <ul>
        <li>It uses only the facts you give it. Prices, numbers, names and reviews it doesn&apos;t have are left in [brackets] for you to fill in, so nothing false goes out under your name.</li>
        <li>It only writes drafts. Nothing is ever posted, published or sent for you: you check it, approve it and copy it yourself.</li>
      </ul>
      <h2>How it works</h2>
      <ul>
        <li>Choose what to write, the language, tone and length.</li>
        <li>Say what it is about, who it is for, and the keywords people search for.</li>
        <li>Get a draft in under a minute, edit it, approve it and copy it.</li>
      </ul>
      <p>Free drafts every month with your Royalman Cloud account. Step by step: <Link href="/blog">see the tutorials</Link>.</p>
    </Info>
  );
}
