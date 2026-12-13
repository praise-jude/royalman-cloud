// Host-based router for native apps: <app>.<APPS_BASE_DOMAIN> (or an app's own domain) → the app's live local port.
// The Cloudflare tunnel sends *.<base domain> here. Unknown hosts, drafts and stopped apps get a 404 — the router
// never forwards to anything that isn't a deployed app. WebSocket upgrades are passed through.
// admin.<base domain> (cfg.adminHost) goes to the admin dashboard — but only while admin authenticator codes are
// required (ADMIN_MFA_REQUIRED, the default). With codes off the dashboard stays reachable from this PC alone.
import http from "node:http";
import net from "node:net";
import { createStatusPage } from "./status-page.js";
import { createSiteHost } from "./site-host.js";

// Never served by an app, whatever its id: the storefront, the admin dashboard and the deploy status page.
const RESERVED = new Set(["www", "cloud", "admin", "api", "mail", "status"]);

export function createRouter(cfg, { db, runtime, log, mailer }) {
  let hosts = new Map(); // host → app id
  let hosting = new Set(); // web hosting sites (docs/HOSTING.md) → nginx on 127.0.0.1:<hostingPort>
  const statusHost = cfg.appsBaseDomain ? `status.${cfg.appsBaseDomain}` : null;
  const status = createStatusPage(cfg, { db, runtime });
  const sites = createSiteHost(cfg, { db, mailer, log }); // Site Builder websites for hosts that are not apps
  async function refresh() {
    const { rows } = await db.query("SELECT id, domain FROM apps WHERE status NOT IN ('draft','stopped')");
    const next = new Map();
    for (const a of rows) if (cfg.appsBaseDomain && !RESERVED.has(a.id)) next.set(`${a.id}.${cfg.appsBaseDomain}`, a.id);
    // Set second: an address given to an app wins over another app's automatic <id>.<base domain> one.
    for (const a of rows) if (a.domain) next.set(a.domain.toLowerCase(), a.id);
    hosts = next;
    const { rows: hs } = await db.query("SELECT unnest(array_prepend(h.domain, h.aliases)) AS domain FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id WHERE h.status = 'active' AND s.status IN ('active', 'suspended')").catch(() => ({ rows: [] }));
    // Preview links of a branch (deploy from GitHub), once nginx has them.
    const { rows: pv } = await db.query("SELECT p.host AS domain FROM hosting_previews p JOIN hosting_sites h ON h.id = p.site_id JOIN hosting_services s ON s.id = h.service_id WHERE p.deployed_at IS NOT NULL AND s.status = 'active'").catch(() => ({ rows: [] }));
    hosting = new Set([...hs, ...pv].filter((r) => typeof r.domain === "string").map((r) => r.domain.toLowerCase()).filter((d) => !hosts.has(d)));
  }
  const target = (req) => {
    const host = String(req.headers.host || "").split(":")[0].toLowerCase();
    if (cfg.adminHost && host === cfg.adminHost) return { host, admin: true, port: cfg.adminMfaRequired ? cfg.dashboardPort : null };
    const id = hosts.get(host);
    if (!id && hosting.has(host)) return { host, id: `hosting:${host}`, port: cfg.hostingPort || 8200 };
    return { host, id, port: id ? runtime.portOf(id) : null };
  };
  const page = (res, code, text) => { res.writeHead(code, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }); res.end(text); };

  const server = http.createServer((req, res) => {
    const t = target(req);
    if (t.host === statusHost) return status(req, res);
    if (t.admin && !t.port) return page(res, 403, "The admin dashboard is only available on the server PC while admin authenticator codes are off (ADMIN_MFA_REQUIRED=false). Turn them on to use it from anywhere.");
    if (!t.id && !t.admin) {
      return sites(req, res, t.host).then((done) => { if (!done) page(res, 404, `No application is deployed at ${t.host}.`); })
        .catch((e) => { log?.warn({ err: e.message }, "site failed"); if (!res.headersSent) page(res, 500, "Something went wrong. Please try again."); });
    }
    if (!t.port) return page(res, 503, `${t.host} is stopped or starting. Try again in a minute.`);
    const headers = { ...req.headers, "x-forwarded-host": t.host, "x-forwarded-proto": req.headers["x-forwarded-proto"] || "https" };
    // agent: false → a fresh local connection per request, so an app closing an idle keep-alive socket can't cause a 502.
    const up = http.request({ host: "127.0.0.1", port: t.port, method: req.method, path: req.url, headers, agent: false }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on("error", () => { if (!res.headersSent) page(res, 502, `${t.host} is not answering. It restarts automatically; try again shortly.`); else res.destroy(); });
    req.pipe(up);
  });
  server.on("upgrade", (req, socket, head) => {
    const t = target(req);
    if (!t.port) return socket.destroy();
    const up = net.connect(t.port, "127.0.0.1", () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
      if (head?.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });

  let timer = null;
  return {
    address: () => server.address(),
    refresh,
    async listen() {
      await refresh();
      timer = setInterval(() => refresh().catch(() => {}), 10_000);
      await new Promise((resolve, reject) => server.once("error", reject).listen(cfg.routerPort, "127.0.0.1", resolve));
      log?.warn(`app router on 127.0.0.1:${cfg.routerPort} for *.${cfg.appsBaseDomain || "(no base domain)"}`);
    },
    close() { clearInterval(timer); server.close(); },
  };
}
