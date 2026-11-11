import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Reset your password",
  description: "Reset your Royalman Cloud password.",
  robots: { index: false },
};

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
