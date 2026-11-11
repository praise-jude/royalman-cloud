import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Unsubscribe",
  description: "Stop news and offers from Royalman Cloud.",
  robots: { index: false },
};

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
