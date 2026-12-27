// Builds the admin (VPN-only) Fastify app. Every route declares its access in `config`:
//   { public: true }            no session (webhooks verify their own signatures; gateway forward-auth)
//   { internal: true }          host agent only, x-internal-token
//   { service: true }           portal service only, x-service-token (private network)
//   { perm: "x", appParam }     signed-in user with permission x (optionally scoped to req.params[appParam])
//   { allowPendingMfa: true }   reachable before the TOTP step (login / enrolment only)
// A mutating route without a declared perm makes startup fail — access control fails closed.
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { sha256, safeEqual } from "./lib/crypto.js";
import { can } from "./lib/rbac.js";
import { createContext } from "./context.js";

import authRoutes from "./routes/auth.js";
import overviewRoutes from "./routes/overview.js";
import appRoutes from "./routes/apps.js";
import stackRoutes from "./routes/stack.js";
import infraRoutes from "./routes/infra.js";
import userRoutes from "./routes/users.js";
import vpsRoutes from "./routes/vps.js";
import numbersAdminRoutes from "./routes/numbers-admin.js";
import ownerEnvRoutes from "./routes/owner-env.js";
import analyticsRoutes from "./routes/analytics.js";
import vtuAdminRoutes from "./routes/vtu-admin.js";
import walletsAdminRoutes from "./routes/wallets-admin.js";
import moneyAdminRoutes from "./routes/money-admin.js";
import leadfinderAdminRoutes from "./routes/leadfinder-admin.js";
import discountsAdminRoutes from "./routes/discounts-admin.js";
import followupsAdminRoutes from "./routes/followups-admin.js";
import marketingAdminRoutes from "./routes/marketing-admin.js";
import whatsappAdminRoutes from "./routes/whatsapp-admin.js";
import smsAdminRoutes from "./routes/sms-admin.js";
import vpnRoutes from "./routes/vpn.js";
import serviceRoutes from "./routes/services.js";
import apiServiceRoutes from "./routes/api-services.js";
import internalRoutes from "./routes/internal.js";
import controlRoutes from "./routes/control.js";
import billingAdminRoutes from "./routes/billing-admin.js";
import korapayWebhook from "./routes/korapay-webhook.js";
import maintenanceRoutes from "./routes/maintenance.js";
import platformDeployRoutes from "./routes/platform-deploys.js";
import supportChatRoutes from "./routes/support-chat.js";
import clientServiceRoutes from "./routes/client-services.js";
import reviewAdminRoutes from "./routes/reviews-admin.js";
import siteAdminRoutes from "./routes/sites-admin.js";
import hostingAdminRoutes from "./routes/hosting-admin.js";
import codefixAdminRoutes from "./routes/codefix-admin.js";
import paymentLinksAdminRoutes from "./routes/payment-links-admin.js";
import googleReviewsAdminRoutes from "./routes/google-reviews-admin.js";
import marketplaceAdminRoutes from "./routes/marketplace-admin.js";
import seoAdminRoutes from "./routes/seo-admin.js";
import doctorAdminRoutes from "./routes/doctor-admin.js";
import invoicesAdminRoutes from "./routes/invoices-admin.js";
import clientReportsAdminRoutes from "./routes/client-reports-admin.js";
import leadsAdminRoutes from "./routes/leads-admin.js";
import wordpressAdminRoutes from "./routes/wordpress-admin.js";
import ownerScansAdminRoutes from "./routes/owner-scans-admin.js";
import supportCentreAdminRoutes from "./routes/support-centre-admin.js";

export const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function routeTableHook(app, check) {
  const routes = [];
  app.addHook("onRoute", (r) => {
    const methods = [].concat(r.method);
    check(r.config || {}, methods, r.url);
    if (!methods.includes("HEAD")) routes.push({ method: methods.join(","), url: r.url, config: r.config || {} });
  });
  app.decorate("routeTable", routes);
}

export function errorHandler(cfg) {
  return (err, req, reply) => {
    if (err.name === "ZodError") {
      return reply.code(400).send({ error: "invalid input", issues: err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`) });
    }
    const code = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (code >= 500) req.log.error(err);
    reply.code(code).send({ error: code >= 500 && cfg.env === "production" ? "internal error" : err.message });
  };
}

export const logger = (cfg) => (cfg.env === "test" ? false : { level: "info", redact: ["req.headers.cookie", "req.headers.authorization", "req.headers['x-internal-token']", "req.headers['x-service-token']", "req.headers['x-api-key']"] });

export async function buildApp(cfg, deps = {}) {
  cfg = { ...cfg, service: cfg.service === "portal" ? "portal" : "admin" };
  const app = Fastify({ logger: deps.logger ?? logger(cfg), trustProxy: true, bodyLimit: 1024 * 1024 });
  const ctx = deps.ctx ?? (await createContext(cfg, deps, app.log));
  app.decorate("ctx", ctx);
  app.decorateRequest("user", null);
  app.decorateRequest("session", null);
  await app.register(cookie);

  routeTableHook(app, (c, methods, url) => {
    if (methods.some((m) => MUTATING.has(m)) && !c.public && !c.internal && !c.service && !c.perm && !c.allowPendingMfa) {
      throw new Error(`route ${methods} ${url} has no perm — refusing to start`);
    }
  });

  // Cloudflare (in front of every page) replaces a 502/504 coming from us with its own HTML error page, so the customer
  // would see "Bad gateway" instead of our message. Errors from a partner (bank, registrar, GitHub…) go out as 424.
  app.addHook("onSend", async (_req, reply, payload) => { if (reply.statusCode === 502 || reply.statusCode === 504) reply.code(424); return payload; });
  app.addHook("onRequest", async (req, reply) => {
    const c = req.routeOptions.config || {};
    if (!req.routeOptions.url) return; // 404s
    if (c.public) return;
    if (c.internal || c.service) {
      const [want, header] = c.internal ? [cfg.internalToken, "x-internal-token"] : [cfg.serviceToken, "x-service-token"];
      const tok = req.headers[header];
      if (!want || !tok || !safeEqual(tok, want)) return reply.code(401).send({ error: `invalid ${header}` });
      return;
    }
    // CSRF: session cookie is SameSite=Strict; additionally reject cross-origin mutating requests.
    if (MUTATING.has(req.method)) {
      const origin = req.headers.origin;
      if (origin && cfg.allowedOrigins.length && !cfg.allowedOrigins.includes(origin)) return reply.code(403).send({ error: "origin not allowed" });
    }
    const token = req.cookies[cfg.cookieName];
    if (!token) return reply.code(401).send({ error: "not signed in" });
    const { rows } = await ctx.db.query(
      `SELECT s.id AS session_id, s.mfa_verified, u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`, [sha256(token)]);
    const row = rows[0];
    if (!row || row.disabled) return reply.code(401).send({ error: "session expired" });
    req.session = { id: row.session_id, mfaVerified: row.mfa_verified };
    req.user = row;
    // With admin MFA switched off, accounts without an authenticator never need the code step (even old sessions).
    const mfaOk = (row.mfa_verified || (!cfg.adminMfaRequired && !row.totp_enabled)) && (row.role !== "admin" || row.totp_enabled || !cfg.adminMfaRequired);
    if (!mfaOk && !c.allowPendingMfa) {
      return reply.code(401).send({ error: row.role === "admin" && !row.totp_enabled ? "mfa_enrolment_required" : "mfa_required" });
    }
    if (c.perm) {
      const appId = c.appParam ? req.params?.[c.appParam] : undefined;
      if (!can(row, c.perm, appId)) return reply.code(403).send({ error: `forbidden: ${c.perm}` });
    }
  });

  app.setErrorHandler(errorHandler(cfg));

  app.get("/api/health", { config: { public: true } }, async () => {
    await ctx.db.query("SELECT 1");
    return { ok: true };
  });

  for (const r of [authRoutes, codefixAdminRoutes, overviewRoutes, appRoutes, stackRoutes, infraRoutes, userRoutes, vpsRoutes, numbersAdminRoutes, ownerEnvRoutes, analyticsRoutes, vtuAdminRoutes, walletsAdminRoutes, moneyAdminRoutes, leadfinderAdminRoutes, discountsAdminRoutes, followupsAdminRoutes, marketingAdminRoutes, whatsappAdminRoutes, smsAdminRoutes, vpnRoutes, serviceRoutes, apiServiceRoutes, internalRoutes, controlRoutes, billingAdminRoutes, maintenanceRoutes, platformDeployRoutes, supportChatRoutes, clientServiceRoutes, reviewAdminRoutes, siteAdminRoutes, hostingAdminRoutes, doctorAdminRoutes, paymentLinksAdminRoutes, googleReviewsAdminRoutes, marketplaceAdminRoutes, seoAdminRoutes, invoicesAdminRoutes, clientReportsAdminRoutes, leadsAdminRoutes, wordpressAdminRoutes, ownerScansAdminRoutes, supportCentreAdminRoutes]) {
    await app.register(r, { ctx });
  }
  await app.register(korapayWebhook, { ctx });

  app.addHook("onClose", async () => { if (!deps.ctx) await ctx.close(); });
  return app;
}
