import type { Metadata } from "next";
import { serverGet } from "@/lib/server-api";

// Each website for sale gets its own title, description and preview picture in search results and when shared.
type Listing = { slug: string; title: string; summary: string; category: string; image: string | null };
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const l = await serverGet<Listing>(`/api/public/market/${encodeURIComponent(slug)}`, 600);
  if (!l) return { title: "Website for sale", robots: { index: false } };
  const description = `${l.summary} For sale on the Royalman Cloud marketplace, with a safe hand-over and payment in naira.`.slice(0, 160);
  return {
    title: `${l.title} — website for sale`,
    description,
    alternates: { canonical: `/marketplace/${l.slug}` },
    openGraph: { title: l.title, description, ...(l.image ? { images: [{ url: l.image }] } : {}) },
  };
}

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
