// The owner's own apps run on the server as systemd services, not containers (Forex AI moved from Railway, Wealthora,
// the Royal VPN agent). Screens that list apps read their real state from systemd; an app row from the old container
// plan (e.g. "forex") would otherwise show "Stopped · 0 KB".
import { execFile } from "node:child_process";

// [systemd unit, name shown, app row it stands for, screen to open, public address]
export const OWNER_UNITS = [
  ["forex-ai", "Forex AI", "forex", "/forex", "forex.royalmancloud.com"],
  ["wealthora", "Wealthora", null, "/maintenance", "wealthorabet.com"],
  ["royal-vpn-agent", "Royal VPN agent", null, "/vpn", null],
];
export const unitMemory = (unit) => new Promise((resolve) => {
  execFile("systemctl", ["show", unit, "-p", "ActiveState", "-p", "MemoryCurrent", "-p", "MemoryMax"], { timeout: 4000 }, (err, out) => {
    if (err) return resolve(null);
    const v = Object.fromEntries(String(out).trim().split("\n").map((l) => l.split("=")));
    const mem = Number(v.MemoryCurrent), max = Number(v.MemoryMax);
    resolve(v.ActiveState === "active" && Number.isFinite(mem) ? { running: 1, memBytes: mem, memLimit: Number.isFinite(max) ? max : 0, cpuPct: 0 } : null);
  });
});
