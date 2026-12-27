import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";

// Search engines: one address per page.
//  - www.royalmancloud.com/… → royalmancloud.com/… (permanent), so Google doesn't see two copies of the site.
//  - Every page names its main address in a `Link: rel="canonical"` header (Google reads it like the HTML tag),
//    without the query string, so ?ref= or tracking links don't count as separate pages.
// Visits from search engines and AI assistants are counted for Admin → SEO engine (sent after the answer, never slows it).
const HOME = "royalmancloud.com";
const API = process.env.PORTAL_API_URL || "http://127.0.0.1:8090";
const CRAWLER = /bot\b|bot\/|crawl|spider|slurp|facebookexternalhit|facebookcatalog|WhatsApp\/|Google-|GoogleOther|ChatGPT|Claude|Perplexity|Applebot|Yeti\/|meta-external|Bytespider|BingPreview/i;

export function proxy(req: NextRequest, event: NextFetchEvent) {
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");
  const path = req.nextUrl.pathname;
  if (host === `www.${HOME}`) {
    return NextResponse.redirect(`https://${HOME}${path}${req.nextUrl.search}`, 308);
  }
  // codefix.royalmancloud.com is the CodeFix phone app's own address (so it installs apart from the Royalman Cloud app):
  // it opens CodeFix and the sign-in pages; anything else goes back to the main site. Never indexed.
  if (host === `codefix.${HOME}`) {
    if (path === "/") return NextResponse.redirect(new URL("/account/codefix?app=codefix", req.url), 307);
    if (!/^\/(account\/codefix|login|register|forgot-password|reset-password|verify-email)(\/|$)/.test(path)) {
      return NextResponse.redirect(`https://${HOME}${path}${req.nextUrl.search}`, 308);
    }
    const res = NextResponse.next();
    res.headers.set("X-Robots-Tag", "noindex");
    return res;
  }
  const ua = req.headers.get("user-agent") || "";
  if (CRAWLER.test(ua)) {
    event.waitUntil(fetch(`${API}/api/internal/crawl`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ua: ua.slice(0, 500), path: path.slice(0, 500) }), signal: AbortSignal.timeout(3000) }).catch(() => {}));
  }
  const res = NextResponse.next();
  if (host === HOME && !/\.[a-z0-9]+$|opengraph-image/i.test(path)) res.headers.set("Link", `<https://${HOME}${path === "/" ? "/" : path.replace(/\/+$/, "")}>; rel="canonical"`);
  return res;
}

// Pages, plus the files search engines and AI assistants read first. Not the API, Next's own files or images.
export const config = { matcher: ["/((?!api/|_next/|.*\\.[a-zA-Z0-9]+$).*)", "/robots.txt", "/sitemap.xml", "/llms.txt"] };
