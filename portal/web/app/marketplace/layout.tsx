import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Buy & sell websites safely",
  description: "Buy and sell websites in Nigeria safely: the buyer's money is held until they confirm they have the website.",
  alternates: { canonical: "/marketplace" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
