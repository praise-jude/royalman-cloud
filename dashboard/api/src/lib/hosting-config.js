// Web hosting (docs/HOSTING.md): validation and the config files for one hosting account. Pure functions only —
// scripts/linux/hostctl.mjs (running as root) writes these files; the API never touches the system directly.
// Everything that ends up in a file or a command is checked against a strict pattern first.

export const HOSTING_ROOT = "/srv/hosting";
export const NGINX_PORT = 8200;

export const isAccount = (u) => typeof u === "string" && /^h[a-z0-9]{6}$/.test(u);
export const isDomain = (d) => typeof d === "string" && d.length <= 200 && /^(?=.{4,200}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d);
export const isDbName = (n) => typeof n === "string" && /^[a-z][a-z0-9_]{0,15}$/.test(n);
export const isStamp = (s) => typeof s === "string" && /^\d{8}-\d{6}$/.test(s);
export const BACKUP_KINDS = ["daily", "weekly", "manual", "safety"];
export const isBackupFile = (f) => typeof f === "string" && /^\d{8}-\d{6}-(daily|weekly|manual|safety)\.tar\.gz$/.test(f);
// WordPress install inputs (they go to wp-cli as single arguments, never through a shell — still kept plain).
export const isWpTitle = (t) => typeof t === "string" && /^[^\x00-\x1f\x7f]{1,80}$/.test(t) && !t.startsWith("-");
export const isWpUser = (u) => typeof u === "string" && /^[a-z][a-z0-9_]{2,29}$/.test(u);
export const isEmail = (e) => typeof e === "string" && e.length <= 200 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/.test(e);
// Deploy from GitHub: owner/name, a branch, an optional folder inside the repo, a read-only token.
export const isGitRepo = (r) => typeof r === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/.test(r) && !r.endsWith(".git") && !r.includes("..");
export const isGitBranch = (b) => typeof b === "string" && /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,99}$/.test(b) && !b.includes("..") && !b.endsWith("/") && !b.endsWith(".lock") && !b.includes("//");
export const isGitDir = (d) => d === "" || (typeof d === "string" && /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}(\/[A-Za-z0-9_][A-Za-z0-9._-]{0,63}){0,4}$/.test(d) && !d.split("/").some((s) => s === "." || s === ".." || s === ".git"));
export const isGitToken = (t) => typeof t === "string" && /^[A-Za-z0-9_]{20,255}$/.test(t);
export const isGitSha = (s) => typeof s === "string" && /^[0-9a-f]{40}$/.test(s);
export const GIT_MAX_MB = 1024; // a deploy bigger than this is refused (the plan's disk is shared with backups)
// Builds, apps and previews (deploy from GitHub — scripts/linux/hostbuild.mjs detects what to run). Commands are the
// customer's own and run as the customer, in a sandbox, through /bin/sh; they are kept to one plain line here.
export const isCmd = (c) => c === "" || (typeof c === "string" && c.length <= 500 && !/[\x00-\x1f\x7f]/.test(c));
export const RESERVED_ENV = new Set(["PATH", "HOME", "PORT", "HOST", "USER", "SHELL", "PWD", "LOGNAME", "IFS"]);
export const isEnvKey = (k) => typeof k === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k) && !RESERVED_ENV.has(k.toUpperCase()) && !/^(LD_|SYSTEMD_|APP_|BASH_)/i.test(k);
export const isEnvValue = (v) => typeof v === "string" && v.length <= 8192 && !/[\x00\r\n]/.test(v);
export const ENV_MAX = 100; // secret keys per website
export const isEnv = (env) => env != null && typeof env === "object" && !Array.isArray(env) && Object.keys(env).length <= ENV_MAX && Object.entries(env).every(([k, v]) => isEnvKey(k) && isEnvValue(v));
export const isRelease = (r) => typeof r === "string" && /^\d{8}-\d{6}-[0-9a-f]{7}$/.test(r);
export const isPreviewSlug = (s) => typeof s === "string" && /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/.test(s);
export const GIT_MODES = ["auto", "static", "app"];
export const RUNTIMES = ["static", "node", "python"];
export const APP_PORTS = { min: 21000, max: 29999 };
export const isAppPort = (p) => Number.isInteger(p) && p >= APP_PORTS.min && p <= APP_PORTS.max;
// Uptime check (lib/hosting-uptime.js): nginx answers this itself, so it measures our side, not the customer's code.
export const UPTIME_PATH = "/__royalman_up";
export const CDN_TTLS = [60, 600, 3600, 86400]; // global CDN: how long Cloudflare keeps a page (lib/cdn.js)
export const KEEP_RELEASES = 3; // the live version and the two before it, for one-click rollback
export const RELEASE_MAX_MB = 2048; // a built app with its node_modules
export const PREVIEWS_MAX = 5; // preview links per website (one per branch)
export const siteDir = (user, domain) => { must(isDomain(domain), "domain"); return `${paths(user).sites}/${domain}`; };
export const releasesDir = (user, domain) => `${siteDir(user, domain)}/.releases`;
export const previewDir = (user, domain, slug) => { must(isPreviewSlug(slug), "preview"); return `${siteDir(user, domain)}/.previews/${slug}`; };
export const appUnit = (user, port) => { must(isAccount(user), "account"); must(isAppPort(port), "port"); return `hostapp-${user}-${port}`; };
// Server folders a build or app never needs: other apps, the platform's own code and data, backups, app settings.
export const SANDBOX_HIDE = "-/opt -/srv/royalman -/var/lib/royalman -/srv/hosting-backups -/var/backups -/etc/royalman";
export const appFiles = (unit) => ({ unit: `/etc/systemd/system/${unit}.service`, env: `/etc/royalman/hostapps/${unit}.env` });

// The app's settings, in systemd's EnvironmentFile format, root-owned (systemd reads it as root, so it must never be
// a file the customer can swap). The customer's keys come first; ours last, so they always win.
const sdQuote = (v) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
export function appEnvText(user, { dir, start, port, runtime }, env = {}) {
  must(isAppPort(port), "port"); must(isCmd(start) && start, "start command"); must(isEnv(env), "settings");
  must(typeof dir === "string" && dir.startsWith(`${paths(user).sites}/`) && !dir.includes(".."), "folder");
  return ["# Royalman hosting app (generated — do not edit)", `NODE_ENV="production"`, ...(runtime === "python" ? [`PYTHONUNBUFFERED="1"`] : []),
    ...Object.entries(env).map(([k, v]) => `${k}=${sdQuote(v)}`),
    `HOME=${sdQuote(paths(user).tmp)}`, `PATH="/usr/local/bin:/usr/bin:/bin"`, `PORT="${port}"`, `HOST="127.0.0.1"`, `APP_DIR=${sdQuote(dir)}`, `APP_START=${sdQuote(start)}`, ""].join("\n");
}
// One service per app, as the customer, with the plan's memory and CPU, restarted if it stops. Output → the journal
// (the customer reads it in the panel's logs). $$ is a literal $ for systemd.
export function appUnitText(user, { domain, port }, limits) {
  const unit = appUnit(user, port);
  must(isDomain(domain), "domain");
  return `# Royalman hosting app ${domain} (generated — do not edit)
[Unit]
Description=Royalman hosting app ${domain} (${user})
After=network.target
StartLimitIntervalSec=300
StartLimitBurst=10

[Service]
User=${user}
Group=hostsftp
EnvironmentFile=${appFiles(unit).env}
ExecStart=/bin/sh -c 'cd -- "$$APP_DIR" || exit 1; PATH="$$APP_DIR/node_modules/.bin:$$APP_DIR/.venv/bin:$$PATH"; export PATH; exec 2>&1; eval "$$APP_START"'
Restart=always
RestartSec=3
TimeoutStopSec=15
MemoryMax=${limits.ramMb}M
MemoryHigh=${Math.floor(limits.ramMb * 0.9)}M
CPUQuota=${limits.cpuPct}%
TasksMax=256
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true
InaccessiblePaths=${SANDBOX_HIDE}

[Install]
WantedBy=multi-user.target
`;
}

export const newAccountName =(rand = Math.random) => "h" + Array.from({ length: 6 }, () => "abcdefghjkmnpqrstuvwxyz23456789"[Math.floor(rand() * 31)]).join("");

function must(ok, what) { if (!ok) throw new Error(`invalid ${what}`); }

// Plan → limits. PHP workers scale with memory (about 96 MB each, at least 2).
export function limitsFor(plan) {
  const ramMb = Math.max(256, Math.min(8192, Math.round(Number(plan.ram_mb) || 512)));
  const cpu = Math.max(0.25, Math.min(4, Number(plan.cpu) || 0.5));
  return { ramMb, cpuPct: Math.round(cpu * 100), workers: Math.max(2, Math.floor(ramMb / 96)), storageGb: Number(plan.storage_gb) || 10, sites: Number(plan.sites) || 1 };
}

export const paths = (user) => {
  must(isAccount(user), "account");
  const home = `${HOSTING_ROOT}/${user}`;
  return { home, sites: `${home}/sites`, logs: `${home}/logs`, tmp: `${home}/tmp`, backups: `${home}/backups`, sock: `/run/php-fpm/${user}.sock`,
    pool: `/etc/php-fpm.d/accounts/${user}.conf`, unitDrop: `/etc/systemd/system/php-fpm@${user}.service.d/limits.conf`, nginx: `/etc/nginx/hosting.d/${user}.conf` };
};
// Server backups live outside the account (root-owned, readable by the API for downloads), so nothing a customer
// uploads can tamper with them. <stamp>-<kind>.tar.gz holds sites/ and databases/<db>.sql.
export const BACKUP_ROOT = "/srv/hosting-backups";
export const backupDir = (user) => { must(isAccount(user), "account"); return `${BACKUP_ROOT}/${user}`; };
// Plan text → how many backups to keep: "Weekly" keeps 4 weekly; "Daily · 7 days kept" keeps 7 daily (and 4 weekly).
export function backupPolicy(planBackups = "") {
  const daily = /daily/i.test(planBackups);
  const days = Number(/(\d+)\s*days?/i.exec(planBackups)?.[1]) || 7;
  return { everyDays: daily ? 1 : 7, keep: { daily: daily ? Math.min(30, days) : 0, weekly: 4, manual: 3, safety: 1 } };
}
export const docroot = (user, domain) => { must(isDomain(domain), "domain"); return `${paths(user).sites}/${domain}/public_html`; };

// One PHP-FPM master per account (php-fpm@<user>.service), running as the account, locked to its home.
export function phpPool(user, limits) {
  const p = paths(user);
  return `; Royalman hosting account ${user} (generated — do not edit)
[global]
pid = /run/php-fpm/${user}.pid
error_log = ${p.logs}/php-fpm.log
daemonize = no

[${user}]
user = ${user}
group = hostsftp
listen = ${p.sock}
listen.owner = nginx
listen.group = nginx
listen.mode = 0660
pm = ondemand
pm.max_children = ${limits.workers}
pm.process_idle_timeout = 30s
pm.max_requests = 500
request_terminate_timeout = 120s
php_admin_value[open_basedir] = ${p.home}/:/usr/share/pear/:/usr/share/php/
php_admin_value[upload_tmp_dir] = ${p.tmp}
php_admin_value[session.save_path] = ${p.tmp}
php_admin_value[sys_temp_dir] = ${p.tmp}
php_admin_value[error_log] = ${p.logs}/php-error.log
php_admin_value[memory_limit] = ${Math.min(512, Math.max(128, Math.floor(limits.ramMb / 2)))}M
php_admin_value[upload_max_filesize] = 64M
php_admin_value[post_max_size] = 64M
php_admin_value[max_execution_time] = 120
php_admin_value[disable_functions] = exec,passthru,shell_exec,system,proc_open,popen,pcntl_exec,dl,putenv
php_admin_flag[allow_url_include] = off
php_admin_flag[expose_php] = off
`;
}

// systemd limits for the account's PHP: memory and CPU from the plan, no new privileges.
export function unitLimits(limits) {
  return `[Service]
MemoryMax=${limits.ramMb}M
MemoryHigh=${Math.floor(limits.ramMb * 0.9)}M
CPUQuota=${limits.cpuPct}%
TasksMax=${limits.workers * 4 + 16}
NoNewPrivileges=true
`;
}

// Shared nginx limits (included at http level, before the accounts' files). Bots hammer WordPress logins and
// xmlrpc all day; each visitor IP (the router passes the real one from Cloudflare) gets 10 tries a minute.
export const NGINX_LIMITS = { file: "/etc/nginx/hosting.d/00-royalman-limits.conf", text: `# Royalman hosting (generated — do not edit)
limit_req_zone $binary_remote_addr zone=royalman_login:10m rate=10r/m;
limit_req_status 429;
map $http_upgrade $royalman_connection { default upgrade; '' ''; }
` };

// nginx: every site of the account. Requests come only from the app router on localhost (Cloudflare in front).
export function nginxSites(user, sites, { suspended = false } = {}) {
  const p = paths(user);
  const php = `try_files $uri =404;
    include fastcgi_params;
    fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
    fastcgi_param HTTPS on;
    fastcgi_pass unix:${p.sock};
    fastcgi_read_timeout 120s;`;
  return `# Royalman hosting account ${user} (generated — do not edit)\n` + sites.map((s) => {
    must(isDomain(s.domain), "domain");
    // An old free address (after "Change your free address") sends visitors on to the new one with a 301, so links
    // already shared still work and Google keeps one copy of the website. Other second names serve the site itself.
    const moved = (s.moved ?? []).filter((m) => m !== s.domain && (s.aliases ?? []).includes(m));
    const names = [s.domain, ...(s.aliases ?? []).filter((a) => !moved.includes(a))];
    names.forEach((n) => must(isDomain(n), "domain"));
    moved.forEach((n) => must(isDomain(n), "domain"));
    const tail = (moved.length ? `server {
  listen 127.0.0.1:${NGINX_PORT};
  server_name ${moved.join(" ")};
  access_log off;
  return 301 https://${s.domain}$request_uri;
}
` : "") + previewServers(user, s);
    const root = docroot(user, s.domain);
    // Website Doctor repairs (lib/doctor/repairs.js): security headers, and private files blocked by name.
    const sec = s.headers ? SECURITY_HEADERS : "";
    const head = `server {
  listen 127.0.0.1:${NGINX_PORT};
  server_name ${names.join(" ")};
  client_max_body_size 64m;
  access_log ${p.logs}/${s.domain}.access.log;
  error_log ${p.logs}/${s.domain}.error.log warn;
${suspended ? "  return 503;\n" : ""}  location = ${UPTIME_PATH} { access_log off; return 204; }
  location ~ /\\.(?!well-known) { deny all; }
${s.blockSensitive ? BLOCK_SENSITIVE : ""}${sec ? `  ${sec}\n` : ""}`;
    // A Node or Python app from GitHub: everything goes to its process (WebSockets too).
    if (s.proxy != null) {
      must(isAppPort(s.proxy), "port");
      return `${head}  location ^~ /.well-known/pki-validation/ { root ${root}; try_files $uri =404; }
  location / {
    proxy_pass http://127.0.0.1:${s.proxy};
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $royalman_connection;
    proxy_read_timeout 120s;${sec ? `\n    ${sec}` : ""}
  }
}
${tail}`;
    }
    // A built site (React, Vue…): routes the app handles itself fall back to index.html.
    let front = s.spa ? "try_files $uri $uri.html $uri/ /index.html =404;" : "try_files $uri $uri/ /index.php?$args;";
    // Global CDN on (lib/cdn.js): Cloudflare keeps the site's plain pages for the chosen time. Only here — a page PHP
    // makes (WordPress, a shop) is handled in the .php location and never gets it.
    if (s.cdn != null) { must(CDN_TTLS.includes(s.cdn), "cache time"); front += ` add_header Cloudflare-CDN-Cache-Control "max-age=${s.cdn}";${sec ? ` ${sec}` : ""}`; }
    return `${head}  root ${root};
  index index.php index.html index.htm;
${staticCache(sec)}  location / { ${front} }
  location ~ ^/(wp-login|xmlrpc)\\.php$ {
    limit_req zone=royalman_login burst=5 nodelay;
    ${php}
  }
  location ~ \\.php$ {
    ${php}
  }
}
${tail}`;
  }).join("\n");
}

// Files Cloudflare may keep at its edge, near the visitor. Names with a build hash (main.3f9a1c2b.js, /_next/static/)
// never change, so they are kept a year; other files 5 minutes, so an update shows up quickly.
const ASSET = "css|js|mjs|map|woff2?|ttf|otf|eot|svg|png|jpe?g|gif|webp|avif|ico|mp4|webm|mp3|pdf";
// A location with its own add_header drops the server's, so the security headers are repeated in each.
const staticCache = (sec = "") => `  location ^~ /_next/static/ { try_files $uri =404; add_header Cache-Control "public, max-age=31536000, immutable";${sec ? ` ${sec}` : ""} }
  location ~* "[.-](?=[a-z_-]*[0-9])[a-z0-9_-]{8,}\\.(?:css|js|mjs|woff2?)$" { try_files $uri =404; add_header Cache-Control "public, max-age=31536000, immutable";${sec ? ` ${sec}` : ""} }
  location ~* \\.(?:${ASSET})$ { try_files $uri =404; add_header Cache-Control "public, max-age=300";${sec ? ` ${sec}` : ""} }
`;
// Headers that make browsers block clickjacking, content sniffing and HTTP downgrades (no CSP: it can break sites).
export const SECURITY_HEADERS = 'add_header Strict-Transport-Security "max-age=31536000" always; add_header X-Content-Type-Options "nosniff" always; add_header X-Frame-Options "SAMEORIGIN" always; add_header Referrer-Policy "strict-origin-when-cross-origin" always; add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;';
// Private files that should never be downloadable from a website folder.
export const BLOCK_SENSITIVE = `  location ~* "(\\.(env|sql|bak|old|orig|save|swp|ini|log|sh)|~|/(backup|dump|db|database)[^/]*\\.(zip|tar|gz|tgz|7z|rar))$" { return 404; }
`;

// Preview links: one static copy per branch at <branch>--<key>.<base>, never indexed, no PHP.
function previewServers(user, s) {
  return (s.previews ?? []).map((pv) => {
    must(isDomain(pv.host), "domain");
    return `server {
  listen 127.0.0.1:${NGINX_PORT};
  server_name ${pv.host};
  root ${previewDir(user, s.domain, pv.slug)};
  index index.html index.htm;
  access_log off;
  add_header X-Robots-Tag "noindex, nofollow" always;
  location ~ /\\.(?!well-known) { deny all; }
  location ~ \\.php$ { return 404; }
  location / { try_files $uri $uri.html $uri/ /index.html =404; }
}
`;
  }).join("");
}

// The page a new site shows until the customer uploads their own.
export const welcomePage = (domain) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${domain} — coming soon</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;text-align:center;padding:20px;background:#0b1d51;color:#fff">
<div><h1>${domain}</h1><p>This website is being set up. Check back soon.</p><p style="opacity:.7;font-size:14px">Hosted by Royalman Cloud</p></div></body></html>
`;

// ---------------------------------------------------------------------------------------------------------------
// Admin → Variables: the settings of the owner's own apps (like Railway's Variables tab). Each app runs as a systemd
// service that reads one settings file (EnvironmentFile=…). Reading and changing that file needs root, so the API asks
// scripts/linux/hostctl.mjs (actions owner_env_get / owner_env_set); this part is shared by both (it lives here because
// the deploy copies this file, and scripts/linux, to the root helper).
// Secret values (keys, tokens, passwords) never leave the server: the screen shows that they are set and lets the owner
// replace them, but never shows them.

// Only these apps and these files. [shown name, systemd unit, settings file]
// `health` is the address that must answer after a restart; `deploy` (Forex AI only, scripts/linux/forex-deploy.mjs)
// is where its versions live, for Admin → My apps → Deployments.
export const OWNER_APPS = {
  "forex-ai": { name: "Forex AI", unit: "forex-ai", file: "/srv/forex-ai/.env.base", health: "http://127.0.0.1:3400/",
    deploy: { repo: "/srv/forex-ai/repo.git", branch: "main", releases: "/srv/forex-ai/releases", current: "/srv/forex-ai/current",
      state: "/var/lib/royalman/forex-deploy.json", force: "/var/lib/royalman/forex-deploy.force", unit: "forex-deploy.service" },
    // Drizzle database updates (drizzle/*.sql + meta/_journal.json in the live version), run by hand from My apps.
    db: { name: "app_forexai", role: "forexai", dir: "drizzle", backups: "/var/backups/forex-ai", waiting: "/var/lib/royalman/forex-db-waiting" } },
  wealthora: { name: "Wealthora", unit: "wealthora", file: "/opt/wealthora/app/.env.production.local", buildTime: true, health: "http://127.0.0.1:3200/" },
  "royal-chat": { name: "Royal Chat", unit: "royal-chat", file: "/opt/royal-chat/.env" },
};
export const isReleaseName = (r) => typeof r === "string" && /^\d{14}-[0-9a-f]{7}$/.test(r);
// Metrics written by scripts/linux/app-metrics.mjs (run by maintenance every 2 minutes), read by the API.
export const APP_METRICS_FILE = "/var/lib/royalman/app-metrics.json";
export const isOwnerApp = (a) => typeof a === "string" && Object.hasOwn(OWNER_APPS, a);

// Set by the server itself; changing them would only break the app.
export const LOCKED_KEYS = new Set(["PORT", "HOSTNAME", "HOST", "NODE_ENV", "PATH", "HOME", "USER", "SHELL"]);
export const isVarKey = (k) => typeof k === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k) && !LOCKED_KEYS.has(k.toUpperCase()) && !/^(LD_|SYSTEMD_|BASH_)/i.test(k);
export const isVarValue = (v) => typeof v === "string" && v.length <= 8192 && !/[\x00\r\n]/.test(v);
export const isSecretKey = (k) => /KEY|SECRET|TOKEN|PASS|PRIVATE|CRED|DSN|DATABASE_URL|WEBHOOK|SESSION|COOKIE|AUTH/i.test(k);
export const MAX_CHANGES = 50;

const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;
function decode(raw) {
  const v = raw.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1).replace(/\\(["\\])/g, "$1");
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1);
  return v;
}
// Plain when safe, otherwise double-quoted (systemd and dotenv both read that form).
export const encode = (v) => /^[A-Za-z0-9_\-.,:/@+%]*$/.test(v) ? v : `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

// Every setting in the file, in file order (when a name appears twice the last one counts, as in systemd).
export function readVars(text) {
  const out = new Map();
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = LINE.exec(line);
    if (m) out.set(m[1], decode(m[2]));
  }
  return [...out].map(([key, value]) => ({ key, value }));
}

// What the screen may see: secret values replaced by "set" / "empty".
export const publicVars = (text) => readVars(text).map(({ key, value }) => isSecretKey(key)
  ? { key, secret: true, set: value !== "", locked: LOCKED_KEYS.has(key.toUpperCase()) }
  : { key, value, secret: false, locked: LOCKED_KEYS.has(key.toUpperCase()) });

export function checkChanges(changes) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) throw new Error("invalid changes");
  const entries = Object.entries(changes);
  if (entries.length > MAX_CHANGES) throw new Error(`at most ${MAX_CHANGES} changes at a time`);
  for (const [k, v] of entries) {
    if (typeof k === "string" && LOCKED_KEYS.has(k.toUpperCase())) throw new Error(`${k} is set by the server and can't be changed here`);
    if (!isVarKey(k)) throw new Error(`"${String(k).slice(0, 64)}" can't be used as a name`);
    if (v !== null && !isVarValue(v)) throw new Error(`the value of ${k} is too long or has a line break`);
  }
  return entries;
}

// Applies { NAME: "value" | null (remove) } to the file text, keeping comments, order and everything else as it was.
// Returns the new text and which names really changed.
export function applyChanges(text, changes) {
  const entries = checkChanges(changes);
  const want = new Map(entries), before = new Map(readVars(text).map((v) => [v.key, v.value]));
  const changed = entries.filter(([k, v]) => (v === null ? before.has(k) : before.get(k) !== v)).map(([k]) => k);
  const lines = String(text ?? "").split("\n");
  const seen = new Set(), out = [];
  for (const line of lines) {
    const m = LINE.exec(line);
    if (!m || !want.has(m[1])) { out.push(line); continue; }
    const v = want.get(m[1]);
    if (v === null || seen.has(m[1])) continue; // removed, or a second copy of a changed name
    seen.add(m[1]);
    out.push(`${m[1]}=${encode(v)}`);
  }
  const added = entries.filter(([k, v]) => v !== null && !seen.has(k));
  if (added.length) {
    while (out.length && out[out.length - 1] === "") out.pop();
    for (const [k, v] of added) out.push(`${k}=${encode(v)}`);
    out.push("");
  }
  return { text: out.join("\n"), changed };
}
