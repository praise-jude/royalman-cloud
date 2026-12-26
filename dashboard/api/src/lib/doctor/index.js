// AI Website Doctor — the engine (migration 049). Runs in the admin worker every minute:
//   - every hosting website is watched automatically; customers can add any other website (public checks only until
//     they prove they own it: a TXT record or a file).
//   - quick checks (availability, SSL) on each site's interval; a full diagnostic once a day (and on demand).
//   - issues are kept open while a check confirms them and resolved when it stops; new critical ones and a site going
//     down/up are sent to the customer (email, dashboard, WhatsApp when linked).
//   - repairs (repairs.js) run one at a time: restore point → apply → verify → keep, or undo by itself. "auto" repairs
//     may start by themselves (owner's settings), the rest wait for an approval. Everything is written to the audit trail.
import crypto from "node:crypto";
import { scan as runScan, normaliseDomain } from "./scan.js";
import { ACTIONS, REPAIRS, UNDO } from "./repairs.js";
import { createDoctorAI } from "./ai.js";
import { ALWAYS_AUTO, doctorPlan, enforceDoctorLimits } from "./plans.js";
import { DANGEROUS, safetyCheck } from "../client-reports.js";
import { sendWeekly } from "./weekly.js";

export const INTERVALS = [5, 15, 30, 60, 1440];
const QUICK_CODES = new Set(["dns_missing", "dns_private", "site_down", "redirect_loop", "no_https", "home_4xx", "slow_response", "ssl_invalid", "ssl_expiring"]);
export const DEFAULT_SETTINGS = { repairs: Object.fromEntries(Object.entries(REPAIRS).map(([k, r]) => [k, r.mode])), maxSites: 20, scansPerDay: 30, defaultInterval: 15, enabled: true };
export const newVerifyToken = () => crypto.randomBytes(12).toString("hex");

export function createDoctor({ db, cfg, log, queue = null, jobs = null, cdn = null, notify = null, ai = createDoctorAI(cfg), net = undefined, now = () => Date.now(), runner = runScan, safety = (domain) => safetyCheck({ cfg }, domain) }) {
  const at = () => new Date(now()).toISOString();
  async function settings() {
    const v = (await db.query("SELECT value FROM settings WHERE key = 'doctor'")).rows[0]?.value ?? {};
    return { ...DEFAULT_SETTINGS, ...v, repairs: { ...DEFAULT_SETTINGS.repairs, ...(v.repairs ?? {}) } };
  }
  const modeOf = (s, code) => s.repairs[code] ?? REPAIRS[code]?.mode ?? "off";

  // The hosting side of a site we host (null otherwise, or when the account isn't active).
  async function hostingOf(site) {
    if (!site.hosting_site_id) return null;
    const { rows: [h] } = await db.query(`SELECT h.*, s.id AS svc_id, s.account, s.status AS svc_status, s.plan_id, p.storage_gb FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id
      JOIN hosting_plans p ON p.id = s.plan_id WHERE h.id = $1`, [site.hosting_site_id]);
    if (!h || h.svc_status !== "active" || !h.account) return null;
    return { site: h, svc: { id: h.svc_id, account: h.account, plan_id: h.plan_id } };
  }

  // One scan, stored. kind: quick (availability + SSL) or full (everything).
  async function scanSite(siteId, kind = "full") {
    const { rows: [site] } = await db.query("SELECT * FROM doctor_sites WHERE id = $1", [siteId]);
    if (!site) throw new Error("site not found");
    const { rows: [sc] } = await db.query("INSERT INTO doctor_scans (site_id, kind) VALUES ($1,$2) RETURNING id", [site.id, kind]);
    try {
      const h = await hostingOf(site);
      let hosted = null;
      if (h) {
        const { rows: [prev] } = await db.query("SELECT 1 FROM hosting_deploys WHERE site_id = $1 AND status = 'ready' AND kind <> 'preview' AND release IS NOT NULL AND release <> $2 LIMIT 1", [h.site.id, h.site.git_release ?? ""]).catch(() => ({ rows: [] }));
        hosted = { cdn: !!h.site.cdn, git: !!h.site.git_repo, static: !h.site.git_runtime || h.site.git_runtime === "static", canRollback: !!prev && !!h.site.git_repo,
          deployFailed: h.site.git_status === "failed" ? h.site.git_error || "see the deploy log" : null,
          inspect: queue?.enabled ? async () => { const r = await queue.run({ action: "doctor_inspect", user: h.svc.account, domain: h.site.domain }); return { ...r, diskPct: h.site && r.diskMb != null ? Math.round((r.diskMb / (Number(h.site.storage_gb || 10) * 1024)) * 100) : 0 }; } : null };
      }
      const { rows: [dom] } = await db.query("SELECT expires_at FROM customer_domains WHERE customer_id = $1 AND name = $2", [site.customer_id, site.domain.replace(/^www\./, "")]).catch(() => ({ rows: [] }));
      // The last full scan's home page (to see what changed) and the outside scripts the owner accepted.
      const { rows: [prevScan] } = kind === "full" ? await db.query("SELECT summary->'facts'->'fingerprint' AS fp FROM doctor_scans WHERE site_id = $1 AND kind = 'full' AND status = 'done' ORDER BY started_at DESC LIMIT 1", [site.id]) : { rows: [] };
      const r = await runner(site.domain, { full: kind === "full", allowPrivate: !!h || !!site.verified_at, hosted, extra: { domainExpiresAt: dom?.expires_at ?? null, previous: prevScan?.fp ?? null, knownScripts: site.known_scripts ?? null }, ...(net ? { net } : {}) });
      // The first full scan's outside scripts are the owner's; later ones are asked about ("These are mine").
      if (kind === "full" && site.known_scripts == null && r.facts?.fingerprint) await db.query("UPDATE doctor_sites SET known_scripts = $2 WHERE id = $1", [site.id, JSON.stringify(r.facts.fingerprint.scripts)]);
      // Every full scan asks Google whether the website is on its dangerous list. No answer isn't "safe": a warning
      // already open stays open until Google says the website is clean.
      if (kind === "full") {
        const verdict = await safety(site.domain);
        const open = verdict === null && (await db.query("SELECT 1 FROM doctor_issues WHERE site_id = $1 AND code = $2 AND status = 'open'", [site.id, DANGEROUS.code])).rows.length > 0;
        if (verdict === "flagged" || open) { r.issues.unshift({ ...DANGEROUS }); r.health = Math.min(r.health ?? 20, 20); }
      }
      await record(site, r, kind);
      await db.query("UPDATE doctor_scans SET status = 'done', health = $2, summary = $3, finished_at = now() WHERE id = $1", [sc.id, kind === "full" ? r.health : null, JSON.stringify({ status: r.status, responseMs: r.responseMs, issues: r.issues.map((i) => ({ code: i.code, severity: i.severity })), facts: r.facts })]);
      if (kind === "full") await autoRepairs(site.id);
      return r;
    } catch (e) {
      await db.query("UPDATE doctor_scans SET status = 'failed', error = $2, finished_at = now() WHERE id = $1", [sc.id, String(e.message).slice(0, 300)]);
      throw e;
    }
  }

  // Issues found → open (or kept open); no longer found → resolved. Status changes and new critical issues → the customer.
  async function record(site, r, kind) {
    const t = at();
    const found = new Set(r.issues.map((i) => i.code));
    // Without a paid plan the report is locked, so the messages mustn't say what's wrong either.
    const locked = (await doctorPlan(db, site.customer_id)).plan === "free";
    const page = `${cfg.portalUrl || ""}/account/doctor`;
    for (const i of r.issues) {
      const { rows: [row] } = await db.query(`INSERT INTO doctor_issues (site_id, code, severity, title, description, cause, evidence, affected, repair, advice)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (site_id, code) WHERE status = 'open'
        DO UPDATE SET severity = EXCLUDED.severity, title = EXCLUDED.title, description = EXCLUDED.description, cause = EXCLUDED.cause, evidence = EXCLUDED.evidence, repair = EXCLUDED.repair, advice = EXCLUDED.advice, last_seen = now()
        RETURNING id, (xmax = 0) AS fresh`, [site.id, i.code, i.severity, i.title, i.description, i.cause ?? null, JSON.stringify(i.evidence ?? {}), i.affected ?? site.domain, i.repair ?? null, i.advice ?? null]);
      if (row?.fresh && i.severity === "critical") await notify?.(site.customer_id, "doctor_issue", locked ? `${site.domain}: a serious problem was found` : `${site.domain}: ${i.title}`,
        locked ? `Website Doctor found a serious problem on ${site.domain}.\n\nChoose a Website Doctor plan to see what it is and have it fixed: ${page}` : `${i.description}\n\nSee the diagnosis and the fix: ${page}`,
        locked ? `doctor_issue:${site.id}:${t.slice(0, 10)}` : `doctor_issue:${row.id}`).catch(() => {}); // locked: one a day per website, they'd all read the same
    }
    const scope = kind === "full" ? null : [...QUICK_CODES];
    const { rows: open } = await db.query("SELECT id, code FROM doctor_issues WHERE site_id = $1 AND status = 'open'", [site.id]);
    for (const o of open) if (!found.has(o.code) && (!scope || scope.includes(o.code))) await db.query("UPDATE doctor_issues SET status = 'resolved', resolved_at = now() WHERE id = $1", [o.id]);
    const ok = r.status === "online" || r.status === "degraded";
    await db.query(`UPDATE doctor_sites SET status = $2, response_ms = $3, checks_total = checks_total + 1, checks_ok = checks_ok + $4, last_quick_at = $5,
      ${kind === "full" ? "last_full_at = $5, health = $6," : ""} down_since = CASE WHEN $2 = 'offline' THEN COALESCE(down_since, $5::timestamptz) ELSE NULL END WHERE id = $1`,
      kind === "full" ? [site.id, r.status, r.responseMs, ok ? 1 : 0, t, r.health] : [site.id, r.status, r.responseMs, ok ? 1 : 0, t]);
    // Down and back up (websites we host already get these from the uptime promise).
    if (!site.hosting_site_id) {
      if (r.status === "offline" && site.status !== "offline") await notify?.(site.customer_id, "doctor_down", `${site.domain} is down`, locked ? `${site.domain} stopped answering.\n\nChoose a Website Doctor plan to see why and have it fixed: ${page}` : `${site.domain} stopped answering. ${r.issues.find((i) => i.severity === "critical")?.description ?? ""}\n\nDiagnosis: ${page}`, `doctor_down:${site.id}:${t.slice(0, 16)}`).catch(() => {});
      if (ok && site.status === "offline") await notify?.(site.customer_id, "doctor_up", `${site.domain} is back online`, `${site.domain} is answering again.`, `doctor_up:${site.id}:${t.slice(0, 16)}`).catch(() => {});
    }
  }

  // Repairs the owner allowed to start by themselves (not twice for the same issue within 6 hours).
  async function autoRepairs(siteId) {
    const s = await settings();
    const { rows: [owner] } = await db.query("SELECT customer_id FROM doctor_sites WHERE id = $1", [siteId]);
    const plan = owner ? await doctorPlan(db, owner.customer_id) : null;
    const { rows } = await db.query(`SELECT i.*, d.customer_id FROM doctor_issues i JOIN doctor_sites d ON d.id = i.site_id WHERE i.site_id = $1 AND i.status = 'open' AND i.repair IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM doctor_repairs r WHERE r.issue_id = i.id AND r.created_at > now() - interval '6 hours')`, [siteId]);
    // Automatic repairs are a Pro feature — except restarting a stopped website, which keeps everyone online.
    for (const i of rows) if (modeOf(s, i.repair) === "auto" && (plan?.autoRepairs || ALWAYS_AUTO.has(i.repair))) await request(i.id, { by: "doctor (automatic)", approved: true });
  }

  // A repair for an issue: queued when allowed (or approved), else waiting for approval.
  async function request(issueId, { by, approved = false } = {}) {
    const { rows: [i] } = await db.query("SELECT i.*, d.customer_id FROM doctor_issues i JOIN doctor_sites d ON d.id = i.site_id WHERE i.id = $1", [issueId]);
    if (!i || i.status !== "open") throw Object.assign(new Error("this issue is no longer open"), { statusCode: 409 });
    if (!i.repair || !REPAIRS[i.repair]) throw Object.assign(new Error("there's no automatic repair for this issue — follow the advice shown"), { statusCode: 400 });
    const s = await settings();
    const mode = modeOf(s, i.repair);
    if (mode === "off") throw Object.assign(new Error("this repair is switched off by Royalman Cloud"), { statusCode: 403 });
    const { rows: [busy] } = await db.query("SELECT id FROM doctor_repairs WHERE issue_id = $1 AND status IN ('needs_approval','queued','running')", [i.id]);
    if (busy) return busy.id;
    const go = mode === "auto" || approved;
    const { rows: [r] } = await db.query(`INSERT INTO doctor_repairs (site_id, issue_id, customer_id, code, status, stage, plan, approved_by, approved_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [i.site_id, i.id, i.customer_id, i.repair, go ? "queued" : "needs_approval", go ? "queued" : "waiting for approval", REPAIRS[i.repair].plan, go ? by : null, go ? at() : null]);
    return r.id;
  }
  async function approve(repairId, by) {
    const { rowCount } = await db.query("UPDATE doctor_repairs SET status = 'queued', stage = 'queued', approved_by = $2, approved_at = now() WHERE id = $1 AND status = 'needs_approval'", [repairId, by]);
    if (!rowCount) throw Object.assign(new Error("this repair isn't waiting for approval"), { statusCode: 409 });
  }

  // Runs queued repairs (each claimed by one worker only).
  async function runRepairs(limit = 3) {
    let n = 0;
    for (let k = 0; k < limit; k++) {
      const { rows: [r] } = await db.query(`UPDATE doctor_repairs SET status = 'running', stage = 'preparing backup', started_at = now()
        WHERE id = (SELECT id FROM doctor_repairs WHERE status = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
      if (!r) break;
      await execute(r); n++;
    }
    return n;
  }
  async function execute(r) {
    const steps = [];
    const step = async (stage, text, ok = true) => { steps.push({ at: at(), stage, text, ok }); await db.query("UPDATE doctor_repairs SET stage = $2, steps = $3 WHERE id = $1", [r.id, stage, JSON.stringify(steps)]); };
    const { rows: [site] } = await db.query("SELECT * FROM doctor_sites WHERE id = $1", [r.site_id]);
    try {
      const h = site && await hostingOf(site);
      if (!h) throw new Error("this repair needs a website hosted on Royalman Cloud with an active plan");
      if (!queue?.enabled) throw new Error("the server's repair runner isn't available");
      const { rows: [last] } = await db.query("SELECT summary FROM doctor_scans WHERE site_id = $1 AND kind = 'full' AND status = 'done' ORDER BY started_at DESC LIMIT 1", [site.id]);
      const t = { site, hosting: h, queue, jobs, cdn, db, lastFacts: last?.summary?.facts, check: (kind) => runScan(site.domain, { full: kind === "full", allowPrivate: true, hosted: { cdn: h.site.cdn, static: true }, ...(net ? { net } : {}) }) };
      await step("diagnosing", `Problem: ${REPAIRS[r.code].title} for ${site.domain}`);
      await step("generating solution", r.plan);
      const out = await ACTIONS[r.code](t);
      await db.query("UPDATE doctor_repairs SET backup = $2 WHERE id = $1", [r.id, JSON.stringify(out.backup ?? null)]);
      await step("preparing backup", out.backup ? `Restore point kept: ${JSON.stringify(out.backup).slice(0, 300)}` : "Nothing to back up for this repair (it changes no files)");
      await step("deploying", out.note);
      await step("verifying", "Checking the website again…");
      let ok = false;
      for (let tries = 0; tries < 3 && !ok; tries++) { ok = await out.verify().catch(() => false); if (!ok && tries < 2) await new Promise((res) => setTimeout(res, verifyWaitMs)); }
      if (!ok) {
        if (out.undo) { await out.undo(); await step("rolled back", "The check after the repair didn't pass, so the change was undone. The website is as it was.", false); }
        else await step("failed", "The check after the repair didn't pass. This repair changes nothing that needs undoing.", false);
        await db.query("UPDATE doctor_repairs SET status = $2, verified = false, error = 'verification failed', finished_at = now() WHERE id = $1", [r.id, out.undo ? "rolled_back" : "failed"]);
      } else {
        await step("completed", "Verified: the check passes now");
        await db.query("UPDATE doctor_repairs SET status = 'done', verified = true, finished_at = now() WHERE id = $1", [r.id]);
      }
      await scanSite(site.id, "full").catch(() => {});
      const locked = (await doctorPlan(db, r.customer_id)).plan === "free";
      await notify?.(r.customer_id, "doctor_repair", `${site.domain}: ${locked ? "repair" : REPAIRS[r.code].title} — ${ok ? "done" : "undone"}`, ok ? (locked ? "The repair worked and was checked." : `The repair worked and was checked: ${out.note}.`) : "The repair didn't pass its check, so it was undone and the website is as it was before. Our team can look at it.", `doctor_repair:${r.id}`).catch(() => {});
    } catch (e) {
      await step("failed", String(e.message).slice(0, 300), false);
      await db.query("UPDATE doctor_repairs SET status = 'failed', verified = false, error = $2, finished_at = now() WHERE id = $1", [r.id, String(e.message).slice(0, 300)]);
      log?.warn({ err: e.message, repair: r.id }, "doctor repair failed");
    }
  }
  let verifyWaitMs = 20_000, lastEnforce = 0, lastWeekly = 0;

  // "Roll back" on a finished repair: undo it from its restore point.
  async function rollback(repairId, by) {
    const { rows: [r] } = await db.query("SELECT * FROM doctor_repairs WHERE id = $1", [repairId]);
    if (!r || r.status !== "done") throw Object.assign(new Error("only a finished repair can be rolled back"), { statusCode: 409 });
    if (!UNDO[r.code]) throw Object.assign(new Error("this repair changed nothing that can be undone (it was a restart or a cache clear)"), { statusCode: 400 });
    const { rows: [site] } = await db.query("SELECT * FROM doctor_sites WHERE id = $1", [r.site_id]);
    const h = await hostingOf(site);
    if (!h) throw Object.assign(new Error("the website's hosting isn't active"), { statusCode: 409 });
    await UNDO[r.code]({ site, hosting: h, queue, jobs, cdn, db }, r.backup ?? {});
    const steps = [...(r.steps ?? []), { at: at(), stage: "rolled back", text: `Undone by ${by}`, ok: true }];
    await db.query("UPDATE doctor_repairs SET status = 'rolled_back', steps = $2 WHERE id = $1", [r.id, JSON.stringify(steps)]);
    await scanSite(site.id, "full").catch(() => {});
  }

  // Every active hosting website is watched without the customer doing anything.
  async function syncHosted() {
    await db.query(`INSERT INTO doctor_sites (customer_id, domain, hosting_site_id, verify_token, verified_at, interval_min)
      SELECT s.customer_id, h.domain, h.id, md5(random()::text), now(), 15 FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id
      WHERE h.status = 'active' AND s.status = 'active' AND (h.temporary OR h.cf_status = 'active')
      ON CONFLICT (customer_id, domain) DO UPDATE SET hosting_site_id = EXCLUDED.hosting_site_id, verified_at = COALESCE(doctor_sites.verified_at, now())`);
  }

  // The worker: hosting sites synced, due checks run, queued repairs run.
  async function tick() {
    const s = await settings();
    if (!s.enabled) return;
    const t = at();
    await syncHosted();
    // Plans: once an hour every customer's websites are brought within their plan (a plan that ended pauses extras).
    if (!lastEnforce || now() - lastEnforce > 3600_000) {
      lastEnforce = now();
      const { rows: owners } = await db.query("SELECT DISTINCT customer_id FROM doctor_sites");
      for (const o of owners) await enforceDoctorLimits(db, o.customer_id).catch(() => {});
    }
    const { rows: quick } = await db.query(`SELECT id FROM doctor_sites WHERE NOT paused AND (last_quick_at IS NULL OR last_quick_at < $1::timestamptz - make_interval(mins => interval_min)) ORDER BY last_quick_at NULLS FIRST LIMIT 10`, [t]);
    for (const q of quick) await scanSite(q.id, "quick").catch((e) => log?.warn({ err: e.message, site: q.id }, "doctor quick check failed"));
    const { rows: full } = await db.query("SELECT id FROM doctor_sites WHERE NOT paused AND (last_full_at IS NULL OR last_full_at < $1::timestamptz - interval '1 day') ORDER BY last_full_at NULLS FIRST LIMIT 2", [t]);
    for (const f of full) await scanSite(f.id, "full").catch((e) => log?.warn({ err: e.message, site: f.id }, "doctor full scan failed"));
    await runRepairs();
    // The weekly health email (Mondays; at most every 10 minutes, a few customers each time).
    if (now() - lastWeekly > 600_000) { lastWeekly = now(); await sendWeekly({ db, cfg, notify, log }, now()).catch((e) => log?.warn({ err: e.message }, "doctor weekly email failed")); }
    await db.query("INSERT INTO settings (key, value) VALUES ('doctor_worker', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ at: t, quick: quick.length, full: full.length })]);
  }
  let timer = null, busy = false;
  return {
    settings, scanSite, request, approve, runRepairs, rollback, syncHosted, tick, ai, normaliseDomain, weekly: () => sendWeekly({ db, cfg, notify, log }, now()),
    set verifyWaitMs(v) { verifyWaitMs = v; },
    start(ms = 60_000) { timer = setInterval(() => { if (busy) return; busy = true; tick().catch((e) => log?.warn({ err: e.message }, "doctor worker failed")).finally(() => { busy = false; }); }, ms); timer.unref?.(); },
    stop() { clearInterval(timer); },
  };
}
