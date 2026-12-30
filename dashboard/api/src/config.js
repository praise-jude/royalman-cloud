// All runtime configuration comes from the environment (env/dashboard.env on the server).
// Nothing here has a production secret default: missing secrets mean the feature is off.
import path from "node:path";

const env = process.env;
const bool = (v, d = false) => (v === undefined || v === "" ? d : ["1", "true", "yes", "on"].includes(String(v).toLowerCase()));
const int = (v, d) => (v === undefined || v === "" ? d : Number.parseInt(v, 10));
const list = (v) => (v ? String(v).split(",").map((s) => s.trim()).filter(Boolean) : []);
const codefixAddress = (portal) => {
  try { const u = new URL(portal); return /^(localhost|127\.|\d+\.\d+\.\d+\.\d+$)/.test(u.hostname) ? "" : `${u.protocol}//codefix.${u.host}`; } catch { return ""; }
};

export function loadConfig(overrides = {}) {
  const dataDir = env.DATA_DIR || path.resolve(process.cwd(), ".data");
  const cfg = {
    env: env.NODE_ENV || "development",
    port: int(env.PORT, 8080),
    host: env.HOST || "0.0.0.0",
    dataDir,

    // Postgres. Unset → embedded PGlite (local development and tests only).
    databaseUrl: env.DATABASE_URL || "",
    // Creates one private database per hosted app (CREATEDB + CREATEROLE role, not the platform's own login).
    provisionerUrl: env.PROVISIONER_DATABASE_URL || "",
    // Managed PostgreSQL for customers (scripts/linux/pg-customers-setup.sh): the separate instance on port 5433.
    customerPgUrl: env.CUSTOMER_PG_PROVISIONER_URL || "",
    customerPgHost: env.CUSTOMER_PG_PUBLIC_HOST || "db.royalmancloud.com",
    customerPgPort: Number(env.CUSTOMER_PG_PUBLIC_PORT) || 5433,
    pgliteDir: env.PGLITE_DIR || "", // "" = in-memory

    // Demo mode fills the database with the design's sample data and uses mock Docker/providers.
    demo: bool(env.DEMO_MODE, !env.DATABASE_URL),

    // Sessions
    cookieName: "rc_session",
    cookieSecure: bool(env.COOKIE_SECURE, env.NODE_ENV === "production"),
    sessionHours: int(env.SESSION_HOURS, 12),
    // Authenticator codes for Admins. Turn off ONLY while the admin dashboard is reachable from this PC alone;
    // the API refuses to start with it off if the admin API listens on a non-loopback address.
    adminMfaRequired: bool(env.ADMIN_MFA_REQUIRED, true),
    allowedOrigins: list(env.ALLOWED_ORIGINS),

    // Secrets at rest: age identity file (AGE-SECRET-KEY-1…). Generated in DATA_DIR in dev.
    ageIdentityFile: env.AGE_IDENTITY_FILE || path.join(dataDir, "age.key"),

    // Docker via tecnativa/docker-socket-proxy only — never the raw socket.
    dockerHost: env.DOCKER_HOST || "",
    edgeNetwork: env.EDGE_NETWORK || "edge",
    imagePrefix: env.IMAGE_PREFIX || "royalman",
    workDir: env.WORK_DIR || path.join(dataDir, "work"),
    appEnvDir: env.APP_ENV_DIR || path.join(dataDir, "env"),

    // APP_RUNTIME=native runs apps as plain processes on this machine (Windows, no Docker): git clone → npm ci →
    // build → start on a free local port → health check → the router sends <app>.<APPS_BASE_DOMAIN> to it.
    runtime: env.APP_RUNTIME || (env.DOCKER_HOST ? "docker" : "mock"),
    appsDir: env.APPS_DIR || path.join(dataDir, "apps"),
    appsBaseDomain: (env.APPS_BASE_DOMAIN || "").toLowerCase(),
    routerPort: int(env.ROUTER_PORT, 8100),
    // Web hosting (docs/HOSTING.md): job folder shared with scripts/linux/hostctl.mjs, and nginx's local port.
    hostingJobsDir: env.HOSTING_JOBS_DIR ?? "/var/lib/royalman/host-jobs",
    hostingBackupsDir: env.HOSTING_BACKUPS_DIR ?? "/srv/hosting-backups",
    // Copies of WordPress websites hosted elsewhere (lib/website-services.js), fetched by the Royalman Care plugin.
    offsiteBackupsDir: env.OFFSITE_BACKUPS_DIR || path.join(dataDir, "offsite-backups"),
    hostingPort: int(env.HOSTING_PORT, 8200),
    appPortRange: [int(env.APP_PORT_MIN, 4100), int(env.APP_PORT_MAX, 4999)],
    gitBin: env.GIT_BIN || "git",
    // Push-to-deploy of Royalman Cloud itself (scripts/linux/deploy.mjs): what it follows and where it keeps its logs.
    deploy: { repo: env.DEPLOY_REPO || "praise-jude/royalman-cloud", branch: env.DEPLOY_BRANCH || "main" },
    platformDeployDir: env.PLATFORM_DEPLOY_DIR || "/var/lib/royalman/deploys",
    autoDeployPollMs: int(env.AUTO_DEPLOY_POLL_MS, 120_000),
    statusPassword: env.STATUS_PASSWORD || "", // status.<APPS_BASE_DOMAIN> deploy status page; unset = off

    // GitHub App (deploys)
    github: {
      appId: env.GITHUB_APP_ID || "",
      privateKeyPath: env.GITHUB_APP_PRIVATE_KEY_PATH || "",
      webhookSecret: env.GITHUB_WEBHOOK_SECRET || "",
      // Without a GitHub App: a fine-grained token with read-only "Contents" access to the repos the server deploys.
      readToken: env.GITHUB_READ_TOKEN || "",
    },

    // Host agent (WireGuard peers, DB restores, backup reports) authenticates with this token.
    internalToken: env.INTERNAL_TOKEN || "",

    // Server facts used for DNS diagnosis.
    server: {
      name: env.SERVER_NAME || "prod-01",
      description: env.SERVER_DESCRIPTION || "",
      os: env.SERVER_OS || "Ubuntu 24.04 LTS",
      ipv4: env.SERVER_IPV4 || "",
      ipv6: env.SERVER_IPV6 || "",
      wgSubnet: env.WG_SUBNET || "10.8.0.0/24",
      wgEndpoint: env.WG_ENDPOINT || "",
      wgServerPublicKey: env.WG_SERVER_PUBLIC_KEY || "",
      wgDns: env.WG_DNS || "10.8.0.1",
    },
    dnsResolvers: list(env.DNS_RESOLVERS).length ? list(env.DNS_RESOLVERS) : ["1.1.1.1", "8.8.8.8", "9.9.9.9", "208.67.222.222"],

    prometheusUrl: env.PROMETHEUS_URL || "",
    redisUrl: env.REDIS_URL || "",

    litellm: { url: env.LITELLM_URL || "", masterKey: env.LITELLM_MASTER_KEY || "" },

    providers: {
      proxmox: { url: env.PROXMOX_API_URL || "", tokenId: env.PROXMOX_TOKEN_ID || "", tokenSecret: env.PROXMOX_TOKEN_SECRET || "", node: env.PROXMOX_NODE || "", pool: env.PROXMOX_POOL || "customers", caFile: env.PROXMOX_CA_FILE || "",
        // "Ubuntu 24.04=9000,Debian 12=9001" — cloud-init template VM ids per OS
        templates: Object.fromEntries(list(env.PROXMOX_TEMPLATES).map((p) => p.split("=").map((s) => s.trim()))) },
      hetzner: { token: env.HETZNER_API_TOKEN || "" },
      digitalocean: { token: env.DIGITALOCEAN_TOKEN || "" },
    },
    // Virtual phone numbers (lib/numbers.js). Off until TELNYX_API_KEY is set.
    // Airtime, data and bills (lib/vtu.js) through VTpass. Off until the keys are set; VTPASS_ENV=live for real purchases.
    vtpass: { apiKey: env.VTPASS_API_KEY || "", secretKey: env.VTPASS_SECRET_KEY || "", publicKey: env.VTPASS_PUBLIC_KEY || "", live: env.VTPASS_ENV === "live" },
    // Bulk SMS (lib/sms.js) through Termii. TERMII_BASE_URL is shown in the Termii dashboard (it differs per account).
    termii: { apiKey: env.TERMII_API_KEY || "", baseUrl: (env.TERMII_BASE_URL || "https://v3.api.termii.com").replace(/\/$/, ""), defaultSender: env.TERMII_SENDER_ID || "" },
    telnyx: { apiKey: env.TELNYX_API_KEY || "", publicKey: env.TELNYX_PUBLIC_KEY || "", messagingProfileId: env.TELNYX_MESSAGING_PROFILE_ID || "", connectionId: env.TELNYX_CONNECTION_ID || "" },
    korapaySecret: env.KORAPAY_SECRET_KEY || "",
    // SSL certificates from GoGetSSL (lib/gogetssl.js): the account email and the separate API password.
    gogetssl: { user: env.GOGETSSL_USER || "", pass: env.GOGETSSL_API_PASSWORD || "" },
    // WhatsApp Business Cloud API (lib/whatsapp.js). WHATSAPP_NUMBER is the business number customers message (e.g. 2348012345678).
    whatsapp: { token: env.WHATSAPP_TOKEN || "", phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || "", appSecret: env.WHATSAPP_APP_SECRET || "", verifyToken: env.WHATSAPP_VERIFY_TOKEN || "",
      displayNumber: env.WHATSAPP_NUMBER || "", template: env.WHATSAPP_TEMPLATE || "", templateLang: env.WHATSAPP_TEMPLATE_LANG || "en" },

    home: {
      jellyfin: { url: env.JELLYFIN_URL || "", apiKey: env.JELLYFIN_API_KEY || "", publicUrl: env.JELLYFIN_PUBLIC_URL || "" },
      nextcloud: { url: env.NEXTCLOUD_URL || "", user: env.NEXTCLOUD_USER || "", appPassword: env.NEXTCLOUD_APP_PASSWORD || "", publicUrl: env.NEXTCLOUD_PUBLIC_URL || "" },
      discourse: { url: env.DISCOURSE_URL || "", apiKey: env.DISCOURSE_API_KEY || "", apiUser: env.DISCOURSE_API_USER || "system", publicUrl: env.DISCOURSE_PUBLIC_URL || "" },
    },

    // Approval and alert notifications (optional).
    telegram: { token: env.TELEGRAM_BOT_TOKEN || "", chatId: env.TELEGRAM_CHAT_ID || "" },
    // Customers' Telegram bot (lib/telegram-bot.js), separate from the owner's alert bot above.
    // SEO engine search data (lib/seo-data.js): Google Search Console service-account key file, Bing Webmaster API key.
    // Google Maps listing check (lib/reviews.js): Places API (New) key from Google Cloud; off when empty.
    // Vidora (vidora.royalmancloud.com, same server): the admin Vidora page reads its summary with this shared token.
    vidora: { url: (env.VIDORA_INTERNAL_URL || "http://127.0.0.1:3600").replace(/\/$/, ""), token: env.VIDORA_SERVICE_TOKEN || "" },
    runware: { apiKey: env.RUNWARE_API_KEY || "" }, // Royalman AI API (lib/ai-api.js); never sent to customers
    google: { placesKey: env.GOOGLE_PLACES_API_KEY || "", apiKey: env.GOOGLE_API_KEY || env.GOOGLE_PLACES_API_KEY || "" },
    // LeadFinder autopilot (lib/leadfinder-autopilot.js) sends cold email only from its own address on a separate domain,
    // so it can never hurt the address that sends receipts and sign-ins. LEADFINDER_MAILGUN_DOMAIN when using Mailgun.
    leadfinder: { mailFrom: env.LEADFINDER_MAIL_FROM || "", mailgunDomain: env.LEADFINDER_MAILGUN_DOMAIN || "" },
    seoData: { googleKeyFile: env.GOOGLE_SEARCH_CONSOLE_KEY_FILE || ".secrets/google-search-console.json", bingKey: env.BING_WEBMASTER_API_KEY || "" },
    // Google PageSpeed Insights (Core Web Vitals in the Website Report). Works without a key at a low daily quota.
    pageSpeed: { key: env.PAGESPEED_API_KEY || "" },
    telegramBot: { token: env.TELEGRAM_CUSTOMER_BOT_TOKEN || "", username: env.TELEGRAM_CUSTOMER_BOT_USERNAME || "" },
    // Customer support chat assistant. Without a key the chat goes straight to the team.
    // Claude when ANTHROPIC_API_KEY is set, otherwise Groq's free plan with GROQ_API_KEY.
    // AI Visibility (lib/ai-visibility.js): the AI engines asked each week. Each one is off until its key is set.
    aiVisibility: { perplexityKey: env.PERPLEXITY_API_KEY || "", perplexityModel: env.PERPLEXITY_MODEL || "sonar", geminiKey: env.GEMINI_API_KEY || "", geminiModel: env.GEMINI_MODEL || "gemini-flash-latest", geminiLiteModel: env.GEMINI_LITE_MODEL || "gemini-flash-lite-latest" },
    supportAi: { apiKey: env.ANTHROPIC_API_KEY || "", model: env.SUPPORT_AI_MODEL || "claude-opus-5-5", groqKey: env.GROQ_API_KEY || "", groqModel: env.GROQ_MODEL || "openai/gpt-oss-120b", perHour: int(env.SUPPORT_AI_PER_HOUR, 30), name: env.SUPPORT_AI_NAME || "Ada from Royalman" },
    dashboardUrl: env.DASHBOARD_URL || "",
    // X (Twitter) app for the Marketing page; the same two values can be saved from Admin → Marketing instead (sealed in the database)
    x: { clientId: env.X_CLIENT_ID || "", clientSecret: env.X_CLIENT_SECRET || "" },
    automationIntervalMs: int(env.AUTOMATION_INTERVAL_MS, 60_000),

    // Which service this process runs: "admin" (VPN-only dashboard API), "portal" (public customer API),
    // or "all" (both in one process — local development only, they share the in-memory database).
    service: env.SERVICE || (env.DATABASE_URL ? "admin" : "all"),
    portalPort: int(env.PORTAL_PORT, 8090),
    portalUrl: env.PORTAL_URL || "http://localhost:3100",
    portalCookieName: "rc_customer",
    // The CodeFix phone app's own address (codefix.<site>), so it installs separately from the Royalman Cloud app.
    // Empty on localhost: the app then stays on the main address.
    codefixUrl: env.CODEFIX_URL ?? codefixAddress(env.PORTAL_URL || "http://localhost:3100"),
    // Portal → admin calls (registrar actions). The portal never holds registrar credentials.
    serviceToken: env.SERVICE_TOKEN || (env.DATABASE_URL ? "" : "local-dev-service-token"),
    adminInternalUrl: env.ADMIN_INTERNAL_URL || "http://dashboard-api:8080",

    // Domain registrar. "simulator" is refused in production.
    registrar: {
      provider: env.REGISTRAR_PROVIDER || "simulator",
      // Dynadot picks live/sandbox with DYNADOT_ENV=production|sandbox (default sandbox); the others use REGISTRAR_MODE.
      mode: (env.REGISTRAR_PROVIDER === "dynadot" ? env.DYNADOT_ENV === "production" : env.REGISTRAR_MODE === "live") ? "live" : "sandbox",
      userId: env.RESELLERCLUB_USER_ID || "",
      apiKey: env.RESELLERCLUB_API_KEY || "",
      lowBalance: Number(env.REGISTRAR_LOW_BALANCE) || null, // in the reseller account's currency; default ₦40,000 or $30
      // ResellerClub can label a USD balance as NGN; REGISTRAR_BALANCE_CURRENCY=USD says what the account really holds.
      balanceCurrency: (env.REGISTRAR_BALANCE_CURRENCY || "").toUpperCase(),
      // Dynadot: API key (sandbox key while DYNADOT_ENV=sandbox). The secret is only needed by the RESTful API.
      // Production purchases also need DYNADOT_ALLOW_PURCHASES=yes — the owner's explicit go-ahead.
      dynadot: { apiKey: env.DYNADOT_API_KEY || "", apiSecret: env.DYNADOT_API_SECRET || "", env: env.DYNADOT_ENV === "production" ? "production" : "sandbox", allowPurchases: env.DYNADOT_ALLOW_PURCHASES === "yes" },
      // A live registrar that may not buy yet: customers must not be able to pay for domains we can't register.
      purchasesOff: env.REGISTRAR_PROVIDER === "dynadot" && env.DYNADOT_ENV === "production" && env.DYNADOT_ALLOW_PURCHASES !== "yes",
    },
    // Pricing policy (optional): retail = cost × fx × (1 + markup), rounded up. Applied at startup and from the admin Pricing screen.
    pricing: { fx: Number(env.PRICING_FX_NGN_PER_USD) || 0, markupPct: env.PRICING_MARKUP_PCT === undefined ? null : Number(env.PRICING_MARKUP_PCT), roundTo: int(env.PRICING_ROUND_TO_NGN, 100) },
    // Email provider (lib/email-send.js): Mailgun or Resend; MAIL_PROVIDER picks one when both are set.
    // Cloudflare: cache purge after deploys (scripts) and customers' own domains for Site Builder sites (lib/custom-domains.js).
    cloudflare: { zoneId: env.CF_ZONE_ID || "", apiToken: env.CF_API_TOKEN || "", sitesTarget: env.SITES_CNAME_TARGET || "" },
    mail: {
      provider: (env.MAIL_PROVIDER || "").toLowerCase(),
      resendApiKey: env.RESEND_API_KEY || "",
      mailgun: { apiKey: env.MAILGUN_API_KEY || "", domain: env.MAILGUN_DOMAIN || "", region: (env.MAILGUN_REGION || "us").toLowerCase() },
      from: env.MAIL_FROM || "Royalman Cloud <info@royalmancloud.com>", staffAddress: env.STAFF_EMAIL || "",
      // contactAddress is the public one customers see (invoices, Reply-To).
      contactAddress: env.CONTACT_EMAIL || "info@royalmancloud.com",
    },

    // The dashboard can never switch live order execution on; this only mirrors the env flag.
    forexExecutionEnabled: bool(env.FOREX_EXECUTION_ENABLED, false),

    // Admin dashboard on the internet: the tunnel already sends *.<APPS_BASE_DOMAIN> to the app router, which hands
    // admin.<APPS_BASE_DOMAIN> (or ADMIN_HOST) to the dashboard on DASHBOARD_PORT. ADMIN_HOST="" keeps it on this PC only.
    dashboardPort: int(env.DASHBOARD_PORT, 3000),
    adminHost: (env.ADMIN_HOST !== undefined ? env.ADMIN_HOST : env.APPS_BASE_DOMAIN ? `admin.${env.APPS_BASE_DOMAIN}` : "").trim().toLowerCase(),

    ...overrides,
  };
  if (cfg.adminHost) {
    const origin = `https://${cfg.adminHost}`;
    if (!cfg.dashboardUrl) cfg.dashboardUrl = origin;
    // An empty list means "no origin check"; a set list must include the public dashboard or its sign-in is refused.
    if (cfg.allowedOrigins.length && !cfg.allowedOrigins.includes(origin)) cfg.allowedOrigins = [...cfg.allowedOrigins, origin];
  }
  if (!cfg.adminMfaRequired && !["127.0.0.1", "localhost", "::1"].includes(cfg.host)) {
    throw new Error("ADMIN_MFA_REQUIRED=false is only allowed when HOST is 127.0.0.1 (admin dashboard not on the internet)");
  }
  if (cfg.env === "production") {
    if (!cfg.databaseUrl) throw new Error("DATABASE_URL is required in production");
    if (cfg.demo) throw new Error("DEMO_MODE must be off in production");
  }
  return cfg;
}
