import type { Metadata } from "next";

// Personal review links: never in search results (each one belongs to one customer).
export const metadata: Metadata = { title: "Review Royalman Cloud", robots: { index: false, follow: false } };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
