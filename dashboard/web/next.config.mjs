// In production Caddy sends /api/* straight to dashboard-api; this rewrite covers `next dev` and direct access.
// Next.js dev mode needs eval for hot reload; production builds never allow it.
const API_URL = process.env.API_URL || "http://localhost:8080";

/** @type {import('next').NextConfig} */
export default {
  output: "standalone",
  // Two build slots (.next / .next-b): scripts/windows/deploy.mjs builds into the spare one while the live one serves.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  reactStrictMode: true,
  // The default gives up after 30 s and shows "Internal Server Error"; writing an article can take a minute or two.
  experimental: { proxyTimeout: 95_000 },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Content-Security-Policy", value: `default-src 'self'; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'` },
      ],
    }];
  },
};
