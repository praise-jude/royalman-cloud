import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Free website SEO scan",
  description: "Scan your website free in about a minute: a score out of 100 and how many problems are holding you back on Google, from critical to minor. We fix them for you.",
  alternates: { canonical: "/seo-scan" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
