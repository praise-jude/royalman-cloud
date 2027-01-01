// The storefront + customer panel. /api/* goes to the portal API service (never to the admin API).
// Next.js dev mode needs eval for hot reload; production builds never allow it.
const API_URL = process.env.PORTAL_API_URL || "http://localhost:8090";

/** @type {import('next').NextConfig} */
export default {
  output: "standalone",
  // Two build slots (.next / .next-b): scripts/windows/deploy.mjs builds into the spare one while the live one serves.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  reactStrictMode: true,
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }, { source: "/office", destination: "/office/index.html" }, { source: "/demo/amara", destination: "/demo/amara/index.html" }];
  },
  async headers() {
    // The website chat window (/embed/chat.html, opened by /chat.js) is the one page other websites may show in a frame.
    const csp = (frames) => `default-src 'self'; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors ${frames}; form-action 'self' https://checkout.korapay.com`;
    return [{
      source: "/embed/:path*",
      headers: [
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Content-Security-Policy", value: csp("*") },
      ],
    }, {
      // Sample sites shown to customers (e.g. /demo/amara): not in Google, and they may load Google Fonts.
      source: "/demo/:path*",
      headers: [
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
        { key: "Content-Security-Policy", value: csp("'none'").replace("style-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com").replace("img-src 'self' data:", "img-src 'self' data: blob:; font-src https://fonts.gstatic.com") },
      ],
    }, {
      source: "/((?!embed/|demo/).*)",
      headers: [
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Content-Security-Policy", value: csp("'none'") },
      ],
    }];
  },
};
