import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Confirm newsletter sign-up",
  description: "Confirm news and offers from Royalman Cloud.",
  robots: { index: false },
};

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
