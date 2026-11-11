import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Web hosting",
  description: "Isolated hosting for websites and apps with free SSL and backups. Clear limits, prices in naira.",
};

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
