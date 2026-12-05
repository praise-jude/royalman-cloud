import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Business in a box: domain, website & email",
  description: "Start your business online in one bundle from Royalman Cloud: domain name, website, business email and more, priced in naira.",
  alternates: { canonical: "/business-in-a-box" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
