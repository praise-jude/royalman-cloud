import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Free website SEO scan: is your website showing up on Google?",
  description: "Scan your website free in about a minute: a score out of 100 and every problem holding you back on Google, sorted by how serious it is, with how to fix it.",
  alternates: { canonical: "/seo-scan" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
