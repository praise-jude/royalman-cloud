import type { Metadata } from "next";

export const metadata: Metadata = {
  title: { absolute: "Free website report: SEO, security & speed check · Royalman" },
  description: "One free check of your whole website: SEO, AI answers, security, speed, NDPA and accessibility. A score out of 100, what to fix first, and we can fix it for you.",
  alternates: { canonical: "/website-report" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
