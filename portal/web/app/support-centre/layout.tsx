import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Digital Support Centre: we find it, we fix it, we keep it running",
  description: "Free checks for your business email and your API, plus website SEO, speed and security scans. A score out of 100, every problem found, and our team fixes it for you.",
  alternates: { canonical: "/support-centre" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
