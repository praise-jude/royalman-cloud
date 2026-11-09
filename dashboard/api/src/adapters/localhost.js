// Host metrics without Prometheus: read directly from this machine (Windows PC or Linux VPS).
// CPU is sampled every 5 minutes into a 24h rolling series; memory and disk are read on demand.
import os from "node:os";
import fs from "node:fs";

const series = [];
let last = os.cpus().map((c) => c.times);

function cpuPctSince(prev) {
  const now = os.cpus().map((c) => c.times);
  let idle = 0, total = 0;
  now.forEach((t, i) => {
    const p = prev[i] ?? t;
    const d = (k) => t[k] - p[k];
    idle += d("idle");
    total += d("user") + d("nice") + d("sys") + d("irq") + d("idle");
  });
  return { pct: total > 0 ? 100 * (1 - idle / total) : 0, now };
}

// Linux: memory as the kernel counts it — page cache is reclaimable, so "used" = MemTotal − MemAvailable.
function linuxMemory() {
  try {
    const m = Object.fromEntries(fs.readFileSync("/proc/meminfo", "utf8").split("\n").map((l) => /^(\w+):\s+(\d+)/.exec(l)).filter(Boolean).map((x) => [x[1], Number(x[2]) * 1024]));
    return { memUsed: m.MemTotal - m.MemAvailable, memTotal: m.MemTotal, swapUsed: m.SwapTotal - m.SwapFree };
  } catch { return null; }
}

export function startLocalSampler() {
  const sample = () => {
    const r = cpuPctSince(last);
    last = r.now;
    series.push({ t: Date.now(), v: Math.round(r.pct) });
    while (series.length > 288) series.shift();
  };
  setTimeout(sample, 2000).unref?.();
  setInterval(sample, 5 * 60 * 1000).unref?.();
}

export async function localHostMetrics() {
  const snap = os.cpus().map((c) => c.times);
  await new Promise((r) => setTimeout(r, 400));
  const { pct } = cpuPctSince(snap);
  let diskUsed = null, diskTotal = null;
  try {
    const st = fs.statfsSync(process.platform === "win32" ? "C:\\" : "/");
    diskTotal = st.blocks * st.bsize;
    diskUsed = diskTotal - st.bavail * st.bsize;
  } catch {}
  // Half-hour buckets for the 24h chart.
  const buckets = [];
  for (const p of series) {
    const key = Math.floor(p.t / 1800000);
    const b = buckets[buckets.length - 1];
    if (b && b.key === key) { b.sum += p.v; b.n++; } else buckets.push({ key, sum: p.v, n: 1 });
  }
  return {
    cpuPct: pct, cores: os.cpus().length, load: process.platform === "win32" ? ["n/a", "n/a", "n/a"] : os.loadavg().map((l) => l.toFixed(1)),
    memUsed: os.totalmem() - os.freemem(), memTotal: os.totalmem(), swapUsed: 0,
    ...(process.platform === "linux" ? linuxMemory() : null),
    diskUsed, diskTotal, diskGrowthPerDay: 0, netOutBps: 0,
    cpuSeries: buckets.map((b) => ({ t: b.key * 1800000, v: b.sum / b.n })),
    uptimeSec: os.uptime(), hostname: os.hostname(), platform: `${os.type()} ${os.release()}`,
  };
}
