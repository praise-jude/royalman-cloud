import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Your cart",
  description: "Your Royalman Cloud cart.",
  robots: { index: false },
};

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
