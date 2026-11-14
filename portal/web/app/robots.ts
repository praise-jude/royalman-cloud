import type { MetadataRoute } from "next";

// Cloudflare adds its own content-signal lines in front of this file.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/account", "/cart", "/checkout", "/api/", "/unsubscribe", "/newsletter", "/reset-password", "/verify-email"] },
    sitemap: "https://royalmancloud.com/sitemap.xml",
  };
}
