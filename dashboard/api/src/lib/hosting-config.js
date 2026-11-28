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
    const names = [s.domain, ...(s.aliases ?? [])];
    names.forEach((n) => must(isDomain(n), "domain"));
    const root = docroot(user, s.domain);
    return `server {
  listen 127.0.0.1:${NGINX_PORT};
  server_name ${names.join(" ")};
  root ${root};
  index index.php index.html index.htm;
  client_max_body_size 64m;
  access_log ${p.logs}/${s.domain}.access.log;
  error_log ${p.logs}/${s.domain}.error.log warn;
${suspended ? "  return 503;\n" : ""}  location ~ /\\.(?!well-known) { deny all; }
  location / { try_files $uri $uri/ /index.php?$args; }
  location ~ ^/(wp-login|xmlrpc)\\.php$ {
    limit_req zone=royalman_login burst=5 nodelay;
    ${php}
  }
  location ~ \\.php$ {
    ${php}
  }
}
`;
  }).join("\n");
}

// The page a new site shows until the customer uploads their own.
export const welcomePage = (domain) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${domain} — coming soon</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;text-align:center;padding:20px;background:#0b1d51;color:#fff">
<div><h1>${domain}</h1><p>This website is being set up. Check back soon.</p><p style="opacity:.7;font-size:14px">Hosted by Royalman Cloud</p></div></body></html>
`;
