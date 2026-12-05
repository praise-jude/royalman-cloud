import { serverText } from "@/lib/server-api";

// IndexNow proves the site is ours with this key (lib/seo-engine.js sends new pages to Bing and others).
export const dynamic = "force-dynamic";
export async function GET() {
  const k = await serverText("/api/public/indexnow-key", 0);
  return k ? new Response(k, { headers: { "content-type": "text/plain; charset=utf-8" } }) : new Response("Not found", { status: 404 });
}
