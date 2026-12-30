import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Digital Support Centre: we find it and fix it",
  description: "Free checks for your business email, website security, speed and API, plus an SEO scan. A score out of 100, every problem found, and our team fixes it.",
  alternates: { canonical: "/support-centre" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
