import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Website cost calculator",
  description: "Estimate what your website will cost in naira: domain, hosting, design and email.",
  alternates: { canonical: "/price-calculator" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
