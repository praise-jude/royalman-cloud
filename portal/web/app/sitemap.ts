import type { MetadataRoute } from "next";
import { serverGet } from "@/lib/server-api";

// Public pages for search engines, plus every published guide (the SEO engine, lib/seo-engine.js in the API).
// Account, cart and checkout pages are private and left out.
export const revalidate = 600;
const BASE = "https://royalmancloud.com";
const PAGES: [string, number][] = [
  ["/", 1], ["/domains", 0.9], ["/domains/pricing", 0.9], ["/domains/transfer", 0.6], ["/services", 0.9], ["/hosting", 0.6], ["/hosting/wordpress", 0.5], ["/hosting/github", 0.5], ["/business-in-a-box", 0.8], ["/marketplace", 0.7], ["/price-calculator", 0.8], ["/website-doctor", 0.8], ["/website-report", 0.9], ["/shop-assistant", 0.8], ["/content-writer", 0.6], ["/seo-scan", 0.9], ["/support-centre", 0.8],
  ["/email", 0.6], ["/vps", 0.8], ["/numbers", 0.6], ["/uk-number", 0.7], ["/payment-links", 0.7], ["/bookings", 0.7], ["/ai-visibility", 0.8], ["/ndpa", 0.8], ["/leadfinder", 0.7], ["/vidora", 0.7], ["/ai-api", 0.7], ["/leadfinder/results", 0.5], ["/reviews", 0.6], ["/school-fees", 0.8], ["/business-reminders", 0.6], ["/royal-vpn", 0.7], ["/promo", 0.6], ["/result-portal", 0.6], ["/cac-registration", 0.7], ["/legal/royal-vpn-privacy", 0.3], ["/legal/codefix-privacy", 0.3], ["/ssl", 0.5], ["/monitoring", 0.6], ["/developers", 0.7], ["/developers/api", 0.5], ["/codefix", 0.8], ["/website-builder", 0.8], ["/templates", 0.8], ["/school-websites", 0.8], ["/migration", 0.5], ["/about", 0.5], ["/projects", 0.6], ["/links", 0.5], ["/contact", 0.6], ["/kb", 0.5], ["/blog", 0.7],
  ["/status", 0.3], ["/legal/terms", 0.2], ["/legal/privacy", 0.2], ["/legal/refunds", 0.2], ["/legal/aup", 0.2],
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const blog = await serverGet<{ articles: { slug: string; updated_at: string }[] }>("/api/public/blog", 600);
  // Every website for sale on the marketplace.
  const market = await serverGet<{ listings: { slug: string; listedAt?: string }[] }>("/api/public/market", 600);
  return [
    ...PAGES.map(([path, priority]) => ({ url: BASE + path, changeFrequency: "weekly" as const, priority })),
    ...(blog?.articles ?? []).map((a) => ({ url: `${BASE}/blog/${a.slug}`, lastModified: new Date(a.updated_at), changeFrequency: "monthly" as const, priority: 0.6 })),
    ...(market?.listings ?? []).map((l) => ({ url: `${BASE}/marketplace/${l.slug}`, ...(l.listedAt ? { lastModified: new Date(l.listedAt) } : {}), changeFrequency: "weekly" as const, priority: 0.5 })),
  ];
}
