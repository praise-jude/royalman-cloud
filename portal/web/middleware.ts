import { NextResponse, type NextRequest } from "next/server";

// Search engines: one address per page.
//  - www.royalmancloud.com/… → royalmancloud.com/… (permanent), so Google doesn't see two copies of the site.
//  - Every page names its main address in a `Link: rel="canonical"` header (Google reads it like the HTML tag),
//    without the query string, so ?ref= or tracking links don't count as separate pages.
const HOME = "royalmancloud.com";

export function middleware(req: NextRequest) {
  const host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");
  const path = req.nextUrl.pathname;
  if (host === `www.${HOME}`) {
    return NextResponse.redirect(`https://${HOME}${path}${req.nextUrl.search}`, 308);
  }
  const res = NextResponse.next();
  if (host === HOME) res.headers.set("Link", `<https://${HOME}${path === "/" ? "/" : path.replace(/\/+$/, "")}>; rel="canonical"`);
  return res;
}

// Pages only: not the API, Next's own files, or files with an extension (images, icons, sitemap.xml, robots.txt).
export const config = { matcher: ["/((?!api/|_next/|.*\\.[a-zA-Z0-9]+$).*)"] };
