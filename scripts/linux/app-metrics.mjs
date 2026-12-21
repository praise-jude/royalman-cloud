// Admin → My apps → Metrics: one reading per app every time maintenance runs (every 2 minutes, as root) — CPU, memory,
// restarts — kept for 24 hours in /var/lib/royalman/app-metrics.json, which the API reads (it can't ask systemd as root).
// CPU comes from the service's cgroup (cpuacct.usage, nanoseconds) or, when that isn't there, from its processes.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { APP_METRICS_FILE, OWNER_APPS } from "../../dashboard/api/src/lib/hosting-config.js";

const DAY = 24 * 3600_000;
const CLK_TCK = 100;

function cpuNs(unit, fsys) {
  const acct = `/sys/fs/cgroup/cpu,cpuacct/system.slice/${unit}.service/cpuacct.usage`;
  try { return Number(fsys.readFileSync(acct, "utf8").trim()); } catch { /* not accounted */ }
  try {
    const pids = fsys.readFileSync(`/sys/fs/cgroup/systemd/system.slice/${unit}.service/cgroup.procs`, "utf8").split("\n").filter(Boolean);
    let ticks = 0;
    for (const pid of pids) {
      try { const f = fsys.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").pop().split(" "); ticks += Number(f[11]) + Number(f[12]); } catch { /* gone */ }
    }
    return ticks * (1e9 / CLK_TCK);
  } catch { return null; }
}

export function showUnit(unit, run = (c, a) => execFileSync(c, a, { encoding: "utf8", timeout: 5000 })) {
  const out = run("systemctl", ["show", `${unit}.service`, "-p", "ActiveState", "-p", "MemoryCurrent", "-p", "NRestarts", "-p", "ActiveEnterTimestamp"]);
  return Object.fromEntries(String(out).trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

// Adds one reading per app. `deps` lets tests replace the system.
export function sampleApps({ now = Date.now(), file = APP_METRICS_FILE, fsys = fs, show = showUnit } = {}) {
  let data = {};
  try { data = JSON.parse(fsys.readFileSync(file, "utf8")); } catch { /* first run */ }
  for (const a of Object.values(OWNER_APPS)) {
    let s;
    try { s = show(a.unit); } catch { continue; }
    const cur = data[a.unit] ?? { points: [] }, ns = cpuNs(a.unit, fsys), mem = Number(s.MemoryCurrent);
    const cpu = ns != null && cur.lastNs != null && cur.lastAt && ns >= cur.lastNs ? Math.round(((ns - cur.lastNs) / ((now - cur.lastAt) * 1e6)) * 1000) / 10 : null;
    const up = s.ActiveState === "active";
    cur.points = [...cur.points.filter((p) => p.t > now - DAY), { t: now, up, cpu: up ? cpu : null, mem: up && Number.isFinite(mem) ? mem : null, restarts: Number(s.NRestarts) || 0 }];
    Object.assign(cur, { lastNs: ns, lastAt: now, since: up ? s.ActiveEnterTimestamp || null : null });
    data[a.unit] = cur;
  }
  fsys.writeFileSync(`${file}.tmp`, JSON.stringify(data));
  fsys.renameSync(`${file}.tmp`, file);
  return data;
}
