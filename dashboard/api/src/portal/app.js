// Public customer API (my.<domain> / the storefront). Separate process and DB role from the VPN-only admin API;
// it never loads admin routes and holds no Docker, registrar or provider credentials.
//   { public: true }    anyone (rate limited per route)
//   { customer: true }  signed-in customer; data is always filtered by req.customer.id
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { sha256 } from "../lib/crypto.js";
import { createContext } from "../context.js";
import { MUTATING, errorHandler, logger, routeTableHook } from "../app.js";
import portalRoutes from "./routes.js";
import korapayWebhook from "../routes/korapay-webhook.js";
import walletRoutes from "./wallet.js";
import whatsappRoutes from "./whatsapp.js";
import xCallbackRoutes from "./x-callback.js";
import telegramRoutes from "./telegram.js";
import agencyRoutes from "./agency.js";
import agencyReportRoutes from "./agency-reports.js";
import paymentLinkRoutes from "./payment-links.js";
import schoolFeeRoutes from "./school-fees.js";
import bookingRoutes from "./bookings.js";
import cartRoutes from "./cart.js";
import aiVisibilityRoutes from "./ai-visibility.js";
import ndpaRoutes from "./ndpa.js";
import reminderRoutes from "./reminders.js";
import shopAssistantRoutes from "./shop-assistant.js";
import contentWriterRoutes from "./content-writer.js";
import codefixRoutes from "./codefix.js";
import myWebsitesRoutes from "./my-websites.js";
import googleReviewRoutes from "./google-reviews.js";
import marketplaceRoutes from "./marketplace.js";
import seoRoutes from "./seo.js";
import doctorChecksRoutes from "./doctor-checks.js";
import websiteReportRoutes from "./website-report.js";
import websiteServicesRoutes from "./website-services.js";
import wordpressRoutes from "./wordpress.js";
import sslRoutes from "./ssl.js";
import doctorRoutes from "./doctor.js";
import chatRoutes from "./chat.js";
import siteRoutes from "./sites.js";
import hostingRoutes from "./hosting.js";
import monitoringRoutes from "./monitoring.js";
import devApiRoutes from "./devapi.js";
import cronRoutes from "./cron.js";
import databaseRoutes from "./databases.js";
import vpsPortalRoutes from "./vps.js";
import numberPortalRoutes from "./numbers.js";
import visitRoutes from "./visits.js";
import appRoutes, { promoRoutes } from "./apps.js";
import resultRoutes from "./results.js";
import vtuRoutes from "./vtu.js";
import smsRoutes from "./sms.js";
import officeRoutes from "./office.js";
import leadfinderRoutes from "./leadfinder.js";
import vidoraRoutes from "./vidora.js";

// Read-only public answers with nothing private in them: health ({ok:true}), prices, system status, the NDPC tier calculator.
export const OPEN_DATA = new Set(["/api/health", "/api/public/status", "/api/public/catalog", "/api/public/ndpa/tier"]);

export async function buildPortalApp(cfg, deps = {}) {
  cfg = { ...cfg, service: "portal" };
  const app = Fastify({ logger: deps.logger ?? logger(cfg), trustProxy: true, bodyLimit: 256 * 1024 });
  const ctx = deps.ctx ?? (await createContext(cfg, deps, app.log));
  app.decorate("ctx", ctx);
  app.decorateRequest("customer", null);
  app.decorateRequest("sessionId", null);
  await app.register(cookie);

  routeTableHook(app, (c, methods, url) => {
    if (!c.public && !c.customer) throw new Error(`portal route ${methods} ${url} must be public or customer`);
  });

  const origins = new Set([new URL(cfg.portalUrl).origin, ...(cfg.codefixUrl ? [new URL(cfg.codefixUrl).origin] : []), ...cfg.allowedOrigins]);
  // Cloudflare (in front of every page) replaces a 502/504 coming from us with its own HTML error page, so the customer
  // would see "Bad gateway" instead of our message. Errors from a partner (bank, registrar, GitHub…) go out as 424.
  app.addHook("onSend", async (req, reply, payload) => {
    if (reply.statusCode === 502 || reply.statusCode === 504) reply.code(424);
    // Browsers keep using https for a year (the storefront pages send the same; subdomains are left out on purpose).
    reply.header("strict-transport-security", "max-age=31536000").header("x-content-type-options", "nosniff");
    // Open data any website may read from the browser (no cookies are sent or read on these).
    if ((req.method === "GET" || req.method === "HEAD") && OPEN_DATA.has(req.routeOptions.url)) reply.header("access-control-allow-origin", "*").header("vary", "Origin");
    return payload;
  });
  app.addHook("onRequest", async (req, reply) => {
    const c = req.routeOptions.config || {};
    if (!req.routeOptions.url) return;
    if (MUTATING.has(req.method) && req.url !== "/api/billing/korapay/webhook") {
      const origin = req.headers.origin;
      // The CodeFix Chrome extension posts from chrome-extension://… with a CodeFix key (a header a browser never adds by itself, so no cross-site risk).
      const extension = origin?.startsWith("chrome-extension://") && req.url.startsWith("/api/codefix/v1/") && /^Bearer cfx_/.test(req.headers.authorization ?? "");
      if (origin && !origins.has(origin) && !extension) return reply.code(403).send({ error: "origin not allowed" });
    }
    if (c.public) return;
    const token = req.cookies[cfg.portalCookieName];
    if (!token || token.startsWith("mfa:")) return reply.code(401).send({ error: token ? "enter your 2-step code" : "please sign in" });
    const { rows: [row] } = await ctx.db.query(
      "SELECT s.id AS session_id, c.* FROM customer_sessions s JOIN customers c ON c.id = s.customer_id WHERE s.token_hash = $1 AND s.expires_at > now()", [sha256(token)]);
    if (!row || row.status === "closed") return reply.code(401).send({ error: "session expired — please sign in" });
    if (row.status === "suspended" && MUTATING.has(req.method) && !req.url.startsWith("/api/account/tickets") && !req.url.startsWith("/api/account/chat") && req.url !== "/api/account/logout") {
      return reply.code(403).send({ error: "your account is suspended — contact support" });
    }
    req.customer = row;
    req.sessionId = row.session_id;
  });

  app.setErrorHandler(errorHandler(cfg));
  app.get("/api/health", { config: { public: true } }, async () => { await ctx.db.query("SELECT 1"); return { ok: true }; });
  await app.register(portalRoutes, { ctx });
  await app.register(chatRoutes, { ctx });
  await app.register(siteRoutes, { ctx });
  await app.register(hostingRoutes, { ctx });
  await app.register(monitoringRoutes, { ctx });
  await app.register(devApiRoutes, { ctx });
  await app.register(cronRoutes, { ctx });
  await app.register(databaseRoutes, { ctx });
  await app.register(vpsPortalRoutes, { ctx });
  await app.register(numberPortalRoutes, { ctx });
  await app.register(visitRoutes, { ctx });
  await app.register(appRoutes, { ctx });
  await app.register(promoRoutes, { ctx });
  await app.register(resultRoutes, { ctx });
  await app.register(vtuRoutes, { ctx });
  await app.register(smsRoutes, { ctx });
  await app.register(officeRoutes, { ctx });
  await app.register(leadfinderRoutes, { ctx });
  await app.register(vidoraRoutes, { ctx });
  await app.register(walletRoutes, { ctx });
  await app.register(whatsappRoutes, { ctx });
  await app.register(xCallbackRoutes, { ctx });
  await app.register(telegramRoutes, { ctx });
  await app.register(agencyRoutes, { ctx });
  await app.register(agencyReportRoutes, { ctx });
  await app.register(paymentLinkRoutes, { ctx });
  await app.register(schoolFeeRoutes, { ctx });
  await app.register(bookingRoutes, { ctx });
  await app.register(cartRoutes, { ctx });
  await app.register(aiVisibilityRoutes, { ctx });
  await app.register(ndpaRoutes, { ctx });
  await app.register(reminderRoutes, { ctx });
  await app.register(shopAssistantRoutes, { ctx });
  await app.register(contentWriterRoutes, { ctx });
  await app.register(codefixRoutes, { ctx });
  await app.register(myWebsitesRoutes, { ctx });
  await app.register(googleReviewRoutes, { ctx });
  await app.register(marketplaceRoutes, { ctx });
  await app.register(seoRoutes, { ctx });
  await app.register(doctorChecksRoutes, { ctx });
  await app.register(websiteReportRoutes, { ctx });
  await app.register(websiteServicesRoutes, { ctx });
  await app.register(wordpressRoutes, { ctx });
  await app.register(sslRoutes, { ctx });
  await app.register(doctorRoutes, { ctx });
  await app.register(korapayWebhook, { ctx });
  app.addHook("onClose", async () => { if (!deps.ctx) await ctx.close(); });
  return app;
}
