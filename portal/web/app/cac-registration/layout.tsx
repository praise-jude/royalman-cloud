import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "CAC business name & company registration",
  description: "Register a business name or a limited company with the Corporate Affairs Commission (CAC) through Royalman Cloud, paid in naira.",
  alternates: { canonical: "/cac-registration" },
};
export default function Layout({ children }: { children: React.ReactNode }) { return children; }
