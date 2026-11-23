// Five-field cron expressions ("minute hour day-of-month month day-of-week"), evaluated in Nigeria time (WAT,
// UTC+1 all year — no daylight saving). Supports *, numbers, ranges a-b, lists a,b and steps */n or a-b/n.
// Day-of-week 0 or 7 = Sunday. When both day fields are restricted, either may match (standard cron).
const WAT_MS = 60 * 60 * 1000;
const FIELDS = [["minute", 0, 59], ["hour", 0, 23], ["day of month", 1, 31], ["month", 1, 12], ["day of week", 0, 7]];

function parseField(src, [name, lo, hi]) {
  const set = new Set();
  for (const part of src.split(",")) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) throw new Error(`the ${name} part "${part}" isn't valid`);
    let [a, b] = m[1] === "*" ? [lo, hi] : m[1].split("-").map(Number);
    if (b === undefined) b = m[2] ? hi : a;
    const step = m[2] ? Number(m[2]) : 1;
    if (a < lo || b > hi || a > b || step < 1) throw new Error(`the ${name} must be between ${lo} and ${hi}`);
    for (let v = a; v <= b; v += step) set.add(name === "day of week" && v === 7 ? 0 : v);
  }
  return { set, any: src === "*" };
}

export function parseCron(expr) {
  const parts = String(expr || "").trim().split(/\s+/);
  if (parts.length !== 5) throw new Error("a schedule has 5 parts: minute hour day month weekday, e.g. \"0 9 * * 1-5\"");
  const [min, hour, dom, mon, dow] = parts.map((p, i) => parseField(p, FIELDS[i]));
  return { min, hour, dom, mon, dow, source: parts.join(" ") };
}

// The first run strictly after `after` (a Date), as a Date. Searches up to ~4 years ahead.
export function nextRun(cron, after = new Date()) {
  const c = typeof cron === "string" ? parseCron(cron) : cron;
  // Work in WAT wall-clock time by shifting the instant, using the UTC getters.
  let t = new Date(Math.floor((after.getTime() + WAT_MS) / 60000) * 60000 + 60000);
  for (let guard = 0; guard < 2_200_000; guard++) {
    if (!c.mon.set.has(t.getUTCMonth() + 1)) { t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1)); continue; }
    const domOk = c.dom.set.has(t.getUTCDate()), dowOk = c.dow.set.has(t.getUTCDay());
    const dayOk = c.dom.any && c.dow.any ? true : c.dom.any ? dowOk : c.dow.any ? domOk : domOk || dowOk;
    if (!dayOk) { t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1)); continue; }
    if (!c.hour.set.has(t.getUTCHours())) { t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), t.getUTCHours() + 1)); continue; }
    if (!c.min.set.has(t.getUTCMinutes())) { t = new Date(t.getTime() + 60000); continue; }
    return new Date(t.getTime() - WAT_MS);
  }
  throw new Error("this schedule never runs");
}

// Shortest gap between runs over the next few days, in minutes (to enforce the plan's fastest schedule).
export function shortestGapMinutes(cron, from = new Date()) {
  const c = typeof cron === "string" ? parseCron(cron) : cron;
  let prev = nextRun(c, from), gap = Infinity;
  for (let i = 0; i < 60; i++) {
    const n = nextRun(c, prev);
    gap = Math.min(gap, (n - prev) / 60000);
    prev = n;
    if (gap <= 1) break;
  }
  return gap;
}

// Plain-English description of common schedules (falls back to the expression).
export function describeCron(expr) {
  const s = String(expr).trim();
  const known = { "* * * * *": "every minute", "*/5 * * * *": "every 5 minutes", "*/15 * * * *": "every 15 minutes", "*/30 * * * *": "every 30 minutes", "0 * * * *": "every hour" };
  if (known[s]) return known[s];
  let m = /^(\d+) (\d+) \* \* \*$/.exec(s);
  if (m) return `every day at ${m[2].padStart(2, "0")}:${m[1].padStart(2, "0")}`;
  m = /^(\d+) (\d+) \* \* 1-5$/.exec(s);
  if (m) return `weekdays at ${m[2].padStart(2, "0")}:${m[1].padStart(2, "0")}`;
  return `cron "${s}"`;
}
