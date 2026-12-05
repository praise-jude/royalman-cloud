import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Domain prices: .ng, .com.ng, .com, .net, .org",
  description: "Register, renew and transfer prices in naira for .com, .com.ng, .ng, .net and .org domain names.",
  alternates: { canonical: "/domains/pricing" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
