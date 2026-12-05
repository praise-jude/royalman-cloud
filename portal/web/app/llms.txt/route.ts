import { serverText } from "@/lib/server-api";

// A plain summary for AI assistants (ChatGPT, Claude, Perplexity): what we sell, today's prices and our guides.
export const revalidate = 3600;
export async function GET() {
  const t = await serverText("/api/public/llms.txt", 3600);
  return new Response(t ?? "# Royalman Cloud\n\n> Domains, hosting and online business services in Nigeria. https://royalmancloud.com\n", {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
