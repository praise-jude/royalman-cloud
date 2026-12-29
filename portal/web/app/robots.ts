import type { MetadataRoute } from "next";

// Cloudflare adds its own content-signal lines in front of this file.
// Search engines and AI assistants are welcome (named too, so a blanket AI block elsewhere never shuts them out):
// ChatGPT search (OAI-SearchBot, ChatGPT-User, GPTBot), Bing/Copilot, Google and Gemini, Perplexity, Claude.
const PRIVATE = ["/account", "/fees/", "/cart", "/checkout", "/api/", "/unsubscribe", "/newsletter", "/reset-password", "/verify-email", "/review/", "/office", "/codefix/test/", "/codefix/guest/"];
const AI = ["OAI-SearchBot", "ChatGPT-User", "GPTBot", "Bingbot", "Googlebot", "Google-Extended", "PerplexityBot", "Perplexity-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "Applebot"];
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: PRIVATE }, { userAgent: AI, allow: "/", disallow: PRIVATE }],
    sitemap: "https://royalmancloud.com/sitemap.xml",
  };
}
