// Scheduled jobs for hosted apps (like Railway cron): each app may list up to 10 jobs in stack_config.jobs —
// { id, name, schedule: "m h dom mon dow" (server time, Africa/Lagos), command }. Every minute the runner starts the
// jobs that are due, in the app's live release folder with the app's own environment; output goes to the app's log
// (prefixed with the job name). One run of a job at a time; a failure alerts the app's owner (lib/app-alerts.js).
// Last results are kept in settings.app_job_runs for the dashboard.
import fs from "node:fs";
import path from "node:path";

const FIELDS = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]]; // minute hour day-of-month month day-of-week (0 and 7 = Sunday)

// Parses one cron field into the set of allowed values; throws on anything it doesn't understand.
function field(text, [min, max]) {
  const out = new Set();
  for (const part of text.split(",")) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) throw new Error(`"${part}" is not a valid schedule field`);
    let [lo, hi] = m[1] === "*" ? [min, max] : m[1].split("-").map(Number);
    if (hi === undefined) hi = m[2] ? max : lo;
    const step = m[2] ? Number(m[2]) : 1;
    if (lo < min || hi > max || lo > hi || step < 1) throw new Error(`"${part}" is outside ${min}–${max}`);
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

export function parseSchedule(expr) {
  const parts = String(expr).trim().split(/\s+/);
  if (parts.length !== 5) throw new Error("a schedule has 5 parts: minute hour day month weekday (e.g. 0 2 * * * = every day at 02:00)");
  const [mi, h, dom, mon, dow] = parts.map((p, i) => field(p, FIELDS[i]));
  if (dow.has(7)) dow.add(0);
  const domAny = parts[2] === "*", dowAny = parts[4] === "*";
  return (d) => mi.has(d.getMinutes()) && h.has(d.getHours()) && mon.has(d.getMonth() + 1)
    // standard cron: when both day fields are restricted, either may match
    && (domAny && dowAny ? true : domAny ? dow.has(d.getDay()) : dowAny ? dom.has(d.getDate()) : dom.has(d.getDate()) || dow.has(d.getDay()));
}

export function createJobRunner({ db, runtime, envFor, alerts, log }) {
  const running = new Set(); // `${appId}|${jobId}`
  let lastMinute = null;

  async function saveRun(appId, jobId, result) {
    await db.query(
      `INSERT INTO settings (key, value) VALUES ('app_job_runs', jsonb_build_object($1::text, jsonb_build_object($2::text, $3::jsonb)))
       ON CONFLICT (key) DO UPDATE SET value = settings.value || jsonb_build_object($1::text, COALESCE(settings.value->$1, '{}'::jsonb) || jsonb_build_object($2::text, $3::jsonb))`,
      [appId, jobId, JSON.stringify(result)]);
  }

  async function runJob(app, job, trigger = "schedule") {
    const key = `${app.id}|${job.id}`;
    const cur = runtime.current(app.id);
    if (running.has(key)) return { skipped: "still running" };
    if (!cur || !fs.existsSync(cur.dir)) return { skipped: "the app has no live release" };
    running.add(key);
    const started = Date.now();
    const logPath = runtime.logFile(app.id, cur.sha);
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    const out = fs.createWriteStream(logPath, { flags: "a" });
    out.on("error", (e) => log?.warn({ app: app.id, err: e.message }, "job log not writable"));
    const line = (l) => out.write(`[job ${job.name}] ${l}\n`);
    line(`start (${trigger}): ${job.command}`);
    try {
      const env = runtime.appEnv({ ...(await envFor(app)), HOST: "127.0.0.1" });
      await runtime.exec(job.command, { cwd: cur.dir, env, onLine: line, timeoutMs: 15 * 60 * 1000 });
      line(`done in ${Math.round((Date.now() - started) / 1000)}s`);
      const r = { at: new Date(started).toISOString(), ok: true, seconds: Math.round((Date.now() - started) / 1000), trigger };
      await saveRun(app.id, job.id, r);
      return r;
    } catch (e) {
      line(`FAILED: ${e.message}`);
      const r = { at: new Date(started).toISOString(), ok: false, seconds: Math.round((Date.now() - started) / 1000), error: e.message.slice(0, 500), trigger };
      await saveRun(app.id, job.id, r);
      alerts?.jobFailed?.(app, job, e.message).catch(() => {});
      return r;
    } finally {
      await new Promise((r) => out.end(r)); // the log is complete before the run counts as finished
      running.delete(key);
    }
  }

  async function tick(now = new Date()) {
    const minute = Math.floor(now.getTime() / 60000);
    if (minute === lastMinute) return;
    lastMinute = minute;
    const { rows } = await db.query("SELECT * FROM apps WHERE status NOT IN ('draft','stopped') AND jsonb_array_length(COALESCE(stack_config->'jobs', '[]'::jsonb)) > 0");
    for (const app of rows) {
      for (const job of app.stack_config.jobs) {
        let due = false;
        try { due = parseSchedule(job.schedule)(now); } catch { continue; }
        if (due) runJob(app, job).catch((e) => log?.warn({ app: app.id, job: job.name, err: e.message }, "job runner error"));
      }
    }
  }

  let timer = null;
  return {
    tick, runJob,
    start() { timer = setInterval(() => tick().catch((e) => log?.warn({ err: e.message }, "job tick failed")), 15_000); timer.unref?.(); },
    stop() { clearInterval(timer); },
  };
}
