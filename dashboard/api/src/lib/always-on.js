// Settings for long-running, stateful apps such as a trading bot (docs/FOREX_AI_HOSTING.md). All live in the app's
// stack_config and are off unless set:
//   singleInstance  — deploys stop the old process completely before the new one starts (two copies of a trading bot
//                     would place every trade twice). The new version is still built while the old one serves.
//   healthGraceSec  — how long a new version may take to pass its health check (default: healthTries × interval).
//   noDeployHours   — [{ days: "mon-fri", from: "07:00", to: "11:00" }] in UTC: deploys, rollbacks and dashboard
//                     restarts are refused inside these windows; auto-deploy waits until the window ends.
//   monitor         — health endpoints watched every few minutes (lib/app-monitor.js).
const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_LABEL = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// "mon-fri", "sat,sun", "daily" → set of weekday numbers (0 = Sunday). Throws on anything else.
export function parseDays(text) {
  const s = String(text ?? "").trim().toLowerCase();
  if (s === "daily" || s === "*") return new Set([0, 1, 2, 3, 4, 5, 6]);
  const out = new Set();
  for (const part of s.split(",")) {
    const [a, b] = part.split("-").map((p) => DAY_NAMES.indexOf(p.trim()));
    if (a < 0 || (part.includes("-") && b < 0)) throw new Error(`unknown days "${text}" — use e.g. mon-fri, sat,sun or daily`);
    if (!part.includes("-")) { out.add(a); continue; }
    for (let d = a; ; d = (d + 1) % 7) { out.add(d); if (d === b) break; }
  }
  return out;
}

// "07:00" → minutes after midnight; "24:00" is allowed as an end time.
export function parseHHMM(text) {
  const m = /^([01]\d|2[0-4]):([0-5]\d)$/.exec(String(text ?? "").trim());
  if (!m || (m[1] === "24" && m[2] !== "00")) throw new Error(`time "${text}" must look like 07:00 (UTC)`);
  return Number(m[1]) * 60 + Number(m[2]);
}

const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const describeWindow = (w) => `${w.from}–${w.to} UTC ${String(w.days).toLowerCase() === "daily" ? "daily" : String(w.days).replace(/\w+/g, (d) => DAY_LABEL[DAY_NAMES.indexOf(d.toLowerCase())] ?? d)}`;

// The no-deploy window `now` falls in, or null. A window may cross midnight (from 22:00 to 02:00).
export function deployBlock(app, now = new Date()) {
  const windows = app?.stack_config?.noDeployHours;
  if (!Array.isArray(windows)) return null;
  const day = now.getUTCDay(), min = now.getUTCHours() * 60 + now.getUTCMinutes();
  for (const w of windows) {
    let days, from, to;
    try { days = parseDays(w.days); from = parseHHMM(w.from); to = parseHHMM(w.to); } catch { continue; }
    const at = (dayOffset, m) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + dayOffset, 0, m));
    let until = null;
    if (from < to) { if (days.has(day) && min >= from && min < to) until = at(0, to); }
    else if (from > to) {
      if (days.has(day) && min >= from) until = at(1, to);
      else if (days.has((day + 6) % 7) && min < to) until = at(0, to);
    }
    if (until) return { window: w, text: describeWindow(w), until, untilText: `${hhmm(until.getUTCHours() * 60 + until.getUTCMinutes())} UTC` };
  }
  return null;
}

// Refuses a deploy/rollback/restart inside a no-deploy window (409, with when it is allowed again).
export function assertDeployAllowed(app, what = "deploys", now = new Date()) {
  const block = deployBlock(app, now);
  if (!block) return;
  const e = new Error(`${app.name}: ${what} are paused during ${block.text} — try again after ${block.untilText}`);
  e.statusCode = 409;
  throw e;
}

// Health-check tries for one app: its own grace period if set, else the platform default.
export function healthTriesFor(app, cfg) {
  const tries = cfg.healthTries ?? 30, interval = cfg.healthIntervalMs ?? 2000;
  const grace = Number(app?.stack_config?.healthGraceSec);
  return grace > 0 && interval > 0 ? Math.max(1, Math.ceil((grace * 1000) / interval)) : tries;
}

// One click on the app's Always-on card: everything docs/FOREX_AI_HOSTING.md § 2 asks for.
export const PRESETS = {
  "forex-ai": {
    singleInstance: true,
    healthGraceSec: 300,
    noDeployHours: [{ days: "mon-fri", from: "07:00", to: "11:00" }], // London breakout
    monitor: { preset: "forex-ai" },
  },
};
