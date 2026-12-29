import type { Metadata } from "next";

// Guest pass links are private: kept out of search engines.
export const metadata: Metadata = { title: "A CodeFix Pro guest pass · Royalman CodeFix", robots: { index: false, follow: false } };
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
