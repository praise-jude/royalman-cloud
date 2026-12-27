import type { Metadata } from "next";

// Usability test pages are private links: kept out of search engines.
export const metadata: Metadata = { title: "Help test a website · Royalman CodeFix", robots: { index: false, follow: false } };
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
