// Royalman CodeFix for Windows: the CodeFix chat in its own window, and (Student and Pro) CodeFix working the computer
// for the customer, like Claude's computer use: a screenshot goes to CodeFix, CodeFix answers with steps (click, type,
// press a key), this app does them and sends back what happened, until CodeFix is done or asks something.
// The customer allows each job first; an orange frame and a "CodeFix is working · Stop" bar show while it works, and
// Esc or Stop ends it at once. The CodeFix key stays in this process (encrypted with Windows' own protection).
"use strict";
const { app, BrowserWindow, ipcMain, desktopCapturer, screen, globalShortcut, safeStorage, shell, Menu } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const readline = require("node:readline");
const { createRunner, shotSize, describe } = require("./actions.js");

const SERVER = process.env.CODEFIX_SERVER || "https://royalmancloud.com";
const SCHEME = "royalman-codefix";
let win = null, overlay = null, helper = null, signInState = null;

// ---------- one copy of the app; sign-in links (royalman-codefix://…) come back to it ----------
if (!app.requestSingleInstanceLock()) app.quit();
if (process.defaultApp) app.setAsDefaultProtocolClient(SCHEME, process.execPath, [path.resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient(SCHEME);
app.on("second-instance", (_e, argv) => { const url = argv.find((a) => a.startsWith(`${SCHEME}://`)); if (url) gotLink(url); if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

// ---------- the CodeFix key ----------
const keyFile = () => path.join(app.getPath("userData"), "codefix-key.bin");
function readKey() {
  try { const b = fs.readFileSync(keyFile()); return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(b) : null; } catch { return null; }
}
function saveKey(k) {
  if (!k) { try { fs.unlinkSync(keyFile()); } catch { /* already gone */ } return; }
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows can't protect the key on this computer");
  fs.writeFileSync(keyFile(), safeStorage.encryptString(k));
}
// The sign-in code this app started with (kept for 30 minutes, so a sign-in still works if the app was closed meanwhile).
const stateFile = () => path.join(app.getPath("userData"), "signin-state.json");
function saveState(s) { try { if (s) fs.writeFileSync(stateFile(), JSON.stringify({ s, at: Date.now() })); else fs.unlinkSync(stateFile()); } catch { /* nothing kept */ } }
function readState() { try { const j = JSON.parse(fs.readFileSync(stateFile(), "utf8")); return Date.now() - j.at < 30 * 60_000 ? j.s : null; } catch { return null; } }
function gotLink(url) {
  try {
    const u = new URL(url);
    const state = u.searchParams.get("state"), key = u.searchParams.get("key");
    signInState ??= readState();
    if (!signInState || state !== signInState || !/^cfx_[A-Za-z0-9_-]{20,}$/.test(key ?? "")) return;
    signInState = null; saveState(null); saveKey(key); win?.webContents.send("signed-in");
  } catch { /* not a sign-in link */ }
}

async function api(method, route, body) {
  const key = readKey();
  if (!key) throw Object.assign(new Error("Please sign in"), { status: 401 });
  const res = await fetch(SERVER + route, { method, headers: { authorization: `Bearer ${key}`, "x-codefix-client": "desktop", "user-agent": `royalman-codefix-desktop/${app.getVersion()}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(300_000) }).catch(() => { throw new Error("can't reach CodeFix — check your internet"); });
  const j = await res.json().catch(() => ({}));
  if (res.status === 401) saveKey(null);
  if (!res.ok) throw Object.assign(new Error(j.error || `CodeFix answered ${res.status}`), { status: res.status, limit: j.limit, upgrade: j.upgrade });
  return j;
}

// ---------- the mouse and keyboard (input.ps1, started once) ----------
function startHelper() {
  const file = app.isPackaged ? path.join(process.resourcesPath, "input.ps1") : path.join(__dirname, "input.ps1");
  const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], { windowsHide: true });
  const waiting = [];
  let ready;
  const isReady = new Promise((r) => { ready = r; });
  readline.createInterface({ input: p.stdout }).on("line", (l) => { if (l.startsWith("ready")) return ready(); waiting.shift()?.(l); });
  p.on("exit", () => { helper = null; for (const w of waiting.splice(0)) w("err the mouse and keyboard helper stopped"); });
  return { send: async (line) => { await isReady; return new Promise((r) => { waiting.push(r); p.stdin.write(line + "\n"); }); }, kill: () => p.kill() };
}

// ---------- screenshots of the main screen, sized for Claude ----------
function screenInfo() {
  const d = screen.getPrimaryDisplay();
  const pw = Math.round(d.size.width * d.scaleFactor), ph = Math.round(d.size.height * d.scaleFactor);
  return { d, pw, ph, ...shotSize(pw, ph) };
}
async function grab(width, height) {
  const { d } = screenInfo();
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width, height } });
  const s = sources.find((x) => String(x.display_id) === String(d.id)) ?? sources[0];
  if (!s) throw new Error("Windows didn't let CodeFix see the screen");
  return s.thumbnail;
}
const capture = (size) => ({
  async shot() { const img = (await grab(size.w, size.h)).resize({ width: size.w, height: size.h }); return { data: img.toJPEG(72).toString("base64"), type: "image/jpeg", w: size.w, h: size.h }; },
  async zoom([x0, y0, x1, y1]) {
    const { pw, ph } = screenInfo();
    const full = await grab(pw, ph), sx = full.getSize().width / size.w, sy = full.getSize().height / size.h;
    let img = full.crop({ x: Math.max(0, Math.round(x0 * sx)), y: Math.max(0, Math.round(y0 * sy)), width: Math.max(1, Math.round((x1 - x0) * sx)), height: Math.max(1, Math.round((y1 - y0) * sy)) });
    const { width: w, height: h } = img.getSize(), fit = shotSize(w, h);
    if (fit.w < w) img = img.resize({ width: fit.w, height: fit.h });
    return { data: img.toPNG().toString("base64"), type: "image/png" };
  },
});

// ---------- the orange frame and the Stop bar (never in the screenshots, never in the way of clicks) ----------
function showOverlay(on, label = "") {
  if (!on) { overlay?.hide(); return; }
  const { bounds } = screen.getPrimaryDisplay();
  if (!overlay) {
    overlay = new BrowserWindow({ ...bounds, transparent: true, frame: false, alwaysOnTop: true, skipTaskbar: true, focusable: false, resizable: false, movable: false, hasShadow: false, show: false,
      webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true } });
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.setContentProtection(true); // left out of screenshots, so CodeFix sees the real screen
    overlay.setIgnoreMouseEvents(true, { forward: true });
    overlay.loadFile(path.join(__dirname, "overlay.html"));
  }
  overlay.setBounds(bounds);
  overlay.showInactive();
  overlay.webContents.send("overlay-label", label);
}

// ---------- a job on the computer ----------
let job = null; // { id, stopped, started, steps }
const tell = (ev) => win?.webContents.send("job", ev);
function stopJob(why = "stopped") {
  if (!job || job.stopped) return;
  job.stopped = true;
  if (job.id) api("POST", "/api/codefix/v1/computer", { job: job.id, stop: true }).catch(() => {});
  endJob({ type: "stopped", why });
}
function endJob(ev) {
  globalShortcut.unregister("Escape");
  showOverlay(false);
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  if (ev) tell(ev);
}
function watchEsc() { globalShortcut.unregister("Escape"); globalShortcut.register("Escape", () => stopJob("You pressed Esc")); }

async function runJob(first) {
  const info = screenInfo(), size = { w: info.w, h: info.h };
  helper ??= startHelper();
  const runner = createRunner({ input: helper, capture: capture(size), screen: size,
    onKeyEscape: () => { globalShortcut.unregister("Escape"); setTimeout(() => { if (job && !job.stopped) watchEsc(); }, 400); } });
  win?.minimize();
  showOverlay(true, "Looking at your screen");
  watchEsc();
  await new Promise((r) => setTimeout(r, 450)); // the window has gone before the first look
  let body = first;
  try {
    for (;;) {
      if (job.stopped) return;
      const r = await api("POST", "/api/codefix/v1/computer", { ...body, ...(body.answer || !job.id ? { screenshot: await capture(size).shot(), screen: size } : {}) });
      if (job.stopped) return;
      job.id = r.job;
      if (r.usage) tell({ type: "usage", usage: r.usage });
      if (r.say) { tell({ type: "say", text: r.say }); showOverlay(true, r.say.split("\n")[0].slice(0, 90)); }
      if (!r.actions?.length) { job.waiting = !r.done; return endJob({ type: r.done ? "done" : "waiting", text: r.say, steps: job.steps, ms: Date.now() - job.started }); }
      const results = await runner.runAll(r.actions, {
        stopped: () => job.stopped,
        onStep: (a, state, res) => { if (state === "running") job.steps++; tell({ type: "step", id: a.id, title: describe(a), state, note: res && !res.ok ? res.text : "" }); },
      });
      if (job.stopped) return;
      body = { job: job.id, results: results.map((x) => ({ id: x.id, ok: x.ok, ...(x.text ? { text: x.text } : {}), ...(x.image ? { image: x.image } : {}) })) };
    }
  } catch (e) {
    if (job && !job.stopped) { job.stopped = true; endJob({ type: "error", text: e.message, status: e.status, limit: e.limit, upgrade: e.upgrade }); }
  }
}

// ---------- the window ----------
function createWindow() {
  win = new BrowserWindow({ width: 460, height: 760, minWidth: 380, minHeight: 520, title: "Royalman CodeFix", icon: path.join(__dirname, "..", "build", "icon.png"), backgroundColor: "#faf9f7", autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, "index.html"));
  // Links open in the customer's own browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("closed", () => { win = null; });
  // For checking the look while building: CODEFIX_SNAP=picture.png saves the window as a picture, then the app closes.
  if (process.env.CODEFIX_SNAP && !app.isPackaged) win.webContents.once("did-finish-load", () => setTimeout(async () => {
    if (process.env.CODEFIX_SNAP_JS) await win.webContents.executeJavaScript(process.env.CODEFIX_SNAP_JS).catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
    fs.writeFileSync(process.env.CODEFIX_SNAP, (await win.webContents.capturePage()).toPNG()); app.quit();
  }, 800));
}

ipcMain.handle("signed", () => !!readKey());
// A newer CodeFix for Windows on GitHub Releases (the installer lives there, not on the Royalman server).
const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
ipcMain.handle("update-check", async () => {
  try {
    const res = await fetch("https://api.github.com/repos/praise-jude/royalman-cloud/releases?per_page=20", { headers: { accept: "application/vnd.github+json", "user-agent": `royalman-codefix-desktop/${app.getVersion()}` } });
    if (!res.ok) return null;
    const rel = (await res.json()).filter((r) => !r.draft && !r.prerelease && /^codefix-desktop-v\d+\.\d+\.\d+$/.test(r.tag_name))
      .map((r) => ({ version: r.tag_name.replace("codefix-desktop-v", ""), url: (r.assets ?? []).find((a) => /\.exe$/i.test(a.name))?.browser_download_url, page: r.html_url }))
      .filter((r) => r.url).sort((a, b) => (newer(a.version, b.version) ? -1 : 1))[0];
    return rel && newer(rel.version, app.getVersion()) ? { version: rel.version, url: rel.url } : null;
  } catch { return null; }
});
ipcMain.handle("sign-in", () => {
  signInState = crypto.randomBytes(16).toString("hex"); saveState(signInState);
  shell.openExternal(`${SERVER}/account/codefix/connect?state=${signInState}&scheme=${SCHEME}`);
});
ipcMain.handle("sign-out", () => { saveKey(null); });
// Only Royalman's own pages and the other CodeFix apps' store pages (Get apps and extensions) open from the window.
const OPENABLE = [/^https:\/\/(?:[a-z0-9-]+\.)*royalmancloud\.com(?:\/|$)/, /^https:\/\/marketplace\.visualstudio\.com\/items\?itemName=royalmancloud\./, /^https:\/\/chromewebstore\.google\.com\/detail\/royalman-codefix\//, /^https:\/\/github\.com\/praise-jude\/royalman-cloud\/releases\//];
ipcMain.handle("open", (_e, url) => { if (OPENABLE.some((r) => r.test(String(url)))) shell.openExternal(String(url)); });
ipcMain.handle("api", async (_e, method, route, body) => {
  if (!/^\/api\/codefix\/v1\/(me|fix|chats|account|feedback|guest-passes)(\/|$|\?)/.test(route)) throw new Error("not allowed");
  // Feedback says which version of the app sent it.
  if (/^\/api\/codefix\/v1\/feedback$/.test(route) && body && typeof body === "object") body = { ...body, version: app.getVersion() };
  try { return { ok: true, data: await api(method, route, body) }; } catch (e) { return { ok: false, error: e.message, status: e.status, limit: e.limit, upgrade: e.upgrade }; }
});
const REPLY_LANGS = ["auto", "English", "Nigerian Pidgin", "Yoruba", "Igbo", "Hausa", "French"];
ipcMain.handle("job-start", (_e, goal, reply) => {
  if (job && !job.stopped && !job.waiting) return false;
  job = { id: null, stopped: false, started: Date.now(), steps: 0 };
  runJob({ goal: String(goal).slice(0, 1500), reply: REPLY_LANGS.includes(reply) ? reply : "auto" });
  return true;
});
ipcMain.handle("job-answer", (_e, text) => {
  if (!job || job.stopped || !job.waiting || !job.id) return false;
  job.waiting = false;
  runJob({ job: job.id, answer: String(text).slice(0, 1500) });
  return true;
});
ipcMain.handle("job-stop", () => { if (job?.waiting) { job.stopped = true; if (job.id) api("POST", "/api/codefix/v1/computer", { job: job.id, stop: true }).catch(() => {}); return true; } stopJob("You pressed Stop"); return true; });
ipcMain.on("overlay-hover", (_e, on) => overlay?.setIgnoreMouseEvents(!on, { forward: true }));
ipcMain.on("overlay-stop", () => stopJob("You pressed Stop"));

app.whenReady().then(() => {
  createWindow();
  const url = process.argv.find((a) => a.startsWith(`${SCHEME}://`));
  if (url) gotLink(url);
});
app.on("will-quit", () => { globalShortcut.unregisterAll(); helper?.kill(); });
app.on("window-all-closed", () => { if (job && !job.stopped) stopJob(); app.quit(); });
