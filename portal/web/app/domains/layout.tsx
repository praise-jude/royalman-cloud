import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Domain search & prices in naira",
  description: "Search .com, .com.ng, .ng, .net and .org domains and see the first-year and renewal price in naira before you buy.",
};

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
