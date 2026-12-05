import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "AI Website Doctor: monitor and fix websites",
  description: "The AI Website Doctor checks your website around the clock, explains problems in plain words and repairs common ones.",
  alternates: { canonical: "/website-doctor" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
