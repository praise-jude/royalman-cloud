import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Free website report: SEO, AI answers, security, speed and data protection",
  description: "One free check of your whole website: Google (SEO), AI answers (GEO & AEO), security, speed and NDPA data protection, with one score out of 100 and what to fix first. We fix it for you.",
  alternates: { canonical: "/website-report" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
