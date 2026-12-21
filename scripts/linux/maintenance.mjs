// Maintenance & self-repair for the Linux VPS — the counterpart of scripts/windows/maintenance.mjs.
// Run as root every 2 minutes by royalman-maintenance.timer (installed by server-setup.sh). A full check runs every
// 10 minutes, or within 2 minutes when an admin presses "Run now" in the dashboard (Maintenance screen).
// Checks the services, start-at-boot, database, website, admin dashboard, tunnel, memory, disk, logs, backups, security
// updates, firewall and alerts; repairs what the admin allows (auto-fix) and reports to the API. Problems that appear,
// and problems that clear, are sent to Telegram. Frozen services are checked on every 2-minute run.
import fs from "node:fs";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { sampleApps } from "./app-metrics.mjs";

const API_DIR = "/srv/royalman/app/dashboard/api";
const STATE = "/var/lib/royalman/maintenance.json";
const FULL_EVERY_MS = 10 * 60 * 1000;
const env = Object.fromEntries(fs.readFileSync(`${API_DIR}/.env.production`, "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const base = `http://127.0.0.1:${env.PORT || 8080}/api/internal`;
const headers = { "content-type": "application/json", "x-internal-token": env.INTERNAL_TOKEN || "" };
const PG_SERVICE = fs.existsSync("/usr/pgsql-16/bin") ? "postgresql-16" : "postgresql";
const PG_BIN = fs.existsSync("/usr/pgsql-16/bin") ? "/usr/pgsql-16/bin" : "/usr/lib/postgresql/16/bin";
// The owner's other apps on this server are watched the same way once their service exists: Forex AI (moved from
// Railway 2026-12-03, /srv/forex-ai), Wealthora (/opt/wealthora) and the Royal VPN agent.
// Royal Inventra moved from Vercel 2026-12-06 (/opt/inventra, :3500).
const OWNER_APPS = ["forex-ai", "wealthora", "inventra", "royal-vpn-agent"].filter((u) => fs.existsSync(`/etc/systemd/system/${u}.service`));
const SERVICES = ["royalman-api", "royalman-storefront", "royalman-dashboard", "royalman-tunnel", ...OWNER_APPS];
// Admin → My apps → Metrics: one CPU / memory / restarts reading per app on every run (scripts/linux/app-metrics.mjs).
if (fs.existsSync("/var/lib/royalman")) { try { sampleApps(); } catch (e) { console.error("app metrics:", e.message); } }

const sh = (cmd, args) => { try { return { ok: true, out: execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 }).trim() }; } catch (e) { return { ok: false, out: String(e.stdout || e.stderr || e.message).trim() }; } };
const unitActive = (u) => sh("systemctl", ["is-active", u]).out === "active";
const unitEnabled = (u) => sh("systemctl", ["is-enabled", u]).out === "enabled";
const exists = (u) => sh("systemctl", ["cat", u]).ok;
// Royal Chat's call relay (coturn) runs on this server: calls and lives go through it when two phones can't reach each
// other directly, so these ports are meant to be open. Only when coturn is installed; it asks for a secret to be used.
const RELAY_PORTS = exists("coturn") ? ["3478/tcp", "3478/udp", "49160-49400/udp"] : [];
// One port as `ss` lists it (e.g. "49201/udp"): is it the relay's? Covers single ports and the relay's range.
const isRelayPort = (port) => RELAY_PORTS.some((r) => {
  const [range, proto] = r.split("/");
  const [from, to = from] = range.split("-").map(Number);
  const [number, p] = port.split("/");
  return p === proto && Number(number) >= from && Number(number) <= to;
});
const now = () => new Date().toISOString();
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { return {}; } };

let settings;
try { settings = await (await fetch(`${base}/maintenance-settings`, { headers, signal: AbortSignal.timeout(10000) })).json(); }
catch { settings = { autoFix: {} }; } // API down: still check and repair, just can't read the switches
const state = readState();
const auto = (k) => settings.autoFix?.[k] !== false; // on unless the admin switched it off
const checks = [], repairs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const answers = async (url) => { try { return (await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000) })).status < 500; } catch { return false; } };
const telegram = (text) => env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ? fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
  method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(10000),
  body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text }),
}).catch(() => {}) : null;

// Frozen services (every run): a unit can be "active" yet hang. Each must answer on its own port; one that fails twice
// in a row, 10 s apart, is restarted. Takes a few milliseconds when everything is healthy.
const PROBES = [
  ["royalman-api", `http://127.0.0.1:${env.PORT || 8080}/api/health`, "admin API"],
  ["royalman-api", `http://127.0.0.1:${env.PORTAL_PORT || 8090}/api/health`, "customer API"],
  ["royalman-storefront", "http://127.0.0.1:3100/", "shop website"],
  ["royalman-dashboard", "http://127.0.0.1:3000/", "admin control center"],
  ["wealthora", "http://127.0.0.1:3200/", "Wealthora website"],
  ["forex-ai", "http://127.0.0.1:3400/", "Forex AI"],
  ["inventra", "http://127.0.0.1:3500/login", "Royal Inventra website"],
];
const frozen = [];
for (const [unit, url, label] of PROBES) {
  if (!exists(unit) || !unitActive(unit) || frozen.some((f) => f.unit === unit)) continue;
  if (await answers(url)) continue;
  await sleep(10000);
  if (!(await answers(url))) frozen.push({ unit, label });
}
const quickFixes = [];
for (const f of frozen) {
  if (!auto("frozen")) continue;
  const r = sh("systemctl", ["restart", f.unit]);
  quickFixes.push({ at: now(), what: `Restarted ${f.unit} — the ${f.label} had stopped answering`, ok: r.ok, detail: r.ok ? undefined : r.out.slice(-300), by: "maintenance" });
}
// Hosting PHP (every run): each account's PHP must have its socket in /run/php-fpm, or every PHP page on that
// account answers 502. Seen 2026-11-23: a PHP package update restarted the unused shared php-fpm, whose stop
// emptied /run/php-fpm while the accounts' PHP kept running without a socket. Restarting recreates it.
const ACCOUNTS_DIR = "/etc/php-fpm.d/accounts";
const phpNoSocket = fs.existsSync(ACCOUNTS_DIR)
  ? fs.readdirSync(ACCOUNTS_DIR).filter((f) => /^[a-z0-9]{3,16}\.conf$/.test(f)).map((f) => f.slice(0, -5))
      .filter((a) => unitEnabled(`php-fpm@${a}`) && !fs.existsSync(`/run/php-fpm/${a}.sock`))
  : [];
for (const a of phpNoSocket) {
  if (!auto("hostingphp")) continue;
  const r = sh("systemctl", ["restart", `php-fpm@${a}`]);
  quickFixes.push({ at: now(), what: `Restarted PHP for hosting account ${a} — its websites were answering 502`, ok: r.ok && fs.existsSync(`/run/php-fpm/${a}.sock`), detail: r.ok ? undefined : r.out.slice(-300), by: "maintenance" });
}
// Customers' apps (every run, docs/HOSTING.md): every enabled hostapp-<account>-<port> service must be running;
// systemd restarts a crash, this catches one that gave up (too many crashes in a row) or was stopped.
const appUnits = fs.existsSync("/etc/systemd/system") ? fs.readdirSync("/etc/systemd/system").filter((f) => /^hostapp-h[a-z0-9]{6}-\d{5}\.service$/.test(f)).map((f) => f.slice(0, -8)) : [];
const appsDown = appUnits.filter((u) => unitEnabled(u) && !unitActive(u));
for (const u of appsDown) {
  if (!auto("hostingapps")) continue;
  sh("systemctl", ["reset-failed", u]);
  const r = sh("systemctl", ["restart", u]);
  quickFixes.push({ at: now(), what: `Restarted the customer app ${u} — it had stopped`, ok: r.ok, detail: r.ok ? undefined : r.out.slice(-300), by: "maintenance" });
}
if (quickFixes.length) await telegram(`🛠 Royalman auto-repair\n${quickFixes.map((x) => `• ${x.ok ? "" : "FAILED: "}${x.what}`).join("\n")}`);

const requested = settings.runRequestedAt && (!state.lastFull || settings.runRequestedAt > state.lastFull);
if (!requested && !frozen.length && state.lastFull && Date.now() - new Date(state.lastFull).getTime() < FULL_EVERY_MS) process.exit(0);
repairs.push(...quickFixes);
const add = (key, title, status, detail, needsYou = null) => checks.push({ key, title, status, detail, needsYou, autoFix: key in (settings.autoFix ?? {}) ? auto(key) : null });
const repair = (key, what, fn) => {
  if (!auto(key)) return false;
  const r = fn();
  repairs.push({ at: now(), what, ok: r.ok, detail: r.ok ? undefined : r.out.slice(-300), by: "maintenance" });
  return r.ok;
};

// Services (systemd restarts crashes by itself; this catches units that were stopped or gave up)
{
  const down = SERVICES.filter((u) => exists(u) && !unitActive(u));
  for (const u of down) repair("services", `Restarted ${u}`, () => sh("systemctl", ["restart", u]));
  const still = SERVICES.filter((u) => exists(u) && !unitActive(u));
  add("services", "Royalman services", still.length ? "bad" : "ok",
    still.length ? `Not running: ${still.join(", ")}` : `Running: shop, customer API, admin dashboard, Cloudflare tunnel`,
    still.length && !auto("services") ? `On the server: systemctl restart ${still.join(" ")}` : null);
}

{
  if (quickFixes.length) await sleep(15000); // give restarted services a moment before judging them
  const still = [];
  for (const [unit, url, label] of PROBES) if (exists(unit) && unitActive(unit) && !(await answers(url))) still.push(label);
  add("frozen", "Services answering", still.length ? "bad" : "ok",
    still.length ? `Running but not answering: ${still.join(", ")}` : "Admin API, customer API, shop and admin control center all answer",
    still.length && !auto("frozen") ? "On the server: systemctl restart royalman-api royalman-storefront royalman-dashboard" : null);
}

{
  // Customers' apps: running, not crash-looping, and none left over from a website that's gone.
  const down = appsDown.filter((u) => !unitActive(u));
  const looping = appUnits.filter((u) => unitActive(u) && Number(sh("systemctl", ["show", u, "-p", "NRestarts", "--value"]).out) > 20);
  const owned = new Set();
  for (const f of fs.existsSync("/srv/hosting") ? fs.readdirSync("/srv/hosting").filter((a) => /^h[a-z0-9]{6}$/.test(a)) : []) {
    try { for (const s of JSON.parse(fs.readFileSync(`/srv/hosting/${f}/.sites.json`, "utf8"))) if (s.proxy) owned.add(`hostapp-${f}-${s.proxy}`); } catch { /* no sites */ }
  }
  const orphans = appUnits.filter((u) => !owned.has(u));
  add("hostingapps", "Customer apps (Node.js / Python)", down.length ? "bad" : looping.length || orphans.length ? "warn" : "ok",
    down.length ? `Stopped: ${down.join(", ")}` : looping.length ? `Restarting over and over (the customer's code is crashing — they see it under Logs → App output): ${looping.join(", ")}`
      : orphans.length ? `Left over from a removed website: ${orphans.join(", ")}` : appUnits.length ? `${appUnits.length} running` : "None yet",
    down.length && !auto("hostingapps") ? `On the server: systemctl restart ${down.join(" ")}` : orphans.length ? `On the server: systemctl disable --now ${orphans.join(" ")} (then delete its file in /etc/systemd/system)` : null);
}

{
  // GitHub deploys: git, Python 3.12 and the build sandbox must be there; deploys must finish.
  const need = [["git", ["--version"], "git"], ["python3.12", ["--version"], "python3.12 python3.12-pip"], ["node", ["--version"], null]];
  let missing = need.filter(([c, a]) => !sh(c, a).ok);
  const pkgs = missing.map((m) => m[2]).filter(Boolean).join(" ");
  if (pkgs) { repair("buildtools", `Reinstalled ${pkgs}`, () => sh("dnf", ["install", "-y", "-q", ...pkgs.split(" ")])); missing = need.filter(([c, a]) => !sh(c, a).ok); }
  const h = settings.hosting ?? {};
  add("buildtools", "GitHub deploys (builds)", missing.length || h.stuckDeploys ? "bad" : "ok",
    missing.length ? `Missing on the server: ${missing.map((m) => m[0]).join(", ")}` : h.stuckDeploys ? `${h.stuckDeploys} deploy(s) building for over an hour` : `Git, Node.js and Python 3.12 ready${h.failedDeploys24h ? ` · ${h.failedDeploys24h} customer deploy(s) failed today (their code — they were emailed)` : ""}`,
    missing.length ? `On the server: dnf install -y git python3.12 python3.12-pip` : h.stuckDeploys ? "Check Admin → Hosting; a stuck deploy is cleared by itself after 2 hours" : null);
  // Global CDN: the Cloudflare rule must be in step (it's re-checked hourly by the API).
  const c = h.cdn;
  if (c) {
    const st = c.status, ageH = st?.at ? (Date.now() - new Date(st.at).getTime()) / 3600_000 : null;
    add("cdn", "Global CDN (Cloudflare)", !c.enabled ? "off" : st?.ok === false ? "bad" : ageH === null || ageH > 3 ? "warn" : "ok",
      !c.enabled ? "Turned off for everyone in Admin → Hosting" : st?.ok === false ? `Cloudflare: ${st.error}` : ageH === null ? "Not checked yet" : ageH > 3 ? `Last check with Cloudflare ${Math.round(ageH)} hours ago` : `${st.hosts ?? 0} website(s) served from Cloudflare's edge`,
      st?.ok === false ? "Admin → Hosting → Global CDN → Check now. If it says the token is refused, give CF_API_TOKEN the Cache Rules: Edit and Cache Purge permissions in Cloudflare" : null);
  }
}

{
  // AI Website Doctor: its worker runs every minute; repairs that keep failing need a look.
  const d = settings.doctor;
  if (d) {
    const age = d.workerAt ? (Date.now() - new Date(d.workerAt).getTime()) / 60000 : null;
    add("doctor", "AI Website Doctor", !d.enabled ? "off" : age === null || age > 15 ? "bad" : d.undone24h >= 3 ? "warn" : "ok",
      !d.enabled ? "Paused in Admin → AI Website Doctor" : age === null ? "Its worker hasn't run yet" : age > 15 ? `Its worker last ran ${Math.round(age)} minutes ago — it should run every minute`
        : `Running (last check ${Math.max(0, Math.round(age))} min ago) · today: ${d.done24h} repair${d.done24h === 1 ? "" : "s"} done, ${d.undone24h} undone or failed · ${d.offline} website${d.offline === 1 ? "" : "s"} offline`,
      age === null || age > 15 ? "On the server: systemctl restart royalman-api (the Doctor runs inside it)" : d.undone24h >= 3 ? "Several repairs failed today — open Admin → AI Website Doctor → Repair jobs" : null);
  }
}

// Workers that live inside royalman-api (AI Website Doctor, SEO engine, client SEO, customers' Telegram bot): one that
// stops ticking is fixed by restarting the API — at most once every 2 hours, so a real fault can't cause a restart loop.
const minsAgo = (t) => (t ? (Date.now() - new Date(t).getTime()) / 60000 : null);
let apiRestartAt = state.apiRestartAt ?? null;
const restartApiFor = (key, why) => {
  if (apiRestartAt && minsAgo(apiRestartAt) < 120) return false;
  const ok = repair(key, `Restarted royalman-api — ${why}`, () => sh("systemctl", ["restart", "royalman-api"]));
  if (ok) apiRestartAt = now();
  return ok;
};
{
  const d = settings.doctor;
  const age = minsAgo(d?.workerAt);
  if (d?.enabled && age !== null && age > 15) restartApiFor("doctor", `the AI Website Doctor's worker had stopped (last ran ${Math.round(age)} min before)`);
}

{
  // Automatic emails, the paid email fix and team alerts (lib/alert-sender.js keeps the heartbeat).
  const j = settings.jobs;
  if (j?.workerAt) {
    const age = minsAgo(j.workerAt), stale = age > 30;
    if (stale) restartApiFor("jobs", `the automatic emails and alerts had stopped (last ran ${Math.round(age)} min before)`);
    add("jobs", "Automatic emails and alerts", stale ? "bad" : j.unsentMail >= 3 ? "warn" : "ok",
      stale ? `Last ran ${Math.round(age)} minutes ago` : j.unsentMail >= 3 ? `${j.unsentMail} emails couldn't be sent today (they are retried)` : "Running",
      stale ? "On the server: systemctl restart royalman-api" : j.unsentMail >= 3 ? "Check the email service (Resend) account: it may be over its limit or the key refused" : null);
  }
}

{
  // LeadFinder AI (Admin → LeadFinder): its worker runs every minute inside royalman-api — releases batches, expires claims,
  // sends reminders and checks businesses' websites. One that stops is fixed by restarting the API.
  const l = settings.leadfinder;
  if (l?.workerAt) {
    const age = minsAgo(l.workerAt), stale = age > 30;
    if (stale) restartApiFor("leadfinder", `LeadFinder's worker had stopped (last ran ${Math.round(age)} min before)`);
    add("leadfinder", "LeadFinder AI", stale ? "bad" : !l.on ? "off" : l.error || l.stuck ? "warn" : "ok",
      stale ? `Its worker last ran ${Math.round(age)} minutes ago — it should run every minute`
        : !l.on ? "Switched off in Admin → LeadFinder"
        : l.error ? `Last run failed: ${l.error}` : l.stuck ? `${l.stuck} lead(s) waiting over 2 hours for their website check`
        : `Running${l.checkErrors ? ` · ${l.checkErrors} website(s) couldn't be checked today (sent to you to review)` : ""}`,
      stale ? "On the server: systemctl restart royalman-api" : l.error || l.stuck ? "Open Admin → LeadFinder; if it keeps failing, journalctl -u royalman-api -n 100 | grep -i leadfinder" : null);
  }
}

{
  // Customer reviews: the website's list and the review-link page must answer; pending reviews shouldn't wait for days.
  const r = settings.reviews;
  if (r) {
    const pageOk = async () => { for (const f of ["/reviews", "/leadfinder"]) { try { if ((await fetch(`http://127.0.0.1:3100${f}`, { headers: { host: "royalmancloud.com" }, signal: AbortSignal.timeout(15000) })).status !== 200) return f; } catch { return f; } } return null; };
    let bad = exists("royalman-storefront") ? await pageOk() : null;
    if (bad && repair("pages", `Restarted royalman-storefront — ${bad} wasn't answering`, () => sh("systemctl", ["restart", "royalman-storefront"]))) { await sleep(20000); bad = await pageOk(); }
    add("reviews", "Customer reviews", r.error || bad ? "bad" : r.old ? "warn" : "ok",
      r.error ? `Reviews can't be read: ${r.error}` : bad ? `The ${bad} page isn't answering` : r.old ? `${r.old} review(s) waiting over 3 days for your approval`
        : `${r.live ?? 0} on the website${r.pending ? ` · ${r.pending} waiting for approval` : ""}`,
      r.error || bad ? "On the server: journalctl -u royalman-storefront -n 50; journalctl -u royalman-api -n 50" : r.old ? "Admin → Reviews: approve, edit or hide them" : null);
  }
  // Social media autopilot (Admin → Marketing): a platform whose posts fail (usually an expired key) needs reconnecting.
  const so = settings.social;
  if (so?.on?.length) {
    const name = (p) => ({ facebook: "Facebook", linkedin: "LinkedIn", x: "X", telegram: "Telegram", threads: "Threads" })[p] ?? p;
    add("social", "Social media autopilot", so.broken.length ? "bad" : "ok",
      so.broken.length ? so.broken.map((b) => `${name(b.platform)}: ${String(b.error ?? "post failed").slice(0, 160)}`).join(" · ") : `Posting on ${so.on.map(name).join(", ")}`,
      so.broken.length ? "Admin → Marketing: connect the platform again with a new key (for Facebook, a permanent Page key — steps on that page)" : null);
  }
  // Phone numbers (Admin → Phone numbers): UK papers must reach Telnyx, and a failed setup needs fixing or a refund.
  const nm = settings.numbers;
  if (nm && (nm.error || nm.live || nm.waiting || nm.failed)) {
    const level = nm.error || nm.unsent || nm.failed ? "bad" : nm.slow ? "warn" : "ok";
    add("numbers", "Phone numbers", level,
      nm.error ? `Can't read numbers: ${nm.error}` : nm.unsent ? `${nm.unsent} customer's UK papers couldn't be sent to Telnyx` : nm.failed ? `${nm.failed} paid number(s) couldn't be set up`
        : nm.slow ? `${nm.slow} UK approval(s) waiting on Telnyx for over a week` : `${nm.live} live${nm.waiting ? ` · ${nm.waiting} UK order(s) waiting for papers or approval` : ""}`,
      level === "ok" ? null : nm.slow && !nm.unsent && !nm.failed ? "Ask Telnyx support about the requirement group (portal.telnyx.com → Numbers → Requirement groups)" : "Admin → Phone numbers shows the error; fix it or cancel and refund");
  }
  // Money in (Admin → Money in): its totals must still add up across every payment table.
  const mo = settings.money;
  if (mo) add("money", "Money in (payments page)", mo.ok ? "ok" : "bad", mo.ok ? "Totals add up" : `The page can't load: ${mo.error}`, mo.ok ? null : "A payment table changed — tell Claude the error shown here");
}

{
  // SEO engine (Admin → SEO engine): its worker ticks every 10 minutes; writes articles, checks pages, fetches Google/Bing data.
  const s = settings.seo;
  if (s) {
    const age = minsAgo(s.workerAt), cAge = minsAgo(s.clientWorkerAt);
    const stale = age === null || age > 60, cStale = cAge === null || cAge > 60;
    if (stale || cStale) restartApiFor("seo", `the SEO ${stale ? "engine" : "client"} worker had stopped`);
    add("seo", "SEO engine", stale || cStale ? "bad" : s.on && s.failures >= 3 ? "warn" : !s.on ? "off" : "ok",
      stale ? `Its worker last ran ${age === null ? "never" : `${Math.round(age)} min ago`} — it should run every 10 minutes`
        : cStale ? `The client SEO worker last ran ${cAge === null ? "never" : `${Math.round(cAge)} min ago`}`
        : !s.on ? "Switched off in Admin → SEO engine (client websites are still checked)"
        : s.failures >= 3 ? `Couldn't write an article ${s.failures} times in a row: ${s.lastError ?? "unknown error"} (it keeps retrying)`
        : `Running · ${s.clients} client website${s.clients === 1 ? "" : "s"}`,
      stale || cStale ? "On the server: systemctl restart royalman-api (the SEO engine runs inside it)" : s.on && s.failures >= 3 ? "Usually the AI key (Groq) is out of credit or refused — check Admin → Settings → AI" : null);

    // The files search engines and AI assistants read first must answer on the shop website.
    const files = ["/sitemap.xml", "/robots.txt", "/llms.txt", "/indexnow-key.txt"];
    const missingFiles = async () => { const out = []; for (const f of files) { try { if ((await fetch(`http://127.0.0.1:3100${f}`, { headers: { host: "royalmancloud.com" }, signal: AbortSignal.timeout(15000) })).status !== 200) out.push(f); } catch { out.push(f); } } return out; };
    let gone = exists("royalman-storefront") ? await missingFiles() : [];
    if (gone.length && repair("seofiles", `Restarted royalman-storefront — ${gone.join(", ")} weren't answering`, () => sh("systemctl", ["restart", "royalman-storefront"]))) { await sleep(20000); gone = await missingFiles(); }
    add("seofiles", "Files for search engines", gone.length ? "bad" : "ok", gone.length ? `Not answering: ${gone.join(", ")}` : "sitemap.xml, robots.txt, llms.txt and the IndexNow key answer",
      gone.length ? "On the server: journalctl -u royalman-storefront -n 50" : null);

    // Client websites must each be checked daily.
    if (s.staleClients) add("seoclients", "SEO clients' websites", "warn", `${s.staleClients} client website(s) not checked for over 2 days`, "Admin → SEO engine → SEO clients → Check now");
    else if (s.clients) add("seoclients", "SEO clients' websites", "ok", `${s.clients} checked daily`);

    // Search data from Google Search Console and Bing Webmaster (daily, only while the engine is on).
    if (s.on) {
      const sAge = minsAgo(s.searchAt);
      add("seosearch", "Google & Bing search data", s.searchErrors.length ? "bad" : sAge !== null && sAge > 3 * 1440 ? "warn" : "ok",
        s.searchErrors.length ? s.searchErrors.join(" · ") : sAge === null ? "Not fetched yet" : sAge > 3 * 1440 ? `Last fetched ${Math.round(sAge / 1440)} days ago — it should be daily` : `Fetched ${Math.round(sAge / 60)} h ago`,
        s.searchErrors.length ? "If Google says the key is invalid: make a new key for the service account in Google Cloud and give it to Claude. If Bing refuses the API key: make a new one in Bing Webmaster → Settings → API access." : null);
      // Visits from search engines are counted by the shop website (portal/web/proxy.ts) — none for 3 days means that broke.
      const counting = s.crawlSince && Date.now() - new Date(s.crawlSince).getTime() > 3 * 86400_000;
      if (counting) add("seocrawls", "Search engine visits counted", s.crawls3d ? "ok" : "warn",
        s.crawls3d ? `${s.crawls3d} visits from search engines and AI assistants in 3 days` : "No visits counted in 3 days — the shop website has stopped reporting them",
        s.crawls3d ? null : "On the server: systemctl restart royalman-storefront royalman-api");
    }
  }
}

{
  // Customers' Telegram bot (@RoyalmanCloudNGBot): the API re-checks the webhook every 10 minutes and repairs it.
  const t = settings.telegramBot;
  if (t?.configured) {
    const st = t.status ?? {}, age = minsAgo(st.at);
    const stale = age === null || age > 40;
    if (stale || (st.ok === false && !st.tokenBad && !st.network)) restartApiFor("telegrambot", stale ? "the customers' Telegram bot had stopped checking in" : `Telegram couldn't deliver messages to us (${st.error ?? `${st.pending} waiting`})`);
    add("telegrambot", "Customers' Telegram bot", st.tokenBad ? "bad" : stale || st.ok === false ? "warn" : "ok",
      st.tokenBad ? "Telegram refuses the bot's token" : stale ? `Last check ${age === null ? "never" : `${Math.round(age)} min ago`}`
        : st.ok === false ? `Telegram: ${st.error ?? `${st.pending} messages waiting`}` : `Connected${st.urlOk ? "" : " (webhook was just re-set)"}`,
      st.tokenBad ? "In Telegram, @BotFather → /mybots → the bot → API Token, then give the new token to Claude (TELEGRAM_CUSTOMER_BOT_TOKEN)" : null);
  }
}

{
  const still = phpNoSocket.filter((a) => !fs.existsSync(`/run/php-fpm/${a}.sock`));
  add("hostingphp", "Hosting websites (PHP)", still.length ? "bad" : "ok",
    still.length ? `PHP not reachable for: ${still.join(", ")}` : "Every hosting account's PHP is reachable",
    still.length ? `On the server: systemctl restart ${still.map((a) => `php-fpm@${a}`).join(" ")}` : null);
}

// Start at power-on
{
  const units = [...SERVICES, PG_SERVICE].filter(exists);
  const off = units.filter((u) => !unitEnabled(u));
  for (const u of off) repair("boot", `Re-enabled start at boot for ${u}`, () => sh("systemctl", ["enable", u]));
  const still = units.filter((u) => !unitEnabled(u));
  add("boot", "Starts at power-on", still.length ? "warn" : "ok",
    still.length ? `Won't start after a reboot: ${still.join(", ")}` : "Everything starts by itself after a reboot or power cut",
    still.length && !auto("boot") ? `On the server: systemctl enable ${still.join(" ")}` : null);
}

// Database
{
  let ready = sh(`${PG_BIN}/pg_isready`, ["-h", "127.0.0.1", "-q"]).ok;
  if (!ready && repair("database", `Restarted PostgreSQL (${PG_SERVICE})`, () => sh("systemctl", ["restart", PG_SERVICE]))) ready = sh(`${PG_BIN}/pg_isready`, ["-h", "127.0.0.1", "-q"]).ok;
  add("database", "Database", ready ? "ok" : "bad", ready ? "PostgreSQL 16 is answering" : "PostgreSQL is not answering", ready ? null : `On the server: systemctl status ${PG_SERVICE}`);
}

// Customer databases (Managed PostgreSQL, scripts/linux/pg-customers-setup.sh): the separate instance on 5433 and
// its nightly dumps. Only checked once that instance exists on this server.
if (exists("postgresql-customers")) {
  let up = sh(`${PG_BIN}/pg_isready`, ["-h", "127.0.0.1", "-p", "5433", "-q"]).ok;
  if (!up && repair("customerdb", "Restarted the customer database server (postgresql-customers)", () => sh("systemctl", ["restart", "postgresql-customers"]))) up = sh(`${PG_BIN}/pg_isready`, ["-h", "127.0.0.1", "-p", "5433", "-q"]).ok;
  const cdir = "/var/backups/royalman-customers";
  const dumps = fs.existsSync(cdir) ? fs.readdirSync(cdir).filter((f) => f.endsWith(".dump")).map((f) => fs.statSync(`${cdir}/${f}`).mtimeMs) : [];
  const { out: dbCount } = sh("runuser", ["-u", "postgres", "--", `${PG_BIN}/psql`, "-p", "5433", "-h", "/run/postgresql", "-Atc", "SELECT count(*) FROM pg_database WHERE datname LIKE 'c\\_%'"]);
  const n = Number(dbCount) || 0;
  const age = dumps.length ? (Date.now() - Math.max(...dumps)) / 3600000 : null;
  const backupLate = n > 0 && (age === null || age > 30);
  add("customerdb", "Customer databases", !up ? "bad" : backupLate ? "warn" : "ok",
    !up ? "The customer database server (port 5433) is not answering" : `${n} customer database${n === 1 ? "" : "s"} running on port 5433${n ? ` · last nightly backup ${age === null ? "not yet" : `${Math.round(age)} h ago`}` : ""}`,
    !up ? "On the server: systemctl status postgresql-customers" : backupLate ? "On the server: /etc/cron.daily/royalman-customer-db-backup" : null);
}

// Website and admin control center, as people see them (through Cloudflare). If they fail from the internet while the
// same services answer on the server, the Cloudflare tunnel is the broken link: restart it and look again.
{
  const sites = [["website", "Website from the internet", env.PORTAL_URL || "https://royalmancloud.com", "http://127.0.0.1:3100/"]];
  if (env.DASHBOARD_URL) sites.push(["admin", "Admin control center from the internet", env.DASHBOARD_URL, "http://127.0.0.1:3000/"]);
  const status = async (url) => { try { return (await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20000) })).status; } catch { return 0; } };
  const okCode = (c) => c >= 200 && c < 500;
  const codes = {};
  for (const [key, , url] of sites) codes[key] = await status(url);
  const broken = sites.filter(([key]) => !okCode(codes[key]));
  if (broken.length && exists("royalman-tunnel")) {
    const localOk = (await Promise.all(broken.map(([, , , local]) => answers(local)))).every(Boolean);
    if (localOk && repair("tunnel", "Restarted the Cloudflare tunnel — the site worked on the server but not from the internet", () => sh("systemctl", ["restart", "royalman-tunnel"]))) {
      await sleep(20000);
      for (const [key, , url] of broken) codes[key] = await status(url);
    }
  }
  for (const [key, title, url] of sites) {
    const code = codes[key], host = url.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    add(key, title, okCode(code) ? "ok" : "bad", code ? `${host} answers (HTTP ${code})` : `${host} is not reachable`,
      okCode(code) ? null : "Check the tunnel: systemctl status royalman-tunnel, and Cloudflare Zero Trust → Tunnels");
  }
}

// Memory: a 2 GB server needs swap, so a busy moment slows it down instead of killing a service.
{
  const mem = Object.fromEntries(fs.readFileSync("/proc/meminfo", "utf8").split("\n").map((l) => /^(\w+):\s+(\d+)/.exec(l)).filter(Boolean).map((m) => [m[1], Number(m[2]) / 1024]));
  let swap = mem.SwapTotal || 0;
  const diskFreeGb = Number(sh("df", ["--output=avail", "-BG", "/"]).out.split("\n").pop().replace(/\D/g, ""));
  if (swap < 256 && diskFreeGb > 5 && !fs.existsSync("/swapfile")) {
    const made = repair("memory", "Added a 1 GB swap file (/swapfile) so the server doesn't run out of memory", () => {
      for (const [c, a] of [["fallocate", ["-l", "1G", "/swapfile"]], ["chmod", ["600", "/swapfile"]], ["mkswap", ["/swapfile"]], ["swapon", ["/swapfile"]]]) { const r = sh(c, a); if (!r.ok) return r; }
      if (!fs.readFileSync("/etc/fstab", "utf8").includes("/swapfile")) fs.appendFileSync("/etc/fstab", "/swapfile none swap sw 0 0\n");
      return { ok: true, out: "" };
    });
    if (made) swap = 1024;
  }
  const avail = Math.round(mem.MemAvailable || 0), total = Math.round(mem.MemTotal || 0);
  add("memory", "Memory", avail < 120 ? "bad" : avail < 250 || swap < 256 ? "warn" : "ok",
    `${avail} MB free of ${total} MB${swap >= 256 ? ` · ${Math.round(swap)} MB swap` : " · no swap"}`,
    avail < 250 ? "The server is short of memory — consider the RAM upgrade" : null);
}

// Disk
{
  const pct = () => Number(sh("df", ["--output=pcent", "/"]).out.split("\n").pop().replace(/\D/g, ""));
  let p = pct();
  if (p >= 85) {
    repair("disk", "Freed disk space (system log, package cache)", () => {
      sh("journalctl", ["--vacuum-size=200M"]);
      return fs.existsSync("/usr/bin/dnf") ? sh("dnf", ["clean", "all"]) : sh("apt-get", ["clean"]);
    });
    p = pct();
  }
  const free = sh("df", ["-h", "--output=avail", "/"]).out.split("\n").pop().trim();
  add("disk", "Disk space", p >= 95 ? "bad" : p >= 85 ? "warn" : "ok", `${p}% used, ${free} free`);
}

// System log size
{
  const usage = sh("journalctl", ["--disk-usage"]).out;
  const mb = (() => { const m = /([\d.]+)([KMGT])/.exec(usage); if (!m) return 0; return Number(m[1]) * { K: 1 / 1024, M: 1, G: 1024, T: 1048576 }[m[2]]; })();
  if (mb > 500) repair("logs", `Shrank the system log from ${Math.round(mb)} MB`, () => sh("journalctl", ["--vacuum-size=200M"]));
  add("logs", "System logs", mb > 1000 ? "warn" : "ok", `${Math.round(mb)} MB`);
}

// Backups (written daily by /etc/cron.daily/royalman-db-backup, kept 14 days)
{
  const dir = "/var/backups/royalman";
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".dump")).map((f) => fs.statSync(`${dir}/${f}`)) : [];
  const newest = files.length ? Math.max(...files.map((s) => s.mtimeMs)) : 0;
  const hours = newest ? (Date.now() - newest) / 3600000 : null;
  add("backups", "Daily database backup", hours === null ? "warn" : hours > 50 ? "bad" : hours > 26 ? "warn" : "ok",
    hours === null ? "No backup yet — the first one runs overnight" : `Last backup ${hours < 1 ? "under an hour" : `${Math.round(hours)} h`} ago · ${files.length} kept on the server`,
    hours !== null && hours > 26 ? "On the server: /etc/cron.daily/royalman-db-backup" : null);
  // Off-server copy (scripts/linux/backup-offsite.mjs → Telegram, encrypted)
  let off = null;
  try { off = JSON.parse(fs.readFileSync("/var/lib/royalman/offsite.json", "utf8")); } catch {}
  const offHours = off ? (Date.now() - new Date(off.at).getTime()) / 3600000 : null;
  // Weekly restore test (scripts/linux/backup-verify.mjs)
  let ver = null;
  try { ver = JSON.parse(fs.readFileSync("/var/lib/royalman/backup-verify.json", "utf8")); } catch {}
  const verDays = ver ? (Date.now() - new Date(ver.at).getTime()) / 86400000 : null;
  add("restore", "Backup restore test", !ver ? "warn" : !ver.ok ? "bad" : verDays > 9 ? "warn" : "ok",
    !ver ? "Not run yet — runs every Sunday" : ver.ok ? `Last backup restored fine ${verDays < 1 ? "today" : `${Math.round(verDays)} days ago`} (${ver.tables} tables, ${ver.counts?.orders ?? 0} orders)` : `Restore failed: ${ver.error}`,
    ver && !ver.ok ? "On the server: node /srv/royalman/app/scripts/linux/backup-verify.mjs" : null);
  add("offsite", "Off-server backup copy", !off ? "warn" : !off.ok ? "bad" : offHours > 50 ? "warn" : "ok",
    !off ? "Not sent yet — sent after each nightly backup" : off.ok ? `Encrypted copy sent to Telegram ${offHours < 1 ? "under an hour" : `${Math.round(offHours)} h`} ago${off.sentHosting ? ` · databases + ${Object.keys(off.sentHosting).length} hosting account${Object.keys(off.sentHosting).length === 1 ? "" : "s"}` : ""}` : `Last attempt failed: ${off.error}`,
    off && !off.ok ? "On the server: node /srv/royalman/app/scripts/linux/backup-offsite.mjs" : null);
}

// Security updates and firewall
{
  // Self-repair (owner, 2026-12-02: "let all this be auto fix"): the protections that only need switching back on —
  // firewall, fail2ban, automatic security updates — are restarted and re-enabled. SSH settings and firewall ports
  // are never changed by themselves (a wrong change could lock everyone out); those are reported instead.
  if (auto("security")) {
    for (const [unit, what] of [["firewalld", "the firewall"], ["fail2ban", "fail2ban (blocks password guessing)"], ["dnf-automatic.timer", "automatic security updates"]]) {
      if (!exists(unit) || (unitActive(unit) && unitEnabled(unit))) continue;
      const r = sh("systemctl", ["enable", "--now", unit]);
      repairs.push({ at: now(), what: `Switched ${what} back on`, ok: r.ok && unitActive(unit), detail: r.ok ? undefined : r.out.slice(-300), by: "maintenance" });
    }
  }
  const updates = ["dnf-automatic.timer", "unattended-upgrades"].find((u) => exists(u) && unitActive(u));
  add("updates", "Security updates", updates ? "ok" : "warn", updates ? "Installed automatically" : "Automatic security updates are off");
  const fw = ["firewalld", "ufw"].find((u) => exists(u) && unitActive(u));
  add("firewall", "Firewall", fw ? "ok" : "bad", fw ? `On — only SSH, the customer database${RELAY_PORTS.length ? " and Royal Chat's call relay" : ""} are open; websites are reached through the Cloudflare tunnel` : "Firewall is off");

  // Security posture: anything weakened (by an update, a person or an attacker) shows here and is sent to Telegram.
  const problems = [];
  const sshd = sh("sshd", ["-T"]).out;
  if (!/^passwordauthentication no$/m.test(sshd)) problems.push("SSH accepts passwords (should be keys only)");
  if (/^permitrootlogin yes$/m.test(sshd)) problems.push("root can log in with a password");
  if (!(exists("fail2ban") && unitActive("fail2ban"))) problems.push("fail2ban (blocks password guessing) is not running");
  if (fw === "firewalld") {
    const open = sh("firewall-cmd", ["--list-ports"]).out.split(/\s+/).filter(Boolean);
    const extra = open.filter((p) => !["51820/udp", "5433/tcp", ...RELAY_PORTS].includes(p));
    if (extra.length) problems.push(`unexpected open ports: ${extra.join(", ")}`);
    const services = sh("firewall-cmd", ["--list-services"]).out.split(/\s+/).filter((s) => s && !["ssh", "dhcpv6-client"].includes(s));
    if (services.length) problems.push(`unexpected open services: ${services.join(", ")}`);
  }
  // Only security updates not installed yet (`updateinfo list` also names advisories for older kernels that are
  // kept installed next to the new one, so it keeps reporting an update that is already in).
  const countPending = () => sh("dnf", ["-q", "check-update", "--security"]).out.split("\n").filter((l) => /^\S+\.(x86_64|noarch|i686|aarch64)\s+\S+\s+\S+/.test(l)).length;
  let pending = countPending();
  // Owner, 2026-12-03 (away for long stretches): don't wait for dnf-automatic's once-a-day run — a security update
  // published during the day is installed within the hour. A new kernel then gets the 3am restart below.
  const SU = "/var/lib/royalman/security-updates.json";
  let su = {}; try { su = JSON.parse(fs.readFileSync(SU, "utf8")); } catch { /* first time */ }
  if (pending > 0 && auto("security") && (!su.at || Date.now() - new Date(su.at).getTime() > 55 * 60 * 1000)) {
    let ok = true, out = "";
    try { out = execFileSync("dnf", ["-y", "-q", "upgrade", "--security"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 20 * 60 * 1000 }); }
    catch (e) { ok = false; out = String(e.stderr || e.stdout || e.message); }
    const before = pending;
    pending = countPending();
    repairs.push({ at: now(), what: `Installed ${before - pending} of ${before} waiting security update${before === 1 ? "" : "s"}`, ok: ok && pending === 0, detail: ok && pending === 0 ? undefined : out.trim().slice(-300), by: "maintenance" });
    fs.writeFileSync(SU, JSON.stringify({ at: now(), ok: ok && pending === 0, installed: before - pending }));
    if (!(ok && pending === 0)) await telegram(`⚠️ ${pending} security update${pending === 1 ? "" : "s"} couldn't be installed by themselves: ${out.trim().slice(-200)}. Maintenance tries again in an hour.`);
  }
  if (pending > 0) problems.push(`${pending} security update${pending === 1 ? "" : "s"} waiting to install`);
  // A new kernel is installed by the automatic updates but only used after a restart.
  // Only when rpm really answered: on a very busy server it times out, and its error text must not be read as a kernel.
  const rpm = sh("rpm", ["-q", "--last", "kernel-core"]);
  const newestKernel = rpm.ok ? rpm.out.split("\n")[0]?.split(/\s+/)[0]?.replace(/^kernel-core-/, "") : undefined;
  const runningKernel = sh("uname", ["-r"]).out.trim();
  const rebootNeeded = !!(newestKernel && runningKernel && newestKernel !== runningKernel);
  // Owner, 2026-12-02: restart by itself for a new kernel — at the next 3:00am Lagos time, when traffic is lowest
  // (about 2 minutes offline). A transient timer: it fires once, and the restart itself removes it. Telegram is told
  // when it's scheduled and again once the server is back on the new kernel.
  const KR = "/var/lib/royalman/kernel-reboot.json";
  let kr = {}; try { kr = JSON.parse(fs.readFileSync(KR, "utf8")); } catch { /* first time */ }
  let scheduled = false;
  if (rebootNeeded && auto("kernel")) {
    scheduled = sh("systemctl", ["is-active", "royalman-kernel-reboot.timer"]).out === "active";
    if (!scheduled) {
      sh("systemctl", ["reset-failed", "royalman-kernel-reboot.timer", "royalman-kernel-reboot.service"]);
      const r = sh("systemd-run", ["--unit=royalman-kernel-reboot", "--on-calendar=*-*-* 03:00:00 Africa/Lagos", "/usr/bin/systemctl", "reboot"]);
      scheduled = r.ok;
      repairs.push({ at: now(), what: `Scheduled a restart at 3:00am (Lagos) for the new Linux kernel ${newestKernel}`, ok: r.ok, detail: r.ok ? undefined : r.out.slice(-300), by: "maintenance" });
      if (r.ok && kr.for !== newestKernel) {
        await telegram(`🔄 New Linux kernel ${newestKernel} installed. The server will restart by itself at 3:00am (Lagos) — about 2 minutes offline. Nothing to do.`);
        fs.writeFileSync(KR, JSON.stringify({ for: newestKernel, scheduledAt: now() }));
      }
    }
  }
  if (!rebootNeeded && kr.for && kr.for === runningKernel && !kr.doneAt) {
    await telegram(`✅ The server restarted and is now on Linux kernel ${runningKernel}. All services are back.`);
    fs.writeFileSync(KR, JSON.stringify({ ...kr, doneAt: now() }));
  }
  if (rebootNeeded) problems.push(`a security update (new Linux kernel ${newestKernel}) is installed — it takes effect when the server restarts${scheduled ? " (restart scheduled automatically for 3:00am Lagos time)" : ""}`);
  const banned = /Total banned:\s+(\d+)/.exec(sh("fail2ban-client", ["status", "sshd"]).out)?.[1];
  // only a new kernel waiting for its already-scheduled 3am restart: nothing for anyone to do, so not a warning
  const handled = problems.length > 0 && scheduled && problems.every((p) => /kernel/.test(p));
  add("security", "Security checks", problems.length && !handled ? (problems.some((p) => !/update/.test(p)) ? "bad" : "warn") : "ok",
    problems.length ? problems.join(" · ") : `SSH keys only · fail2ban on${banned ? ` (${banned} attackers blocked so far)` : ""} · only expected ports open · security updates applied`,
    !problems.length ? null : problems.every((p) => /kernel/.test(p)) ? (scheduled ? null : "Restart the server at a quiet time (about 2 minutes offline), or turn on the automatic 3am restart in Admin → Maintenance") : "Ask Claude to check the server's security settings");

  // The Security screen's hardening checklist and open ports (it used to come from the old Docker-era host agent).
  try {
    const allowed = fw === "firewalld" ? new Set([...sh("firewall-cmd", ["--list-ports"]).out.split(/\s+/).filter(Boolean), ...(sh("firewall-cmd", ["--list-services"]).out.split(/\s+/).includes("ssh") ? ["22/tcp"] : [])]) : new Set();
    const KNOWN = { "22/tcp": "SSH (keys only, fail2ban)", "5433/tcp": "Customer databases", "51820/udp": "Royal VPN (WireGuard)" };
    const ports = [...new Set(sh("ss", ["-H", "-ltnu"]).out.split("\n").map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 5)
      .filter((c) => !/^(127\.|\[::1\]|::1)/.test(c[4])).map((c) => `${c[4].split(":").pop()}/${c[0].startsWith("udp") ? "udp" : "tcp"}`))]
      .sort((a, b) => parseInt(a) - parseInt(b))
      .map((port) => {
        if (isRelayPort(port)) return { port, what: "Royal Chat calls (relay)", state: "Public" };
        return { port, what: KNOWN[port] ?? (allowed.has(port) ? "check this" : parseInt(port) >= 32768 ? "Outgoing connection — blocked from outside" : "Blocked by the firewall"), state: allowed.has(port) ? (KNOWN[port] ? "Public" : "OPEN") : "Private" };
      });
    const ok = (t, d, v) => ({ title: t, detail: d, ok: !!v });
    const pw = /^passwordauthentication (\S+)$/m.exec(sshd)?.[1] ?? "?", root = /^permitrootlogin (\S+)$/m.exec(sshd)?.[1] ?? "?";
    const hostChecks = [
      ok("SSH keys only", `PasswordAuthentication ${pw}`, pw === "no"),
      ok("Root can't log in with a password", `PermitRootLogin ${root}`, root !== "yes"),
      ok("Firewall on", fw ? `${fw} active` : "no firewall running", fw),
      ok("fail2ban active", banned ? `${banned} attackers blocked so far` : "sshd jail", exists("fail2ban") && unitActive("fail2ban")),
      ok("Automatic security updates", updates ? `${updates} on` : "off", updates),
      ok("Security updates installed", pending ? `${pending} waiting` : "none waiting", !pending),
      ok("Running the newest kernel", rebootNeeded ? `restart pending for ${newestKernel}${scheduled ? " (3am, automatic)" : ""}` : runningKernel, !rebootNeeded),
      ok("No unexpected open ports", ports.filter((x) => x.state === "OPEN").map((x) => x.port).join(", ") || `only SSH, customer databases, VPN${RELAY_PORTS.length ? " and Royal Chat calls" : ""}`, !ports.some((x) => x.state === "OPEN")),
    ];
    const f = /Currently failed:\s+(\d+)/.exec(sh("fail2ban-client", ["status", "sshd"]).out)?.[1];
    await fetch(`${base}/host-report`, { method: "POST", headers, signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ checks: hostChecks, ports, fail2ban: { recentBans: f && Number(f) > 0 ? { attempts: Number(f), source: "various" } : null } }) });
  } catch { /* the report is for the screen only; the checks above already went to Telegram */ }
}

// Forex AI's broker link (MetaAPI → EBC). The app pauses trading by itself while it's down; this tells the owner and,
// after 15 minutes down, restarts MetaAPI's connection once an hour (auto-fix "forex"). A wrong broker password
// can't be fixed here — the owner re-enters it in the MetaAPI dashboard.
if (OWNER_APPS.includes("forex-ai")) {
  const fx = Object.fromEntries((() => { try { return fs.readFileSync("/srv/forex-ai/.env.base", "utf8"); } catch { return ""; } })().split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
  const FX = "/var/lib/royalman/forex-broker.json";
  let fs0 = {}; try { fs0 = JSON.parse(fs.readFileSync(FX, "utf8")); } catch { /* first run */ }
  if (fx.METAAPI_TOKEN && fx.METAAPI_ACCOUNT_ID) {
    const api = `https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai/users/current/accounts/${fx.METAAPI_ACCOUNT_ID}`;
    let st = null;
    try { const r = await fetch(api, { headers: { "auth-token": fx.METAAPI_TOKEN }, signal: AbortSignal.timeout(15000) }); if (r.ok) st = await r.json(); } catch { /* MetaAPI unreachable: say so below */ }
    const connected = st?.state === "DEPLOYED" && st?.connectionStatus === "CONNECTED";
    const downSince = connected ? null : (fs0.downSince ?? now());
    let note = "";
    if (!connected && st && auto("forex") && Date.now() - new Date(downSince).getTime() > 15 * 60_000 && (!fs0.redeployAt || Date.now() - new Date(fs0.redeployAt).getTime() > 60 * 60_000)) {
      let ok = false;
      try { ok = (await fetch(`${api}/${st.state === "DEPLOYED" ? "redeploy" : "deploy"}`, { method: "POST", headers: { "auth-token": fx.METAAPI_TOKEN }, signal: AbortSignal.timeout(15000) })).status < 300; } catch { /* reported */ }
      repairs.push({ at: now(), what: "Restarted Forex AI's MetaAPI connection to the broker (it had been down over 15 minutes)", ok, by: "maintenance" });
      fs0.redeployAt = now(); note = " · connection restarted";
    }
    fs.writeFileSync(FX, JSON.stringify({ ...fs0, downSince }));
    add("forex", "Forex AI broker link", connected ? "ok" : st ? "bad" : "warn",
      connected ? `Connected to the broker (${st.server}) — trading can run` : st ? `MetaAPI can't reach the broker (${st.connectionStatus ?? st.state}) since ${new Date(downSince).toLocaleString("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })} — Forex AI has paused trading${note}` : "Couldn't ask MetaAPI right now",
      connected || !st ? null : "If it stays down: re-enter the MT5 master password at app.metaapi.cloud (pencil icon on the account) and check MetaAPI billing");
  }
}

// Alerts
{
  const tg = env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID;
  const mail = (env.RESEND_API_KEY || (env.MAILGUN_API_KEY && env.MAILGUN_DOMAIN)) && env.STAFF_EMAIL && env.MAIL_FROM;
  add("alerts", "Alert messages", tg || mail ? "ok" : "warn", [tg && "Telegram", mail && "email"].filter(Boolean).join(" and ") || "No channel set up",
    tg || mail ? null : "Add TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID to dashboard/api/.env.production");
}

// Push-to-deploy (scripts/linux/deploy.mjs, royalman-deploy.timer)
{
  let d = null;
  try { d = JSON.parse(fs.readFileSync("/var/lib/royalman/deploy.json", "utf8")); } catch {}
  const on = exists("royalman-deploy.timer") && unitActive("royalman-deploy.timer");
  if (!on) add("deploys", "Updates to the site", "off", "Automatic deploys are off — updates are installed from the laptop with the setup kit");
  else if (!d) add("deploys", "Updates to the site", "ok", `Watching GitHub (${env.DEPLOY_BRANCH || "main"}) every minute — nothing deployed yet`);
  else if (d.ok === false) add("deploys", "Updates to the site", "warn", `Last deploy${d.failed ? ` of ${String(d.failed).slice(0, 7)}` : ""} failed (the site kept the previous version): ${d.error}`, "Push a fix, or on the server: node /srv/royalman/app/scripts/linux/deploy.mjs --force");
  else add("deploys", "Updates to the site", "ok", `Live: ${String(d.live).slice(0, 7)} ${String(d.message ?? "").split("\n")[0].slice(0, 120)} — new commits on ${env.DEPLOY_BRANCH || "main"} deploy by themselves`);
}

// Report, and tell the owner about anything that newly went wrong
let reportFailing = null;
// Every text is clipped to what the API accepts, so one long line (a commit message, an error) can never get the
// whole report refused and the admin screen saying "Not reporting". If the API still refuses it, Telegram says why.
{
  const clip = (s, n) => (typeof s === "string" && s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const body = {
    checks: checks.slice(0, 60).map((c) => ({ ...c, key: clip(c.key, 40), title: clip(c.title, 120), detail: clip(String(c.detail ?? ""), 500), needsYou: clip(c.needsYou, 1000) })),
    repairs: repairs.slice(-100).map((r) => ({ ...r, what: clip(r.what, 200), detail: clip(r.detail, 500), by: clip(r.by, 40) })),
    host: clip(os.hostname(), 80),
  };
  let err = null;
  try { const r = await fetch(`${base}/maintenance-report`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) }); if (!r.ok) err = `${r.status} ${(await r.text()).slice(0, 300)}`; }
  catch (e) { err = String(e.message || e); }
  if (err && !state.reportFailing) await telegram(`⚠️ Maintenance ran but the admin screen refused its report: ${err}`);
  reportFailing = err;
}
const bad = checks.filter((c) => c.status === "bad").map((c) => c.key);
const fresh = bad.filter((k) => !(state.bad ?? []).includes(k));
const recovered = (state.bad ?? []).filter((k) => !bad.includes(k) && checks.some((c) => c.key === k));
if (fresh.length) await telegram(`🔴 Royalman server problem\n${checks.filter((c) => fresh.includes(c.key)).map((c) => `• ${c.title}: ${c.detail}`).join("\n")}`);
if (recovered.length) await telegram(`✅ Royalman back to normal\n${checks.filter((c) => recovered.includes(c.key)).map((c) => `• ${c.title}: ${c.detail}`).join("\n")}`);
fs.mkdirSync("/var/lib/royalman", { recursive: true });
fs.writeFileSync(STATE, JSON.stringify({ lastFull: now(), bad, ...(reportFailing ? { reportFailing } : {}), ...(apiRestartAt ? { apiRestartAt } : {}) }));
