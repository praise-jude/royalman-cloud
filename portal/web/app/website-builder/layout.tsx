import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Free website builder for your business",
  description: "Make a free website for your business with the Royalman Cloud site builder, with ready-made templates.",
  alternates: { canonical: "/website-builder" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
