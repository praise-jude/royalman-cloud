// Royalman CodeFix for VS Code: a chat panel in the side bar. Open a file, type what's wrong (or nothing), and CodeFix
// answers with the problem and the fixed code; "Apply" puts it in the file (Ctrl+Z undoes it). Sign in opens
// royalmancloud.com, which hands a CodeFix key back to VS Code; the key lives in VS Code's secret storage.
const vscode = require("vscode");
const path = require("path");
const fs = require("fs");
const https = require("https");
const http = require("http");
const crypto = require("crypto");
const net = require("net");

const KEY = "codefix.key";
const KEY_RE = /^cfx_[A-Za-z0-9]{40}$/;
const EXT_ID = "royalmancloud.royalman-codefix";
// Design kinds the server knows (each comes at the right size: flyer A5, post 1080×1080, logo SVG…).
// Terminal: VS Code's shell integration tells extensions each command run in the terminal, its output and exit code
// (PowerShell, Git Bash, bash, zsh). CodeFix keeps the last few in memory only, so it can read them when asked.
const TERM_KEEP = 8, TERM_SEND = 6000;
// A short title for a command's card, in plain words ("npm test" → "Run the tests").
const runTitle = (c) => {
  const x = String(c ?? "").replace(/^cd\s+\S+\s*(?:&&|;\s*if \(\$\?\) \{)\s*/i, "").trim();
  const R = [[/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|\bpytest\b|\bphpunit\b|\bgo test\b|\bcargo test\b|\bnode --test\b|\bvitest\b|\bjest\b/i, "Run the tests"],
    [/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve)\b|\bnext dev\b|\bvite\b(?!\s+build)|\bexpo start\b|\bphp artisan serve\b|\bmanage\.py runserver\b|\bflask run\b|\buvicorn\b/i, "Start the app"],
    [/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build\b|\bvite build\b|\bnext build\b|\bcargo build\b|\bgo build\b|\btsc\b/i, "Build the project"],
    [/\b(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|ci)\b|\bpip install\b|\bcomposer (?:install|require)\b/i, "Install packages"],
    [/\b(?:npm|pnpm|yarn)\s+(?:run\s+)?lint\b|\beslint\b/i, "Check the code (lint)"],
    [/\bprisma\s+(?:migrate|db push|generate)\b|\bphp artisan migrate\b|\bmanage\.py migrate\b/i, "Update the database"],
    [/^git\s+(\w+)/i, "Git"]];
  for (const [re, t] of R) if (re.test(x)) return t === "Git" ? "Git " + x.match(/^git\s+(\w+)/i)[1] : t;
  return x ? "Run " + x.split(/\s+/)[0] : "Open the folder";
};
const terminalRuns = [];
// Files that can hold passwords and keys are never sent to CodeFix (only their names are in the project list):
// .env files (not .env.example), private keys and certificates, cloud credentials, npm/pip login files.
const SECRET_FILE = /(^|[\\/])(\.env(?!\.(?:example|sample|template|dist)$)(?:\.[\w.-]+)?|[^\\/]*\.(?:pem|key|p12|pfx|jks|keystore|ppk|asc)|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|credentials(?:\.json)?|secrets?\.(?:json|ya?ml|toml)|[^\\/]*service[-_]?account[^\\/]*\.json|\.npmrc|\.pypirc|\.netrc|\.git-credentials)$/i;
// Everyday commands CodeFix may run by itself in Edit automatically (like Claude Code's allowed commands); anything
// else asks first. Each part between && or ; must be on the list, and nothing that writes or chains through the shell
// (>, <, |, backticks, $( )) is allowed without asking.
const SAFE_PART = {
  cd: /^(?:"[^"]+"|'[^']+'|[^\s;&|]+)$/,
  npm: /^(?:install|i|ci|add|update|run\s+[\w:.-]+|test|start|build|init(?:\s+-y)?|create\s+[@\w./-]+|ls|list|outdated|audit|-v|--version)(?:\s+[@\w./:=^~-]+)*$/,
  pnpm: /^(?:install|i|add|update|run\s+[\w:.-]+|[\w:.-]+|test|start|build|dev|create\s+[@\w./-]+|-v|--version)(?:\s+[@\w./:=^~-]+)*$/,
  yarn: /^(?:install|add|upgrade|run\s+[\w:.-]+|[\w:.-]+|create\s+[@\w./-]+|-v|--version)?(?:\s+[@\w./:=^~-]+)*$/,
  bun: /^(?:install|i|add|run\s+[\w:.-]+|test|dev|build|create\s+[@\w./-]+|-v|--version)(?:\s+[@\w./:=^~-]+)*$/,
  npx: /^(?:-y\s+|--yes\s+)?(?:tsc|vite|eslint|prettier|next|expo|jest|vitest|playwright|tailwindcss|create-[\w-]+(?:@[\w.-]+)?|@?[\w-]+\/create-[\w-]+(?:@[\w.-]+)?|prisma\s+(?:generate|validate|format))(?:\s+[@\w./:=^~-]+)*$/,
  node: /^(?:-v|--version|--test(?:\s+[\w./-]+)*|[\w./-]+\.[cm]?js)$/,
  tsc: /^(?:[\w./=-]+\s*)*$/, vite: /^(?:build|preview|dev)?(?:\s+[\w./=-]+)*$/, eslint: /^[\w./=\s-]*$/, pytest: /^[\w./:=\s-]*$/,
  python: /^(?:-m\s+(?:pip\s+(?:install|list|freeze)|pytest|venv|unittest|http\.server|flask\s+run|uvicorn)|manage\.py\s+(?:runserver|check|test|makemigrations)|[\w./-]+\.py|--version|-V)(?:\s+[@\w./:=<>~-]+)*$/,
  pip: /^(?:install|list|freeze|show)(?:\s+[@\w./:=<>~\[\]-]+)*$/,
  git: /^(?:status|diff|log|show|init|add|commit|branch|remote\s+-v|stash\s+list|rev-parse)(?:\s+(?:"[^"]*"|'[^']*'|[\w./:=@~^-]+))*$/,
  go: /^(?:build|run|test|vet|mod\s+(?:tidy|download)|get|version)(?:\s+[\w./@=-]+)*$/,
  cargo: /^(?:build|run|test|check|fmt|clippy|add)(?:\s+[\w./@=-]+)*$/,
  dotnet: /^(?:build|run|test|restore|watch\s+run|--version)(?:\s+[\w./=-]+)*$/,
  flutter: /^(?:pub\s+get|run|doctor|test|analyze|build\s+\w+|--version)(?:\s+[\w./=-]+)*$/,
  dart: /^(?:pub\s+get|run|test|analyze|format)(?:\s+[\w./=-]+)*$/,
  composer: /^(?:install|require|dump-autoload|update)(?:\s+[\w./:=^~-]+)*$/,
  php: /^(?:artisan\s+(?:serve|test|route:list|key:generate)|-S\s+[\w.:]+|-v|--version|[\w./-]+\.php)(?:\s+[\w./:=-]+)*$/,
  mkdir: /^(?:-p\s+)?(?:"[^"]+"|[\w./-]+)(?:\s+(?:"[^"]+"|[\w./-]+))*$/, ls: /^[\w./\s-]*$/, dir: /^[\w./\s-]*$/, pwd: /^$/,
};
SAFE_PART.python3 = SAFE_PART.py = SAFE_PART.python; SAFE_PART.pip3 = SAFE_PART.pip;
const everyday = (cmd) => {
  if (/[<>|`]|\$\(/.test(cmd.replace(/"[^"]*"|'[^']*'/g, ""))) return false;
  return cmd.split(/\s*(?:&&|;)\s*/).filter(Boolean).every((part) => {
    const m = part.trim().match(/^([\w.-]+)(?:\s+([\s\S]*))?$/);
    const re = m && SAFE_PART[m[1].toLowerCase().replace(/\.(?:exe|cmd)$/, "")];
    return !!re && re.test((m[2] ?? "").trim());
  });
};
// Checks CodeFix may run by itself while it works (run: in LOOK), like a developer running the tests before and after a
// change: tests, type check, build, lint, git status/diff/log, --version. Nothing that installs, starts the app,
// watches, commits or pushes. Each must also be an everyday command (no pipes or redirects); one leading cd is allowed.
const CHECKS = [
  /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|typecheck|type-check|check-types|tsc|lint|build|check)(?::[\w-]+)?$/i,
  /^npx\s+(?:-y\s+|--yes\s+)?(?:tsc(?:\s+--noEmit|\s+-p\s+[\w./-]+|\s+--pretty(?:\s+false)?)*|vitest\s+run(?:\s+[\w./=-]+)*|jest(?:\s+[\w./=-]+)*|eslint(?:\s+[\w./=-]+)*|next\s+lint|playwright\s+test(?:\s+[\w./=-]+)*)$/i,
  /^tsc(?:\s+--noEmit|\s+-p\s+[\w./-]+)*$/i,
  /^(?:python3?|py)\s+-m\s+(?:pytest|unittest)(?:\s+[\w./:=-]+)*$/i, /^pytest(?:\s+[\w./:=-]+)*$/i,
  /^(?:python3?|py)\s+manage\.py\s+(?:check|test)(?:\s+[\w./=-]+)*$/i,
  /^go\s+(?:test|vet|build)(?:\s+[\w./=-]+)*$/i, /^cargo\s+(?:test|check|clippy|build)(?:\s+[\w./=-]+)*$/i,
  /^dotnet\s+(?:build|test)(?:\s+[\w./=-]+)*$/i, /^(?:flutter|dart)\s+(?:test|analyze)(?:\s+[\w./=-]+)*$/i,
  /^php\s+artisan\s+test(?:\s+[\w./=-]+)*$/i, /^node\s+--test(?:\s+[\w./-]+)*$/i,
  /^git\s+(?:status|diff|log|show|branch|rev-parse)(?:\s+(?:"[^"]*"|[\w./:=@~^-]+))*$/i,
  /^(?:node|npm|npx|pnpm|yarn|bun|python3?|py|pip3?|go|cargo|dotnet|flutter|dart|php|composer|git|tsc)\s+(?:--version|-v|-V|version)$/i,
];
const isCheck = (cmd) => {
  const c = String(cmd).trim(), rest = c.replace(/^cd\s+(?:"[^"]+"|'[^']+'|[^\s;&|]+)\s*&&\s*/, "");
  if (!rest || /&&|;|\|\||--watch\b|\s-w\b|\bwatch\b|\bdev\b|\bstart\b|\bserve\b/i.test(rest)) return false;
  return CHECKS.some((re) => re.test(rest)) && everyday(c);
};
// A test runner that went into watch mode (vitest or jest from "npm test") waits for file changes for ever: CodeFix
// stops it once its results are printed.
const WATCHING = /Waiting for file changes|press h to show help|Watch Usage|Watching for file changes/i;
const cleanTerm = (t) => String(t)
  .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "").replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g, "").replace(/\x1b[@-Z\\-_]/g, "")
  .replace(/\r\n/g, "\n").split("\n").map((l) => l.split("\r").filter(Boolean).pop() ?? "").join("\n").replace(/\n{3,}/g, "\n\n");
const runText = (r) => {
  const out = r.out.trim(); const cut = out.length > TERM_SEND ? "…(earlier lines left out)\n" + out.slice(-TERM_SEND) : out;
  return `TERMINAL (${r.term}${r.cwd ? ", in " + r.cwd : ""}):\n$ ${r.cmd || "(command)"}\n${cut || "(no output)"}\n` + (r.code == null ? "(still running)" : `(exit code ${r.code}${r.code ? " — it failed" : ""})`);
};
// A command that failed (ended with an error code), or one still running that printed an error (npm run dev crashing
// on a TransformError and waiting): the newest such run in the last 15 minutes.
const lastFailed = () => [...terminalRuns].reverse().find((r) => !r.check && ((r.code != null && r.code !== 0 && Date.now() - r.end < 15 * 60_000) || (r.code == null && r.broken && Date.now() - r.broken < 15 * 60_000))) ?? null;
// Error lines from dev servers and tools (Node, Vite, Next, TypeScript, Python, PHP, npm); and lines that say it recovered.
const RUN_ERROR = /(?:^|\s)(?:(?:[A-Z]\w*)?Error(?::|\s\[)|ERROR:|name: '\w*Error'|Error \[ERR_|npm ERR!|Cannot find module|Module not found|Failed to compile|EADDRINUSE|Internal server error|Traceback \(most recent call last\)|error TS\d{4}|✘ \[ERROR\]|\[ERROR\]|UnhandledPromiseRejection|Uncaught \w+|PHP (?:Parse|Fatal) error|Fatal error:|app crashed - waiting)/m;
const RUN_OK = /listening on|ready in \d|compiled successfully|server (?:is )?running|Local:\s+https?:\/\/|started server on|Watching for file changes/i;
const KINDS = ["website", "landing", "logo", "flyer", "card", "social", "banner", "app", "email", "dashboard", "invoice", "certificate", "menu"];
const REPLY_LANGS = ["auto", "English", "Nigerian Pidgin", "Yoruba", "Igbo", "Hausa", "French"];
const LANG = { php: "PHP", javascript: "JavaScript", javascriptreact: "JavaScript", typescript: "TypeScript", typescriptreact: "TypeScript", python: "Python", html: "HTML/CSS", css: "HTML/CSS", scss: "HTML/CSS",
  sql: "SQL", java: "Java", csharp: "C#", c: "C/C++", cpp: "C/C++", go: "Go", dart: "Dart/Flutter", kotlin: "Kotlin", swift: "Swift", ruby: "Ruby", shellscript: "Bash" };

// Folders that are never project code (packages, builds, phone app builds) and files that aren't text.
const SKIP = "{**/node_modules/**,**/.git/**,**/dist/**,**/build/**,**/.next/**,**/out/**,**/vendor/**,**/.expo/**,**/android/**,**/ios/**,**/coverage/**,**/.venv/**,**/venv/**,**/__pycache__/**,**/*.lock,**/package-lock.json,**/*.min.js,**/*.map}";
const TEXT = /\.(php|js|jsx|mjs|cjs|ts|tsx|vue|svelte|py|html?|css|scss|sass|less|json|ya?ml|toml|xml|sql|java|kt|kts|swift|dart|go|rs|rb|cs|c|h|cpp|hpp|sh|bash|ps1|md|txt|env\.example|ini|conf|gradle|properties|twig|blade\.php|ejs|hbs|graphql|prisma)$/i;
const MAX_FILE = 200_000;

const server = () => vscode.workspace.getConfiguration("codefix").get("server") || "https://royalmancloud.com";

function call(method, route, key, body, onReq, onLine) {
  const url = new URL(route, server());
  const lib = url.protocol === "http:" ? http : https;
  const data = body ? Buffer.from(JSON.stringify(body)) : null;
  return new Promise((resolve, reject) => {
    const req = lib.request(url, { method, timeout: 300_000, headers: { ...(data ? { "content-type": "application/json", "content-length": data.length } : {}), authorization: `Bearer ${key}`, ...(onLine ? { accept: "application/x-ndjson" } : {}), "user-agent": "royalman-codefix-vscode/0.2" } }, (res) => {
      // Live answer: one JSON line per piece, then { done } or { error }.
      if (onLine && /ndjson/.test(res.headers["content-type"] ?? "")) {
        let buf = "", end = null;
        res.setEncoding("utf8");
        res.on("data", (c) => {
          buf += c; let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const l = buf.slice(0, nl); buf = buf.slice(nl + 1); if (!l.trim()) continue;
            let o; try { o = JSON.parse(l); } catch { continue; }
            if (o.done) end = { ok: o.done }; else if (o.error) end = { err: Object.assign(new Error(o.error), { status: o.status }) }; else onLine(o);
          }
        });
        res.on("end", () => end?.ok ? resolve(end.ok) : reject(end?.err ?? new Error("CodeFix stopped answering — please try again")));
        return;
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        let json = {};
        try { json = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { /* not JSON */ }
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(json);
        else reject(Object.assign(new Error(json.error || `CodeFix answered ${res.statusCode}`), { status: res.statusCode, limit: json.limit, upgrade: json.upgrade }));
      });
    });
    req.on("timeout", () => req.destroy(new Error("CodeFix took too long — try again with less code")));
    onReq?.(req);
    req.on("error", (e) => reject(e.status ? e : e.stopped ? e : new Error(/ENOTFOUND|ECONNREFUSED|EAI_AGAIN|ETIMEDOUT/.test(e.message) ? "can't reach CodeFix — check your internet" : e.message)));
    req.end(data ?? undefined);
  });
}

// Two names for the same file: equal once slashes and "./" are tidied, or one is the other with folders in front.
// Pictures from the panel: only real pictures, at most 3, each small enough for the server.
function pictures(list) {
  return (Array.isArray(list) ? list : []).filter((p) => p && ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(p.type) && typeof p.data === "string" && p.data.length >= 100 && p.data.length <= 2_800_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(p.data))
    .slice(0, 3).map((p) => ({ name: String(p.name ?? "picture").slice(0, 100), type: p.type, data: p.data }));
}

function sameFile(a, b) {
  const tidy = (p) => String(p ?? "").replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+/g, "/").toLowerCase();
  const x = tidy(a), y = tidy(b);
  if (!x || !y || x === "snippet" || y === "snippet") return false;
  return x === y || x.endsWith("/" + y) || y.endsWith("/" + x);
}

// Errors that mean "not set up yet", not a mistake in the code (see checkChange).
const SETUP_PKG = /^Cannot find module '([^'.\/][^']*)'|^Cannot find module or type declarations for side-effect import of '([^'.\/][^']*)'|requires the module path '([^']+)' to exist|^Cannot find type definition file for/;
const SETUP_FILE = /^Cannot find module '(\.{1,2}\/[^']*)'|side-effect import of '(\.{1,2}\/[^']*)'/;
// In a file that uses the changed one: errors that mean the change broke how it's used.
const BROKE_USE = /has no default export|has no exported member|is not exported|declares '[^']+' locally, but it is not exported|Cannot find module '\.|is not a module|Expected \d+ arguments?, but got|is missing the following properties|does not exist on type|is not assignable to type/;
const FOLLOW_ON = /implicitly has an? '?any'? type|JSX element implicitly has type 'any'|does not exist on type 'JSX\.IntrinsicElements'|^Cannot use JSX unless|^This JSX tag requires/;

class Chat {
  constructor(ctx) {
    this.ctx = ctx;
    this.view = null;
    this.chatId = null;
    this.busy = false;
    this.fixes = new Map(); // id → { uri, start, end, original, code, path }
    this.proposals = new Map(); // codefix:… uri → text for the "Show changes" view
    this.editor = vscode.window.activeTextEditor ?? null;
    this.signInState = null;
    this.attached = []; // [{ uri, path }] files added with +
    this.useOpenFile = true;
    this.projectList = null;
  }

  // The project's file names (not their contents), so CodeFix understands the project and can ask for the right files.
  async project() {
    if (this.projectList !== null) return this.projectList;
    if (!vscode.workspace.workspaceFolders?.length) return (this.projectList = "");
    const uris = await vscode.workspace.findFiles("**/*", SKIP, 1500);
    // Paths from the project's root (src/App.tsx); the folder's name goes in front only when several folders are open,
    // or the AI writes new files into a second folder named like the project (E-commerce/E-commerce/src).
    const multi = vscode.workspace.workspaceFolders.length > 1;
    const names = uris.map((u) => vscode.workspace.asRelativePath(u, multi)).filter((n) => TEXT.test(n)).sort();
    let out = "";
    for (const n of names) { if (out.length + n.length + 1 > 7500) { out += "…and more"; break; } out += n + "\n"; }
    return (this.projectList = out.trim());
  }

  pushFiles() {
    this.post({ type: "files", files: this.attached.map((a, i) => ({ i, name: a.path })) });
  }

  // + button: pick files from this project (searchable, tick several) or browse the computer.
  async attach(direct = null) {
    const how = direct ? { id: direct } : await vscode.window.showQuickPick([
      { label: "$(files) Pick files from this project", id: "project", description: "search and tick several" },
      { label: "$(folder-opened) Browse my computer…", id: "browse" },
      { label: "$(file-media) Add a picture or screenshot…", id: "picture", description: "CodeFix looks at it (or paste one into the box)" },
    ], { placeHolder: "Add files for CodeFix to read" });
    if (!how) return;
    if (how.id === "picture") {
      const uris = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: "Show CodeFix", filters: { Pictures: ["png", "jpg", "jpeg", "webp", "gif"] } });
      for (const u of (uris ?? []).slice(0, 3)) {
        const bytes = await vscode.workspace.fs.readFile(u);
        if (bytes.length > 25 * 1024 * 1024) { this.post({ type: "error", text: `${path.basename(u.fsPath)} is too big (over 25 MB).` }); continue; }
        const ext = path.extname(u.fsPath).slice(1).toLowerCase();
        this.post({ type: "picture", name: path.basename(u.fsPath), mime: ext === "jpg" ? "image/jpeg" : `image/${ext}`, data: Buffer.from(bytes).toString("base64") });
      }
      return;
    }
    let picked = [];
    if (how.id === "browse") {
      const uris = await vscode.window.showOpenDialog({ canSelectMany: true, openLabel: "Add to CodeFix", defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri });
      picked = (uris ?? []).map((u) => ({ uri: u, path: vscode.workspace.asRelativePath(u, false) || path.basename(u.fsPath) }));
    } else {
      const uris = (await vscode.workspace.findFiles("**/*", SKIP, 3000)).filter((u) => TEXT.test(u.path));
      if (!uris.length) return vscode.window.showInformationMessage("No project folder is open. Use File → Open Folder, or Browse my computer.");
      const items = uris.map((u) => ({ label: path.basename(u.path), description: vscode.workspace.asRelativePath(u, true), uri: u })).sort((a, b) => a.description.localeCompare(b.description));
      const sel = await vscode.window.showQuickPick(items, { canPickMany: true, matchOnDescription: true, placeHolder: "Type to search, tick the files, then press Enter" });
      picked = (sel ?? []).map((x) => ({ uri: x.uri, path: x.description }));
    }
    for (const p of picked) if (!this.attached.some((a) => a.uri.toString() === p.uri.toString())) this.attached.push(p);
    this.pushFiles();
  }

  resolveWebviewView(view) {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.ctx.extensionUri, "media")] };
    const logo = view.webview.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, "media", "logo.png"));
    const voice = view.webview.asWebviewUri(vscode.Uri.joinPath(this.ctx.extensionUri, "media", "voice.js"));
    view.webview.html = html(crypto.randomBytes(16).toString("hex"), String(logo), view.webview.cspSource, String(voice));
    view.webview.onDidReceiveMessage((m) => this.onMessage(m).catch((e) => this.post({ type: "error", text: e.message })));
    view.onDidChangeVisibility(() => view.visible && this.pushContext());
  }

  post(m) { this.view?.webview.postMessage(m); }

  async key() { return this.ctx.secrets.get(KEY); }

  async pushAuth() {
    const key = await this.key();
    if (!key) return this.post({ type: "auth", signedIn: false });
    try {
      const me = await call("GET", "/api/codefix/v1/me", key);
      this.maxFiles = me.files;
      this.post({ type: "auth", signedIn: true, name: me.name, plan: me.plan, tokens: me.usage ?? null, left: Math.max(0, me.daily - me.used), daily: me.daily, version: String(this.ctx.extension?.packageJSON?.version ?? "") });
      this.pushProblems(); this.pushTerminal();
    } catch (e) {
      if (e.status === 401) { await this.ctx.secrets.delete(KEY); return this.post({ type: "auth", signedIn: false, note: "Please sign in again." }); }
      this.post({ type: "auth", signedIn: true, note: e.message });
    }
  }

  pushContext() {
    const ed = this.editor;
    if (!ed || ed.document.isClosed) return this.post({ type: "context", label: "" });
    const name = path.basename(ed.document.fileName) || "Untitled";
    const sel = ed.selection;
    this.post({ type: "context", label: sel.isEmpty ? name : `${name} · lines ${sel.start.line + 1}–${sel.end.line + 1}`, on: this.useOpenFile });
  }

  async onMessage(m) {
    if (m.type === "ready") { this.post({ type: "auto", on: !!this.ctx.globalState.get("codefix.auto"), plan: !!this.ctx.globalState.get("codefix.planFirst") }); this.post({ type: "readAloud", on: !!this.ctx.globalState.get("codefix.readAloud") }); this.pushContext(); await this.pushAuth(); return this.restore(); }
    if (m.type === "history") return this.history();
    if (m.type === "openChat") return this.restore(String(m.id ?? ""));
    if (m.type === "signIn") return this.signIn();
    // A source CodeFix cited: opened in the browser (web pages only).
    if (m.type === "openUrl") { if (/^https?:\/\//i.test(String(m.url ?? ""))) await vscode.env.openExternal(vscode.Uri.parse(String(m.url))); return; }
    if (m.type === "pasteKey") return this.pasteKey();
    if (m.type === "newChat") return this.newChat();
    if (m.type === "update") return checkUpdate(this.ctx, true);
    if (m.type === "page") { const path = String(m.path ?? ""); if (/^\/account\/codefix(\?[a-z=&]*)?$/.test(path)) await vscode.env.openExternal(vscode.Uri.parse(server() + path)); return; }
    if (m.type === "signOut") return vscode.commands.executeCommand("codefix.removeKey");
    if (m.type === "account") return this.account();
    if (m.type === "setReply") { await this.ctx.globalState.update("codefix.reply", REPLY_LANGS.includes(m.lang) ? m.lang : "auto"); return this.account(true); }
    if (m.type === "feedback") return this.feedback(m);
    if (m.type === "guestPass") return this.guestPass();
    if (m.type === "attach") return this.attach(m.picture ? "picture" : null);
    if (m.type === "problems") return this.fixProblems(m.mode === "teach" ? "teach" : "fix");
    if (m.type === "terminal") return this.readTerminal(String(m.text ?? ""), ["teach", "design"].includes(m.mode) ? m.mode : "fix", !!m.failed);
    if (m.type === "readAloud") return this.ctx.globalState.update("codefix.readAloud", !!m.on);
    if (m.type === "auto") { await this.ctx.globalState.update("codefix.auto", !!m.on); await this.ctx.globalState.update("codefix.planFirst", !!m.plan); return; }
    if (m.type === "unattach") { this.attached.splice(Number(m.i), 1); return this.pushFiles(); }
    if (m.type === "toggleOpen") { this.useOpenFile = !this.useOpenFile; return this.pushContext(); }
    if (m.type === "send") this.kind = KINDS.includes(m.kind) ? m.kind : "";
    if (m.type === "send") { const images = pictures(m.images); return this.send(String(m.text ?? ""), ["teach", "design"].includes(m.mode) ? m.mode : "fix", m.cont ? { silent: true, cont: true } : images.length ? { images } : {}); }
    if (m.type === "run") { this.runCommand(String(m.cmd ?? "")); return; }
    if (m.type === "showApp") return this.finishJob();
    if (m.type === "startApp") return this.startApp();
    if (m.type === "undoJob") return this.undoJob(String(m.job ?? ""));
    if (m.type === "stopRun") return this.stopRun(m.id ? String(m.id) : null);
    if (m.type === "runAll") return this.runAll((Array.isArray(m.cmds) ? m.cmds : []).map(String).filter(Boolean));
    if (m.type === "preview") return this.preview(String(m.url ?? ""));
    if (m.type === "stop") { if (this.stopWait) return this.stopWait(); this.req?.destroy(Object.assign(new Error("Stopped"), { stopped: true })); return; }
    if (m.type === "apply") return this.apply(m.id);
    if (m.type === "selfFix") return this.selfFix(m.id);
    if (m.type === "undoFix") return this.undoFix(m.id);
    if (m.type === "diff") return this.diff(m.id);
    if (m.type === "copy") { const f = this.fixes.get(m.id); if (f) { await vscode.env.clipboard.writeText(f.code); vscode.window.showInformationMessage("Fixed code copied."); } }
  }

  // The account menu (the round button at the top): who, plan, usage, language, help, feedback, apps, guest passes, keys.
  async account(quiet = false) {
    const key = await this.key(); if (!key) return;
    try { const a = await call("GET", "/api/codefix/v1/account", key); this.post({ type: "account", a, reply: this.ctx.globalState.get("codefix.reply") ?? "auto", langs: REPLY_LANGS, quiet }); }
    catch (e) { this.post({ type: "accountErr", error: e.message }); }
  }
  async feedback(m) {
    const key = await this.key(); if (!key) return;
    try {
      await call("POST", "/api/codefix/v1/feedback", key, { message: String(m.message ?? "").slice(0, 2000), kind: ["idea", "problem", "praise"].includes(m.kind) ? m.kind : "idea", source: "vscode", version: String(this.ctx.extension?.packageJSON?.version ?? "").slice(0, 20) });
      this.post({ type: "feedbackSent" });
    } catch (e) { this.post({ type: "accountErr", error: e.message }); }
  }
  async guestPass() {
    const key = await this.key(); if (!key) return;
    try {
      const p = await call("POST", "/api/codefix/v1/guest-passes", key);
      await vscode.env.clipboard.writeText(p.url);
      vscode.window.showInformationMessage(`Guest pass link copied: ${p.url} — send it to a friend for CodeFix Pro free for ${p.days} days.`);
      this.account(true);
    } catch (e) { this.post({ type: "accountErr", error: e.message }); }
  }

  // The last conversation in this project comes back when the panel opens again (after a restart or an update).
  async restore(id = null) {
    const key = await this.key(); if (!key) return;
    id ||= this.chatId || this.ctx.workspaceState.get("codefix.chatId");
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
    try {
      const c = await call("GET", `/api/codefix/v1/chats/${id}`, key);
      this.chatId = c.id; this.ctx.workspaceState.update("codefix.chatId", c.id);
      this.post({ type: "restore", title: c.title, messages: c.messages });
    } catch (e) { if (e.status === 404) this.ctx.workspaceState.update("codefix.chatId", undefined); }
  }
  async history() {
    const key = await this.key(); if (!key) return;
    try { const { chats } = await call("GET", "/api/codefix/v1/chats", key); this.post({ type: "history", chats }); }
    catch (e) { this.post({ type: "accountErr", error: e.message }); }
  }

  newChat() { this.ctx.workspaceState.update("codefix.chatId", undefined); this.chatId = null; this.fixes.clear(); this.attached = []; this.projectList = null; this.useOpenFile = true; this.post({ type: "reset" }); this.pushFiles(); this.pushContext(); }

  async signIn() {
    this.signInState = crypto.randomBytes(16).toString("hex");
    const url = `${server()}/account/codefix/connect?state=${this.signInState}&scheme=${encodeURIComponent(vscode.env.uriScheme)}`;
    await vscode.env.openExternal(vscode.Uri.parse(url));
    this.post({ type: "auth", signedIn: false, waiting: true });
  }

  async handleUri(uri) {
    if (uri.path !== "/auth") return;
    const q = new URLSearchParams(uri.query);
    const key = q.get("key") ?? "", state = q.get("state") ?? "";
    if (!this.signInState || state !== this.signInState || !KEY_RE.test(key)) return vscode.window.showWarningMessage("CodeFix: that sign-in link isn't from this VS Code. Press Sign in in the CodeFix panel again.");
    this.signInState = null;
    await this.ctx.secrets.store(KEY, key);
    vscode.window.showInformationMessage("CodeFix is connected. Open a file and tell CodeFix what's wrong.");
    await vscode.commands.executeCommand("codefix.chat.focus");
    await this.pushAuth();
  }

  async pasteKey() {
    const k = await vscode.window.showInputBox({ prompt: "Paste your CodeFix key (starts with cfx_)", password: true, ignoreFocusOut: true,
      validateInput: (v) => (KEY_RE.test(v.trim()) ? null : "A CodeFix key starts with cfx_ and has 44 characters") });
    if (!k) return;
    await this.ctx.secrets.store(KEY, k.trim());
    await this.pushAuth();
  }

  // opts: round (files CodeFix asked for), silent (no new bubble), noOpen (leave out the open file), error (extra error text).
  async send(text, mode, opts = {}) {
    if (this.busy) return;
    if (!opts.selfCheck && !opts.round && !opts.silent && !opts.busyTries && !opts.inJob) { // a new message from them: a new job
      this.selfRounds = 0; this.setupShown = new Set(); this.verifyRounds = 0;
      this.jobs ??= []; this.job = { id: "job" + Date.now().toString(36), files: new Map() }; this.jobs.push(this.job); if (this.jobs.length > 5) this.jobs.shift();
    }
    // @file in the message (like Claude Code): that file from the project comes along.
    if (!opts.silent && /(?:^|\s)@[\w.\/-]+/.test(text)) {
      const wanted = [...text.matchAll(/(?:^|\s)@([\w.\/-]+[\w])/g)].map((x) => x[1]).filter((x) => /[./]/.test(x));
      const got = await this.findProjectFiles(wanted).catch(() => []);
      for (const f of got) if (!this.attached.some((a) => a.uri.toString() === f.uri.toString())) this.attached.push(f);
      if (got.length) { this.pushFiles(); this.post({ type: "reading", names: got.map((f) => f.path) }); }
    }
    const key = await this.key();
    const attachedAtStart = [...(this.attached ?? [])];
    let retry = 0;
    if (!key) return this.post({ type: "auth", signedIn: false });
    // CODEFIX.md open in the editor is never "the file to fix": it already goes along as the project notes, and sending
    // it (or lines selected in it) turned "host it" into "edit these lines of CODEFIX.md".
    const ed = !opts.noOpen && this.useOpenFile && this.editor && !this.editor.document.isClosed && !/(^|[\\/])CODEFIX\.md$/i.test(this.editor.document.fileName) ? this.editor : null;
    const images = opts.images ?? [];
    if (!ed && !this.attached.length && !text.trim() && !images.length) return this.post({ type: "error", text: "Open the file with the problem, add files with +, or type your question." });
    let files = [], error = opts.error ?? "", where = "", target = null, fixAgain = null;
    // A command failed in the last 15 minutes (npm run build, exit 2) and they just typed ("continue", "fix it"): its
    // output comes along by itself, once, so CodeFix sees the real errors instead of guessing that all is well.
    const failedRun = !opts.error && !opts.silent && !opts.selfCheck ? lastFailed() : null;
    if (failedRun && !failedRun.sentWith) { failedRun.sentWith = true; error = `A COMMAND FAILED IN THEIR TERMINAL JUST NOW (fix these errors first unless they ask for something else):\n${runText(failedRun)}`.slice(0, 7800); this.post({ type: "reading", names: [`terminal: ${String(failedRun.cmd).split("\n")[0].slice(0, 60)} (failed)`] }); }
    const targets = new Map();
    if (ed) {
      const doc = ed.document;
      const whole = ed.selection.isEmpty;
      const range = whole ? new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)) : new vscode.Range(ed.selection.start, ed.selection.end);
      const code = doc.getText(range);
      const name = vscode.workspace.asRelativePath(doc.uri, false) || path.basename(doc.fileName) || "snippet";
      if (SECRET_FILE.test(name)) this.post({ type: "secretSkipped", path: name });
      else if (code.trim()) {
        files = [{ path: name, code }];
        target = { uri: doc.uri, start: doc.offsetAt(range.start), end: doc.offsetAt(range.end), original: code, path: name, partial: !whole };
        if (!whole) where = `They selected lines ${range.start.line + 1}–${range.end.line + 1} of ${name} (sent below). When the request is about these lines, return only these lines, corrected, as FILE: ${name}. When it's about something else, leave these lines out of your answer and do what they ask. `;
        // The editor's own errors for this code come along, so "fix it" is enough.
        error = [error, vscode.languages.getDiagnostics(doc.uri).filter((d) => d.severity === vscode.DiagnosticSeverity.Error && range.intersection(d.range))
          .map((d) => `line ${d.range.start.line + 1}: ${d.message}`).slice(0, 8).join("\n")].filter(Boolean).join("\n");
      }
    }
    if (target) targets.set(target.path, target);
    // Files added with +: read in full (an open, unsaved file is read as it is on screen).
    for (const a of this.attached) {
      if (targets.has(a.path)) continue;
      if (SECRET_FILE.test(a.path)) { this.post({ type: "secretSkipped", path: a.path }); continue; }
      try {
        const doc = await vscode.workspace.openTextDocument(a.uri);
        const code = doc.getText();
        if (code.length > MAX_FILE) { this.post({ type: "error", text: `${a.path} is too big (over 200 KB) — it was left out.` }); continue; }
        files.push({ path: a.path, code });
        targets.set(a.path, { uri: a.uri, start: 0, end: code.length, original: code, path: a.path });
      } catch { this.post({ type: "error", text: `Couldn't read ${a.path} (is it a text file?) — it was left out.` }); }
    }
    const project = await this.project().catch(() => "");
    const names = [...targets.keys()].map((n) => path.basename(n));
    const label = names.length ? (where && names.length === 1 ? `${names[0]} · selected lines` : names.slice(0, 4).join(", ") + (names.length > 4 ? ` +${names.length - 4}` : "")) : "";
    const picLabel = images.length ? `🖼 ${images.length} picture${images.length > 1 ? "s" : ""}` : "";
    if (!opts.silent) this.post({ type: "user", text: text.trim() || (names.length ? (names.length > 1 ? "Fix these files" : "Fix this file") : images.length ? "Look at this" : ""), label: [label, picLabel].filter(Boolean).join(" · "), mode });
    const sentAttached = this.attached;
    this.attached = []; this.pushFiles();
    let again = null;
    this.busy = true;
    this.post({ type: "thinking", on: true });
    try {
      const r = await call("POST", "/api/codefix/v1/fix", key, { mode, ...(mode === "design" && this.kind ? { kind: this.kind } : {}), chatId: this.chatId ?? undefined, language: LANG[ed?.document.languageId] ?? "auto", reply: this.ctx.globalState.get("codefix.reply") ?? "auto", error: error.slice(0, 7900), question: ((where + text).trim() + ((opts.round ?? 0) > 0 ? "\n(These are the files you asked for. Answer now with what you have; don't ask for the same files again.)" : "")).trim(), files, project, projectName: (vscode.workspace.workspaceFolders ?? []).map((w) => w.name).join(" + ").slice(0, 120), features: ["question", "tasks", "recommend", "runs", "look", "notes", "checks", ...(this.ctx.globalState.get("codefix.planFirst") ? ["planFirst"] : [])], notes: await this.projectNotes(), looked: opts.looked ?? "", running: this.runningNow(), git: this.gitState().text, ...(images.length ? { images } : {}) }, (q) => (this.req = q), (o) => {
        if (o.text) this.post({ type: "stream", text: o.text });
        else if (o.reset) this.post({ type: "streamReset" });
        else if (o.searched) for (const q of o.searched) this.post({ type: "searching", q: q.q, n: q.n });
      });
      this.chatId = r.chatId; this.ctx.workspaceState.update("codefix.chatId", r.chatId);
      if (r.tokens) this.post({ type: "spent", tokens: r.tokens });
      // CodeFix looks around the project itself (search, read, list, run a check), like Claude Code, then answers (6 looks in a row at most).
      if (r.answer.look?.length && !r.answer.files?.length && (opts.lookRound ?? 0) < 6) {
        const seen = await this.look(r.answer.look);
        const looked = ((opts.looked ? opts.looked + "\n\n" : "") + seen).slice(-70_000);
        again = { attached: sentAttached, opts: { ...opts, lookRound: (opts.lookRound ?? 0) + 1, looked, silent: true } };
      // CodeFix asked to see more files: read them from the project and ask again by itself (twice at most).
      } else if (r.answer.need?.length && !r.answer.files?.length && (opts.round ?? 0) < 2) {
        const found = await this.findProjectFiles(r.answer.need);
        if (found.length) {
          const missing = r.answer.need.filter((p) => !found.some((f) => f.path === p || f.path.endsWith("/" + p.replace(/^\.?\//, "")) || p.endsWith("/" + f.path)));
          this.post({ type: "reading", names: found.map((f) => f.path), missing });
          const keep = sentAttached.filter((a) => !found.some((f) => f.path === a.path));
          again = { attached: [...keep, ...found], opts: { ...opts, round: (opts.round ?? 0) + 1, silent: true } };
        } else r.answer.problem = `CodeFix needs to see: ${r.answer.need.join(", ")}. Those files weren't found in the open folder — press + to add them.`;
      }
      if (!again) {
      const fixes = [];
      for (const [i, f] of (r.answer.files ?? []).entries()) {
        const id = `${r.chatId}-${Date.now()}-${i}`;
        // Matched to the file it fixes (the same name, maybe with fewer folders); a "snippet" answer is the lone file sent;
        // else the same file in the project, else a new file in the project folder (created when applied). A new name is
        // never written into the open file.
        const sent = [...targets.entries()];
        let t = targets.get(f.path) ?? sent.find(([p]) => sameFile(p, f.path))?.[1] ?? (f.path === "snippet" && targets.size === 1 ? sent[0][1] : null) ?? await this.projectTarget(f.path);
        // Asked for selected lines but given the whole file (it has the lines around the selection too): it replaces
        // the whole file, never goes into the selection (that would put the file inside itself).
        if (t?.partial) try {
          const all = (await vscode.workspace.openTextDocument(t.uri)).getText();
          const head = all.slice(0, t.start).trim().slice(0, 120), tail = all.slice(t.end).trim().slice(-120);
          if ((head && f.code.includes(head)) || (tail && f.code.includes(tail))) t = { ...t, start: 0, end: all.length, original: all, partial: false };
        } catch { /* closed: keep the selection */ }
        this.fixes.set(id, { ...(t ?? {}), code: f.code, path: t?.path ?? f.path, canApply: !!t });
        fixes.push({ id, path: t ? t.path : f.path, code: f.code, canApply: !!t, isNew: !!t?.isNew });
      }
      this.post({ type: "answer", answer: { ...r.answer, files: undefined }, fixes, left: r.daily != null ? Math.max(0, r.daily - r.used) : null, daily: r.daily, tokens: r.usage ?? null });
      // CODEFIX.md (the project notes CodeFix keeps) is saved by itself, even when it asks before other edits.
      if (!this.ctx.globalState.get("codefix.auto")) for (const f of fixes) if (f.canApply && /(^|\/)CODEFIX\.md$/i.test(f.path)) { const c = await this.apply(f.id, true); if (!c || c.ok !== false) this.post({ type: "notesSaved", path: f.path }); }
      // Auto: the fixes go straight into the files (Ctrl+Z undoes each one).
      if (this.ctx.globalState.get("codefix.auto")) {
        const broke = [];
        for (const f of fixes) if (f.canApply) { const c = await this.apply(f.id, true); if (c && !c.ok) broke.push(f.id); }
        // Its own change added errors: it fixes them by itself (twice at most), like a developer who checks their work.
        if (broke.length && (this.selfRounds ?? 0) < 3) { this.selfRounds = (this.selfRounds ?? 0) + 1; fixAgain = broke[0]; }
      }
      }
    } catch (e) {
      if (e.status === 401) { await this.ctx.secrets.delete(KEY); this.post({ type: "auth", signedIn: false, note: "Please sign in again." }); }
      else if (e.stopped) this.post({ type: "stopped" });
      // Out of tokens, repairs or session minutes (402): no point asking again; say when it comes back and offer the plans.
      else if (e.status === 402 || e.limit) this.post({ type: "limit", text: e.message, upgrade: e.upgrade !== false });
      // The AI is at its limit for the minute (429): like Claude Code, CodeFix waits and asks again by itself (3 times).
      else if (e.status === 429 && (opts.busyTries ?? 0) < 3) retry = (opts.busyTries ?? 0) + 1;
      else this.post({ type: "error", text: e.message + (e.status === 429 ? " (I tried again 3 times over 2 minutes. Try again in a few minutes, or send fewer files at a time.)" : "") });
    } finally {
      this.busy = false; this.req = null;
      if (!again && !retry) this.post({ type: "thinking", on: false });
    }
    if (retry) {
      const secs = [20, 40, 60][retry - 1];
      this.post({ type: "busyWait", secs, n: retry });
      let stop = false; this.stopWait = () => { stop = true; };
      for (let i = 0; i < secs * 5 && !stop; i++) await new Promise((r) => setTimeout(r, 200));
      this.stopWait = null;
      if (stop) { this.post({ type: "thinking", on: false }); return this.post({ type: "stopped" }); }
      this.attached = attachedAtStart;
      this.post({ type: "thinking", on: false, keep: true });
      return this.send(text, mode, { ...opts, busyTries: retry });
    }
    if (again) { this.attached = again.attached; this.post({ type: "thinking", on: false, keep: true }); return this.send(text, mode, again.opts); }
    if (fixAgain) return this.selfFix(fixAgain, mode);
  }

  // CODEFIX.md at the top of the project: the notes CodeFix keeps (how to run it, folders, rules, done, next), like
  // Claude Code's CLAUDE.md. Read before every message so every chat starts knowing the project.
  async projectNotes() {
    const root = vscode.workspace.workspaceFolders?.[0]; if (!root) return "";
    try { return Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root.uri, "CODEFIX.md"))).toString("utf8").slice(0, 12_000); } catch { return ""; }
  }
  // CodeFix looks around the project itself: search (every line with the words), read (a file or some of its lines),
  // list (a folder). Read-only, inside the open folders, never secret files (.env, keys) or packages; each shown as a step.
  async look(asks) {
    const out = [], rel = (u) => vscode.workspace.asRelativePath(u, true);
    const roots = vscode.workspace.workspaceFolders ?? [];
    const inside = (u) => roots.some((w) => u.path.toLowerCase().startsWith(w.uri.path.toLowerCase().replace(/\/?$/, "/")) || u.path.toLowerCase() === w.uri.path.toLowerCase());
    const where = (p) => { const clean = p.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/\/$/, ""); const w = roots.find((r) => clean === r.name || clean.startsWith(r.name + "/")); const base = w ?? roots[0]; if (!base) return null; const restPath = w ? clean.slice(w.name.length).replace(/^\//, "") : clean; const u = restPath && restPath !== "." ? vscode.Uri.joinPath(base.uri, ...restPath.split("/")) : base.uri; return inside(u) && !restPath.split("/").includes("..") ? u : null; };
    let runs = 0;
    for (const a of asks.slice(0, 6)) {
      try {
        if (a.op === "run") { const got = await this.check(a.arg, runs + 1); if (!/^run: [^\n]*\n\(not run/.test(got)) runs++; out.push(got); } // only checks that really ran count
        else if (a.op === "search") {
          const q = a.arg.slice(0, 120), low = q.toLowerCase();
          const files = await vscode.workspace.findFiles("**/*", SKIP, 1500).catch(() => []);
          const hits = []; let n = 0;
          for (const u of files) {
            if (hits.length >= 40) break;
            const name = rel(u); if (SECRET_FILE.test(name) || /\.(?:png|jpe?g|gif|webp|ico|svg|woff2?|ttf|eot|mp[34]|zip|pdf|exe|dll|bin|lock)$/i.test(name)) continue;
            let text; try { const buf = await vscode.workspace.fs.readFile(u); if (buf.length > 400_000) continue; text = Buffer.from(buf).toString("utf8"); } catch { continue; }
            if (!text.toLowerCase().includes(low)) continue;
            n++;
            text.split(/\r?\n/).forEach((line, i) => { if (hits.length < 40 && line.toLowerCase().includes(low)) hits.push(`${name}:${i + 1}: ${line.trim().slice(0, 200)}`); });
          }
          this.post({ type: "looked", what: `Searched the project for “${q}”`, n: hits.length });
          out.push(`search: ${q}\n${hits.length ? hits.join("\n") : "(nothing found)"}`);
        } else if (a.op === "read") {
          const m = /^(.+?)(?::(\d+)(?:-(\d+))?)?$/.exec(a.arg); const p = m[1].trim();
          let u = where(p);
          try { if (u) await vscode.workspace.fs.stat(u); } catch { u = null; }
          if (!u) { const f = (await this.findProjectFiles([p]))[0]; u = f?.uri ?? null; }
          if (!u || SECRET_FILE.test(rel(u))) { this.post({ type: "looked", what: `Couldn't read ${p}${u ? " (it can hold passwords or keys)" : " (not found)"}`, n: 0, miss: true }); out.push(`read: ${p}\n(${u ? "a secret file: not sent" : "no such file"})`); continue; }
          const lines = Buffer.from(await vscode.workspace.fs.readFile(u)).toString("utf8").split(/\r?\n/);
          const from = m[2] ? Math.max(1, Number(m[2])) : 1, to = Math.min(lines.length, m[3] ? Number(m[3]) : m[2] ? from + 80 : 600);
          this.post({ type: "looked", what: `Read ${rel(u)}${m[2] || lines.length > 600 ? ` (lines ${from}–${to})` : ""}`, n: to - from + 1 });
          out.push(`read: ${rel(u)} (lines ${from}-${to} of ${lines.length})\n` + lines.slice(from - 1, to).map((l, i) => `${from + i}| ${l}`).join("\n").slice(0, 40_000));
        } else if (a.op === "list") {
          const u = where(a.arg); if (!u) { out.push(`list: ${a.arg}\n(no such folder)`); continue; }
          const items = (await vscode.workspace.fs.readDirectory(u)).filter(([n]) => !/^(?:node_modules|\.git|dist|build|\.next|coverage|\.venv|venv|__pycache__)$/.test(n)).sort((x, y) => (y[1] - x[1]) || x[0].localeCompare(y[0]));
          this.post({ type: "looked", what: `Listed ${a.arg === "." ? "the project's top folder" : rel(u)}`, n: items.length });
          out.push(`list: ${a.arg}\n` + items.slice(0, 200).map(([n, t]) => (t === vscode.FileType.Directory ? n + "/" : n)).join("\n"));
        }
      } catch (e) { out.push(`${a.op}: ${a.arg}\n(couldn't: ${e.message})`); }
    }
    return out.join("\n\n");
  }

  // A check CodeFix asked to run while it works (run: in LOOK): only tests, type check, build, lint and git's read-only
  // commands, 2 per look, each shown as a card. Its output (the last lines) and exit code go back to the AI, never as a
  // "failed command" banner; one that hangs is stopped after 3 minutes, a test runner in watch mode once it has printed.
  async check(cmd, n) {
    const c = String(cmd ?? "").replace(/^\s*[$>]\s+/, "").trim().slice(0, 300);
    if (n > 2) return `run: ${c}\n(not run: at most 2 checks per look)`;
    if (!(vscode.workspace.workspaceFolders ?? []).length) return `run: ${c}\n(not run: no project folder is open)`;
    if (!isCheck(c)) { this.post({ type: "looked", what: `Didn't run ${c.slice(0, 60)} (only checks that change nothing run by themselves)`, n: 0, miss: true }); return `run: ${c}\n(not run: only checks that change no files can run while you look: tests, type check, build, lint, git status/diff/log. Put other commands in code blocks in your answer.)`; }
    const r = await this.runCommand(c, { auto: true, check: true, maxMs: 180_000 });
    if (!r || r.cancelled) return `run: ${c}\n(not run)`;
    if (r.stopped) return `run: ${c}\n(they stopped it)`;
    if (r.untracked || !r.run) { this.post({ type: "looked", what: `Ran ${c.slice(0, 60)}, but this terminal doesn't show CodeFix what it printed`, n: 0, miss: true }); return `run: ${c}\n(it ran in their terminal, but this terminal doesn't tell CodeFix what it printed, so you can't see the result: ask them what it shows, or go on without it)`; }
    r.run.sentWith = true;
    if (r.timeout || r.watching) try { r.run.terminal.sendText("\x03", false); } catch { /* closed */ }
    return `run: ${c}\n${runText(r.run)}${r.watching ? "\n(it went into watch mode, so CodeFix stopped it after the results above)" : r.timeout ? "\n(still going after 3 minutes, so CodeFix stopped it; the lines above are what it printed)" : ""}`;
  }

  // Paths CodeFix asked for → files in the open folder (exact path first, else the one file that ends with it).
  async findProjectFiles(paths) {
    const out = [];
    for (const want of paths.slice(0, 6)) {
      const clean = want.replace(/^\.?\//, "").replace(/\\/g, "/");
      // In a workspace with several folders, names start with the folder's name ("vidora - mobile/server/…"): look inside that folder.
      const root = (vscode.workspace.workspaceFolders ?? []).find((w) => clean.startsWith(w.name + "/"));
      const glob = root ? new vscode.RelativePattern(root, clean.slice(root.name.length + 1)) : `**/${clean}`;
      let hits = await vscode.workspace.findFiles(glob, SKIP, 5).catch(() => []);
      if (!hits.length && root) hits = await vscode.workspace.findFiles(`**/${clean.slice(root.name.length + 1)}`, SKIP, 5).catch(() => []);
      const rel = (u) => vscode.workspace.asRelativePath(u, true);
      const hit = hits.find((u) => rel(u) === clean) ?? hits.find((u) => rel(u).endsWith("/" + clean) || rel(u) === clean) ?? (hits.length === 1 ? hits[0] : null);
      if (hit && !out.some((f) => f.uri.toString() === hit.toString())) out.push({ uri: hit, path: vscode.workspace.asRelativePath(hit, false) });
    }
    return out;
  }

  // A command goes to a "CodeFix" terminal: by itself in Edit automatically (like Claude Code), or when you press ▶ Run.
  // A path that starts with a workspace folder's name ("vidora - web/app") is turned into that folder, and commands
  // that can delete or overwrite things always ask first. Resolves when the command is finished ({ code }), when an
  // app it starts is ready ({ ready }) or shows an error ({ broken }), or { skipped } when that app is already running.
  async runCommand(cmd, opts = {}) {
    let c = cmd.split("\n").map((l) => l.replace(/^\s*[$>]\s+/, "").trim()).filter((l) => l && !l.startsWith("#")).join(" && ");
    if (!c || c.length > 1000) return;
    // Git in a folder that isn't a repository yet: set one up first (git init -b main). A push with no remote can't
    // work, so it isn't run: CodeFix says how to put the project on GitHub instead. Works for ▶ Run and Run all alike.
    if (/(?:^|&&\s*)git\s+(?!init\b|clone\b|--version\b|config\b)/.test(c) && !opts.gitSetup && !opts.check) {
      let g = this.gitState();
      if (!g.repo) {
        this.post({ type: "gitInit" });
        const r0 = await this.runCommand("git init -b main", { auto: true, gitSetup: true });
        if (!r0 || r0.cancelled || r0.stopped || r0.code) return r0 ?? { cancelled: true };
        g = this.gitState();
      }
      // Before the first git add: a Node project's packages (node_modules), build output and .env files stay out of git.
      if (/(?:^|&&\s*)git\s+add\b/.test(c)) this.ensureGitignore();
      if (/(?:^|&&\s*)git\s+push\b/.test(c) && g.repo && !g.remote && !/git\s+remote\s+add\b/.test(c)) { this.post({ type: "noRemote" }); return { cancelled: true }; }
    }
    const DANGER = /\brm\s+-[a-z]*(rf|fr)|\brm\s+-[a-z]*r\b|\bdel\s+\/[sq]|\brmdir\s+\/s|\bformat\s+[a-z]:|\bmkfs|\bdd\s+if=|git\s+push\b.*(--force|\s-f\b)|git\s+reset\s+--hard|git\s+clean\s+-[a-z]*f|drop\s+(database|table|schema)|\bshutdown\b|Remove-Item\b.*-Recurse|chmod\s+-R\s+777|(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z)?sh\b|\biwr\b[^|]*\|\s*iex|prisma\s+migrate\s+reset|--accept-data-loss/i;
    if (DANGER.test(c)) {
      const ok = await vscode.window.showWarningMessage(`This command can delete or overwrite things:\n\n${c}\n\nRun it only if you're sure.`, { modal: true }, "Run anyway");
      if (ok !== "Run anyway") return { cancelled: true };
    } else if (opts.auto && !everyday(c)) {
      // Not an everyday command (install, build, test, start, git status…): CodeFix asks before running it by itself.
      const ok = await vscode.window.showInformationMessage(`CodeFix wants to run this command:\n\n${c}\n\nIt isn't on CodeFix's list of everyday commands, so it asks first.`, { modal: true }, "Run it");
      if (ok !== "Run it") { this.post({ type: "cmdSkipped", cmd: c }); return { cancelled: true }; }
    }
    const folders = vscode.workspace.workspaceFolders ?? [];
    let cwd = folders[0]?.uri;
    // "cd <folder>": a folder name of the workspace becomes that folder; a path that isn't there ("vidora/app" when the
    // project is "vidora - web/app") becomes the folder that is, found by dropping the front folders one by one.
    const cdm = c.match(/^cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))/);
    if (cdm) {
      const want = (cdm[1] ?? cdm[2] ?? cdm[3]).replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
      const isDir = async (base, rel) => !rel || (await vscode.workspace.fs.stat(vscode.Uri.joinPath(base, rel)).then((x) => (x.type & vscode.FileType.Directory) !== 0, () => false));
      let found = null;
      const named = folders.find((w) => want === w.name || want.startsWith(w.name + "/"));
      if (named) found = { f: named, rest: want.slice(named.name.length + 1) };
      else if (!/^([a-z]:|\/|~)/i.test(want) && !want.split("/").includes("..")) {
        const parts = want.split("/").filter(Boolean);
        search: for (let k = 0; k < parts.length; k++) for (const f of folders) {
          const rest = parts.slice(k).join("/");
          if (await isDir(f.uri, rest)) { found = { f, rest }; break search; }
        }
      }
      if (found) { cwd = found.f.uri; c = (found.rest ? `cd "${found.rest}"` : "") + c.slice(cdm[0].length); }
    }
    c = c.replace(/^\s*&&\s*/, "").trim();
    const ps = /powershell(\.exe)?$/i.test(vscode.env.shell ?? "");
    if (ps && c.includes("&&")) { const parts = c.split(/\s*&&\s*/); c = parts.slice(1).reduce((acc, x) => `${acc}; if ($?) { ${x} }`, parts[0]); }
    // The app is started once: when its start command is already running for this folder, it isn't started again
    // (a second copy only moves to the next port, 5174, and confuses which one is right). Vite and Next reload by themselves.
    const start = runTitle(c) === "Start the app";
    const sub = (c.match(/^cd\s+"([^"]+)"/)?.[1] ?? "").toLowerCase();
    const base = (cwd?.fsPath ?? "").toLowerCase();
    if (start) {
      const live = this.liveApp(base, sub);
      if (live) {
        this.post({ type: "already", cmd: c, url: live.url ?? "" });
        return { skipped: true, url: live.url };
      }
    }
    // One CodeFix terminal per folder that isn't busy: a command never goes into a terminal where the app is running
    // (it would be typed into the app, not run), so that gets a second terminal.
    this.terminals ??= new Map();
    this.appTerms ??= new Map();
    const where = cwd?.toString() ?? "";
    const alive = (x) => x && vscode.window.terminals.includes(x);
    const busy = (x) => this.appTerms.has(x) || terminalRuns.some((r) => r.terminal === x && r.code == null && !r.end);
    const list = (this.terminals.get(where) ?? []).filter(alive);
    let t = list.find((x) => !busy(x));
    if (!t) {
      const name = (folders.length > 1 && cwd ? `CodeFix · ${folders.find((w) => w.uri.toString() === where)?.name ?? ""}` : "CodeFix") + (list.length ? ` ${list.length + 1}` : "");
      t = vscode.window.createTerminal({ name, ...(cwd ? { cwd } : {}) }); list.push(t);
    }
    this.terminals.set(where, list);
    if (start) this.appTerms.set(t, { base, sub, at: Date.now() });
    t.show(true);
    if (c) t.sendText(c, true);
    // A card in the chat follows this command: Running → Done / Failed (exit code), its time, and its output.
    const id = "run" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    this.runCards ??= [];
    // Without shell integration CodeFix can't see the command start or end: after a few seconds it goes on.
    let card = null;
    const done = new Promise((resolve) => {
      if (!c) return resolve({ code: 0 });
      card = { id, terminal: t, at: Date.now(), run: null, start, check: !!opts.check, resolve: (x) => { if (card.over) return; card.over = true; clearTimeout(card.timer); resolve(x); } };
      card.timer = setTimeout(() => {
        if (!card.run) return card.resolve({ untracked: true });
        card.timer = setTimeout(() => card.resolve({ timeout: true, run: card.run }), opts.maxMs ?? (start ? 120_000 : 15 * 60_000));
      }, 4000);
      this.runCards.push(card); if (this.runCards.length > 20) this.runCards.shift();
    });
    this.post({ type: "ran", id, cmd: c || "(opened the folder)", title: runTitle(c), tracked: !!(c && vscode.window.onDidStartTerminalShellExecution), auto: !!opts.auto });
    return done;
  }

  // The app this folder already has running (its start command still going), with the address it printed.
  liveApp(base, sub) {
    for (const [t, a] of this.appTerms ?? []) if (!vscode.window.terminals.includes(t)) this.appTerms.delete(t);
    const addr = (out) => [...String(out).matchAll(/(?:Local|local|ready|listening|running)[^\n]*?(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d+\/?)/g)].at(-1)?.[1]?.replace(/127\.0\.0\.1|\[::1\]/, "localhost");
    for (const r of [...terminalRuns].reverse()) {
      if (r.code != null || r.end || runTitle(r.cmd) !== "Start the app") continue;
      const rs = (r.cmd.match(/^cd\s+"([^"]+)"/)?.[1] ?? "").toLowerCase(), rc = (r.cwd ?? "").toLowerCase();
      if (base && rc && !(rc.startsWith(base) || base.startsWith(rc))) continue;
      if ((rs || sub) && rs !== sub && !(sub && rc.endsWith(sub.replace(/\//g, "\\")))) continue;
      return { url: addr(r.out) };
    }
    // A terminal with no shell integration where CodeFix started the app, still open.
    for (const [, a] of this.appTerms ?? []) if (a.base === base && a.sub === sub && !vscode.window.onDidStartTerminalShellExecution) return { url: null };
    return null;
  }

  // Edit automatically: the answer's commands run by themselves, one after another, like Claude Code. Each waits for the
  // one before; a failure stops the rest and CodeFix reads the error to fix it. When the app is ready its preview opens.
  async runAll(cmds, { report = true, previewLast = false } = {}) {
    // One run at a time: a second Run all while commands are still going would run them twice (git then fails with
    // "another git process is running").
    if (this.allRunning) { this.post({ type: "busyRunning" }); return false; }
    let ok = true; this.stopRuns = false; this.allRunning = true;
    // The answer's files go in first (Edit automatically writes them right after the answer shows).
    for (let i = 0; this.busy && i < 600; i++) await new Promise((r) => setTimeout(r, 200));
    const list = cmds.slice(0, 8);
    for (const [i, cmd] of list.entries()) {
      if (this.stopRuns) { ok = false; break; }
      const r = await this.runCommand(String(cmd), { auto: true });
      if (!r || r.cancelled || r.stopped || this.stopRuns) { ok = false; break; }
      if (r.code || r.broken) { ok = false; if (r.run) setTimeout(() => this.autoTerm(r.run), 400); break; }
      if ((r.ready || r.skipped) && (!previewLast || i === list.length - 1)) { // the backend and frontend: show the frontend
        const own = this.ownAddress(); const u = own?.url ?? r.url;
        if (u) await this.preview(u, { start: false });
      }
    }
    this.allRunning = false;
    if (report) this.post({ type: "ranAll", ok });
    return ok;
  }
  // ■ Stop on a command's card, or while commands run: Ctrl+C in its terminal, and the commands after it don't start.
  stopRun(id) {
    const cards = (this.runCards ?? []).filter((c) => !c.over && (!id || c.id === id));
    for (const c of cards) { try { c.terminal.sendText("\x03", false); } catch { /* closed */ } c.resolve?.({ stopped: true }); this.post({ type: "runStopped", id: c.id }); }
    if (!id) this.stopRuns = true;
  }

  // The job is done (Edit automatically, files changed): show what was built, like a developer would. The app's own
  // start script (dev, else start) runs if the app isn't running yet (npm install first when its packages are missing),
  // and the preview opens when it's ready. Nothing happens in a project without one.
  async finishJob() {
    // Only notes changed (CODEFIX.md, a README): nothing to build or start.
    const changed = [...(this.job?.files?.values() ?? [])].map((x) => x.path);
    if (changed.length && changed.every((p) => /\.(?:md|markdown|txt)$/i.test(p))) return this.post({ type: "ranAll", ok: true });
    const apps = await this.findApps(), app = apps[0];
    if (app && (this.verifyRounds ?? 0) < 3) {
      this.verifyRounds = (this.verifyRounds ?? 0) + 1;
      const cmds = (await Promise.all(apps.map((a) => this.verifyCommands(a)))).flat(); // the frontend's and the backend's checks
      if (cmds.length) {
        this.post({ type: "verifying", what: cmds.map((c) => c.replace(/^cd "[^"]*" && /, "")).join(", then ") });
        const ok = await this.runAll(cmds, { report: false });
        if (!ok) { this.post({ type: "verified", ok: false }); return this.post({ type: "ranAll", ok: false }); } // CodeFix reads the failure and fixes it
        this.post({ type: "verified", ok: true });
      }
    }
    return this.showApp(apps);
  }
  // The checks a developer runs before saying done: the project's type check or build, then its tests (never watch mode).
  async verifyCommands(app) {
    const { j, cd, pm } = app, sc = j.scripts ?? {}, run = (n) => cd + (pm === "npm" ? `npm run ${n}` : `${pm} ${n}`);
    const out = [];
    if (!(await this.exists(vscode.Uri.joinPath(app.u, "..", "node_modules")))) out.push(cd + (pm === "yarn" ? "yarn" : pm + " install"));
    const check = ["typecheck", "type-check", "check-types", "tsc"].find((n) => sc[n]);
    if (check) out.push(run(check));
    else if (sc.build && !/\b(?:serve|start|dev|watch)\b/.test(sc.build)) out.push(run("build"));
    else if (await this.exists(vscode.Uri.joinPath(app.u, "..", "tsconfig.json"))) out.push(cd + "npx tsc --noEmit");
    const t = sc.test ?? "";
    if (t && !/no test specified/i.test(t) && !/--watch\b/.test(t)) out.push(/\bvitest\b/.test(t) && !/\brun\b/.test(t) ? cd + "npx vitest run" : run("test"));
    return out;
  }
  // The project's app: the package.json with a dev or start script nearest the top, with how to reach its folder.
  async findApp() { return (await this.findApps())[0] ?? null; }
  // The project's apps: one app (its dev script may start the frontend and the backend together), or a separate
  // frontend and backend (client/ and server/, frontend/ and backend/…), each with its own package.json. The backend
  // comes first and the frontend last, so the preview shows the frontend.
  async findApps() {
    const found = await vscode.workspace.findFiles("**/package.json", "**/node_modules/**", 20).catch(() => []);
    const apps = [];
    for (const u of found) {
      try { const j = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(u)).toString("utf8")); if (j.scripts?.dev || j.scripts?.start) apps.push({ u, j }); } catch { /* not readable */ }
    }
    if (!apps.length) return [];
    apps.sort((a, b) => a.u.path.length - b.u.path.length);
    const top = apps[0], both = /\b(?:concurrently|npm-run-all|run-p|turbo|nx|lerna)\b|--prefix\b|--workspaces?\b|&\s*npm\b/.test(top.j.scripts?.dev ?? top.j.scripts?.start ?? "");
    const deps = (j) => Object.keys({ ...j.dependencies, ...j.devDependencies }).join(" ");
    const FRONT = /\b(?:vite|next|react-scripts|nuxt|@angular\/core|@sveltejs\/kit|astro|expo|gatsby|@remix-run\/dev)\b/, BACK = /\b(?:express|fastify|koa|@hapi\/hapi|@nestjs\/core|hono|@adonisjs\/core|nodemon|ts-node-dev)\b/;
    const kind = (a) => FRONT.test(deps(a.j)) ? "front" : BACK.test(deps(a.j)) || /\b(?:server|backend|api)\b/i.test(path.posix.dirname(a.u.path).split("/").pop()) ? "back" : "";
    let pick = [top];
    if (!both) {
      // A separate frontend and backend: the nearest of each, backend first.
      const front = apps.find((a) => kind(a) === "front"), back = apps.find((a) => kind(a) === "back");
      if (front && back) pick = [back, front];
    }
    return Promise.all(pick.map((a) => this.appInfo(a)));
  }
  async appInfo({ u, j }) {
    const w = vscode.workspace.getWorkspaceFolder(u), multi = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    const rel = w ? path.posix.dirname(path.posix.relative(w.uri.path, u.path)) : ".";
    const sub = [multi && w ? w.name : "", rel && rel !== "." ? rel : ""].filter(Boolean).join("/");
    const pm = (await this.exists(vscode.Uri.joinPath(u, "..", "pnpm-lock.yaml"))) ? "pnpm" : (await this.exists(vscode.Uri.joinPath(u, "..", "yarn.lock"))) ? "yarn" : "npm";
    return { u, j, pm, cd: sub ? `cd "${sub}" && ` : "" };
  }
  // Starts each app (the backend, then the frontend), installing first where packages are missing.
  async showApp(apps) {
    apps ??= await this.findApps();
    if (!Array.isArray(apps)) apps = apps ? [apps] : [];
    if (!apps.length) return this.post({ type: "ranAll", ok: true });
    const cmds = [];
    for (const { u, j, pm, cd } of apps) {
      const script = j.scripts?.dev ? "dev" : "start";
      if (!(await this.exists(vscode.Uri.joinPath(u, "..", "node_modules")))) cmds.push(cd + (pm === "yarn" ? "yarn" : pm + " install"));
      cmds.push(cd + (script === "start" ? (pm === "npm" ? "npm start" : pm + " start") : (pm === "npm" ? "npm run dev" : pm + " dev")));
    }
    if (apps.length > 1) this.post({ type: "bothApps", n: apps.length });
    return this.runAll(cmds, { previewLast: apps.length > 1 });
  }
  // They asked to see the app ("run it so I can see it", "open localhost"), in either mode: CodeFix starts it itself
  // (installing first when needed) and opens the preview, or opens the preview when it's already running.
  async startApp() {
    const apps = await this.findApps();
    if (!apps.length) { this.post({ type: "noApp" }); return this.post({ type: "ranAll", ok: true }); }
    return this.showApp(apps);
  }
  async exists(u) { return vscode.workspace.fs.stat(u).then(() => true, () => false); }

  // The project's git state, read from its .git folder (no command): is it a repository, which branch, which remote.
  // A remote address never carries a password or token (user:token@ is taken out).
  gitState() {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) return { repo: false, text: "" };
    let dir = root, git = null;
    for (let i = 0; i < 30; i++) {
      const g = path.join(dir, ".git");
      if (fs.existsSync(g)) { git = g; break; }
      const up = path.dirname(dir); if (up === dir) break; dir = up;
    }
    if (!git) return { repo: false, remote: false, text: "not a git repository yet (no .git folder in this project or above it)" };
    try {
      if (fs.statSync(git).isFile()) { const m = /gitdir:\s*(.+)/.exec(fs.readFileSync(git, "utf8")); if (m) git = path.resolve(dir, m[1].trim()); }
      const head = fs.readFileSync(path.join(git, "HEAD"), "utf8").trim(), branch = /^ref: refs\/heads\/(.+)$/.exec(head)?.[1] ?? "(detached)";
      const cfg = fs.existsSync(path.join(git, "config")) ? fs.readFileSync(path.join(git, "config"), "utf8") : "";
      const remotes = [...cfg.matchAll(/\[remote "([^"]+)"\][^[]*?url\s*=\s*(\S+)/g)].map((m) => `${m[1]} = ${m[2].replace(/\/\/[^@/]+@/, "//")}`);
      return { repo: true, remote: remotes.length > 0, text: `a git repository on branch ${branch}; ${remotes.length ? "remote " + remotes.join(", ") : "no remote yet (not on GitHub)"}`.slice(0, 300) };
    } catch { return { repo: true, remote: true, text: "a git repository" }; }
  }

  ensureGitignore() {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root || !fs.existsSync(path.join(root, "node_modules"))) return;
    const file = path.join(root, ".gitignore");
    try {
      if (!fs.existsSync(file)) {
        fs.writeFileSync(file, "node_modules/\ndist/\nbuild/\n.next/\n.env\n.env.*\n!.env.example\n*.log\n");
        this.post({ type: "gitignore", made: true });
      } else if (!/^\/?node_modules\/?\s*$/m.test(fs.readFileSync(file, "utf8"))) {
        fs.appendFileSync(file, "\nnode_modules/\n");
        this.post({ type: "gitignore", made: false });
      }
    } catch { /* read-only folder: git add still runs */ }
  }

  // What is running in the terminals now, for CodeFix to know (so it doesn't start the app a second time).
  runningNow() {
    return terminalRuns.filter((r) => r.code == null && !r.end && r.cmd.trim()).slice(-4).map((r) => {
      const u = [...r.out.matchAll(/(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d+\/?)/g)].at(-1)?.[1];
      return `${r.cmd.split("\n")[0].slice(0, 140)}${r.cwd ? ` (in ${r.cwd.split(/[\\/]/).pop()})` : ""}${u ? ` at ${u.replace(/127\.0\.0\.1|\[::1\]/, "localhost")}` : ""}${r.broken ? " — it shows an error" : ""}`;
    }).join("\n").slice(0, 600);
  }
  // 🌐 Open preview: a local address (like http://localhost:5173) opens inside VS Code, next to your code.
  async preview(url, { start = true } = {}) {
    let u = url.replace("0.0.0.0", "localhost");
    if (!/^https?:\/\/[^\s"'<>]+$/i.test(u)) return;
    // The app in this project may be on another port than the answer said (Vite: "Port 5173 is in use, trying another
    // one", then "Local: http://localhost:5174/"): the address its own terminal printed wins, so another program
    // already on that port (another project) is never shown as this one.
    const own = this.ownAddress();
    const asked = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::(\d+))?(\/[^\s]*)?$/i.exec(u);
    if (own && asked && own.port !== asked[1]) {
      const was = u; u = own.url.replace(/\/$/, "") + (asked[2] && asked[2] !== "/" ? asked[2] : "/");
      this.post({ type: "movedPort", from: was, to: u });
    }
    // Nothing running there yet: say so (and how to start it) instead of a "connection refused" page.
    const m = /^https?:\/\/(localhost|127\.0\.0\.1)(?::(\d+))?/i.exec(u);
    if (m) {
      const port = Number(m[2] || (u.startsWith("https") ? 443 : 80));
      const open = (host) => new Promise((ok) => { const s = net.connect({ host, port }); const t = setTimeout(() => { s.destroy(); ok(false); }, 900); s.on("connect", () => { clearTimeout(t); s.destroy(); ok(true); }); s.on("error", () => { clearTimeout(t); ok(false); }); });
      if (!(await open("127.0.0.1")) && !(await open("::1"))) {
        // Nothing there yet: start this project's app (its own start script) and open the preview when it's ready.
        if (start && !this.allRunning && (await this.findApp())) { this.post({ type: "starting", url: u }); return this.startApp(); }
        return this.post({ type: "notRunning", url: u, port });
      }
    }
    try { await vscode.commands.executeCommand("simpleBrowser.show", u); }
    catch { await vscode.env.openExternal(vscode.Uri.parse(u)); }
  }

  // The local address the newest still-running command in this workspace printed (npm run dev and the like).
  ownAddress() {
    const roots = (vscode.workspace.workspaceFolders ?? []).map((w) => w.uri.fsPath.toLowerCase());
    for (const r of [...terminalRuns].reverse()) {
      if (r.code != null || r.end) continue;
      if (roots.length && r.cwd && !roots.some((x) => r.cwd.toLowerCase().startsWith(x))) continue;
      const all = [...r.out.matchAll(/(?:Local|local|➜\s+Local|ready|listening|running)[^\n]*?(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)\/?)/g)];
      const m = all.at(-1);
      if (m) return { url: m[1].replace("127.0.0.1", "localhost").replace("[::1]", "localhost"), port: m[2] };
    }
    return null;
  }
  // A file CodeFix wrote that wasn't sent: the same file in the project (replaced whole), or a new file in the project
  // folder. Only plain relative paths inside the open folder; never outside it or inside .git.
  async projectTarget(p) {
    const clean = String(p).replace(/\\/g, "/").replace(/^\.?\//, "");
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (!folders.length || !clean || clean === "snippet" || /^[a-z]:|^\/|(^|\/)\.\.(\/|$)|(^|\/)\.git(\/|$)|[<>:"|?*\x00-\x1f]/i.test(clean)) return null;
    const [hit] = await this.findProjectFiles([clean]);
    if (hit) {
      try {
        const doc = await vscode.workspace.openTextDocument(hit.uri); const code = doc.getText();
        return { uri: hit.uri, start: 0, end: code.length, original: code, path: hit.path };
      } catch { return null; }
    }
    const root = folders.find((w) => clean.startsWith(w.name + "/")) ?? folders[0];
    // "E-commerce/src/types.ts" in a project whose folder is itself E-commerce means src/types.ts, not a second
    // E-commerce folder inside it (App.tsx then couldn't find ./types). With one folder open, the folder's own name is
    // dropped when the rest fits the project: its first folder is already there, or no folder by that name is.
    let rel = clean;
    if (clean.startsWith(root.name + "/")) {
      const rest = clean.slice(root.name.length + 1), first = rest.split("/")[0];
      const has = (...seg) => vscode.workspace.fs.stat(vscode.Uri.joinPath(root.uri, ...seg)).then(() => true, () => false);
      if (folders.length > 1 || (rest.includes("/") && await has(first)) || !(await has(root.name))) rel = rest;
    }
    return { uri: vscode.Uri.joinPath(root.uri, ...rel.split("/")), isNew: true, path: folders.length > 1 ? `${root.name}/${rel}` : rel };
  }

  // ⚠ Fix problems: every file with errors in VS Code's Problems list, with the errors, in one go.
  problemFiles() {
    return vscode.languages.getDiagnostics()
      .filter(([u, d]) => u.scheme === "file" && !/[\\/](node_modules|dist|build|\.next|vendor)[\\/]/.test(u.fsPath) && d.some((x) => x.severity === vscode.DiagnosticSeverity.Error))
      .map(([u, d]) => ({ uri: u, path: vscode.workspace.asRelativePath(u, false), errors: d.filter((x) => x.severity === vscode.DiagnosticSeverity.Error) }));
  }
  pushTerminal() {
    // One clean line: the first command typed (a pasted block shows "+ N more"), never lines run together.
    const r = lastFailed(); const ls = r ? String(r.cmd).split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean) : [];
    this.post({ type: "termFail", live: !!(r && r.code == null), cmd: ls.length ? (ls[0].length > 60 ? ls[0].slice(0, 57) + "…" : ls[0]) + (ls.length > 1 ? " (+" + (ls.length - 1) + " more)" : "") : "" });
  }
  // A command CodeFix ran (▶ Run, in a "CodeFix" terminal) shows an error: in Edit automatically, CodeFix reads it and
  // fixes it by itself, once per run, like Claude Code reading a failed command's output.
  autoTerm(run) {
    if (run.autoAsked || !run.term.startsWith("CodeFix") || !this.ctx.globalState.get("codefix.auto") || this.busy) return;
    run.autoAsked = true;
    this.post({ type: "termAuto", cmd: String(run.cmd).split("\n")[0].slice(0, 80) });
    return this.readTerminal("", "fix", true, true);
  }
  // Read what the terminal shows and ask about it. The last command CodeFix saw (or the one that failed); when the
  // terminal has no shell integration, the visible terminal text is copied (your clipboard is put back afterwards).
  async readTerminal(text, mode, failed, inJob = false) {
    const active = vscode.window.activeTerminal;
    let run = failed ? lastFailed() : [...terminalRuns].reverse().find((r) => !active || r.terminal === active) ?? terminalRuns.at(-1);
    let block = run && run.out.trim() ? runText(run) : "";
    if (run) run.sentWith = true; // its output is sent now, so the next message doesn't send it again
    if (!block) {
      const t = active ?? vscode.window.terminals.at(-1);
      if (!t) return this.post({ type: "error", text: "There's no terminal open. Open one (Ctrl+`), run your command, then press ⌨ again." });
      const saved = await vscode.env.clipboard.readText();
      try {
        t.show(true);
        await vscode.commands.executeCommand("workbench.action.terminal.selectAll");
        await vscode.commands.executeCommand("workbench.action.terminal.copySelection");
        await vscode.commands.executeCommand("workbench.action.terminal.clearSelection");
        const got = cleanTerm(await vscode.env.clipboard.readText());
        if (got.trim() && got !== saved) block = `TERMINAL (${t.name}, the last lines it shows):\n` + got.trim().slice(-TERM_SEND);
      } catch { /* copying isn't possible in this terminal */ } finally { await vscode.env.clipboard.writeText(saved); }
      if (!block) return this.post({ type: "error", text: "Couldn't read the terminal. Run the command again in VS Code's terminal, then press ⌨." });
    }
    const q = text.trim() || (failed || run?.code ? "This command failed in my terminal. What's wrong and how do I fix it?" : "Here's what my terminal shows. Is anything wrong, and what should I do next?");
    this.post({ type: "termRead", name: run ? `$ ${run.cmd.slice(0, 80)}` : "the terminal" });
    return this.send(q, mode, { error: block, inJob });
  }
  pushProblems() { this.post({ type: "problems", n: this.problemFiles().reduce((n, f) => n + f.errors.length, 0) }); }
  async fixProblems(mode) {
    const list = this.problemFiles().slice(0, this.maxFiles ?? 3);
    if (!list.length) return this.post({ type: "error", text: "VS Code shows no errors right now. 🎉" });
    this.attached = list.map(({ uri, path: p }) => ({ uri, path: p }));
    const error = list.map((f) => f.errors.slice(0, 10).map((d) => `${f.path} line ${d.range.start.line + 1}: ${d.message}`).join("\n")).join("\n");
    return this.send("Fix all the errors VS Code shows in these files.", mode, { noOpen: true, error });
  }

  // Where the original code is now: the same place if unchanged, else the one place it appears; null if it was edited.
  async locate(f) {
    const doc = await vscode.workspace.openTextDocument(f.uri);
    const text = doc.getText();
    if (text.slice(f.start, f.end) === f.original) return { doc, start: f.start, end: f.end };
    const at = text.indexOf(f.original);
    if (at >= 0 && text.indexOf(f.original, at + 1) < 0) return { doc, start: at, end: at + f.original.length };
    return null;
  }

  // Errors VS Code reports in one file (from its language checkers: TypeScript, Python, PHP…).
  errorsIn(uri) {
    return vscode.languages.getDiagnostics(uri).filter((d) => d.severity === vscode.DiagnosticSeverity.Error)
      .map((d) => ({ line: d.range.start.line + 1, msg: String(d.message).split("\n")[0].slice(0, 300) }));
  }
  // Waits until VS Code has checked the file again after an edit (or a few seconds, for files nobody checks).
  waitChecked(uri, ms = 5000) {
    return new Promise((done) => {
      let settle = null;
      const end = () => { clearTimeout(cap); clearTimeout(settle); sub.dispose(); done(); };
      const sub = vscode.languages.onDidChangeDiagnostics((e) => { if (e.uris.some((u) => u.toString() === uri.toString())) { clearTimeout(settle); settle = setTimeout(end, 700); } });
      const cap = setTimeout(end, ms);
    });
  }
  // After a change: did it add errors? Compared with the errors the file had before (lines can move, so by message).
  // Errors that only mean the project isn't set up yet are not CodeFix's mistake: packages not installed (every import
  // says "Cannot find module 'react'", and that one cause brings hundreds of "implicitly has an 'any' type"), or a file
  // of the same job not written yet. For those it offers npm install instead of "fixing" code that is fine.
  async checkChange(id, f, before) {
    await this.waitChecked(f.uri);
    const left = [...before.map((e) => e.msg)];
    const all = this.errorsIn(f.uri).filter((e) => { const i = left.indexOf(e.msg); if (i >= 0) { left.splice(i, 1); return false; } return true; });
    const pkgs = new Set(), files = new Set();
    for (const e of all) {
      const m = SETUP_PKG.exec(e.msg); if (m) { pkgs.add((m[1] || m[2] || m[3] || "").replace(/\/jsx-runtime$/, "")); continue; }
      const r = SETUP_FILE.exec(e.msg); if (r) files.add(r[1] || r[2]);
    }
    pkgs.delete("");
    const setup = (e) => SETUP_PKG.test(e.msg) || SETUP_FILE.test(e.msg) || (pkgs.size > 0 && FOLLOW_ON.test(e.msg));
    const added = all.filter((e) => !setup(e));
    if (pkgs.size || files.size) await this.needsSetup(f, [...pkgs], [...files]);
    // The files that use this one (index.tsx imports App.tsx): a change of exports can break them while this file
    // itself shows no errors (the shop's blank page). They're opened so VS Code checks them, and their import errors
    // count as this change's.
    const deps = await this.dependents(f.uri).catch(() => []);
    f.dependents = [];
    for (const d of deps) {
      const errs = this.errorsIn(d.uri).filter((e) => BROKE_USE.test(e.msg));
      if (!errs.length) continue;
      f.dependents.push(d);
      for (const e of errs) added.push({ line: e.line, msg: e.msg, file: d.path });
    }
    f.added = added;
    this.post({ type: "check", id, path: f.path, ok: !added.length, errors: added.slice(0, 6).map((e) => `${e.file ? e.file + " " : ""}line ${e.line}: ${e.msg}`), more: Math.max(0, added.length - 6), auto: !!this.ctx.globalState.get("codefix.auto"), retry: (this.selfRounds ?? 0) < 2 });
    return { ok: !added.length, added };
  }
  // Files in the project that import this one by a relative path (up to 8), opened so VS Code checks them.
  async dependents(uri) {
    if (!/\.(?:[cm]?[jt]sx?|vue|svelte)$/i.test(uri.path)) return [];
    const ws = vscode.workspace.getWorkspaceFolder(uri); if (!ws) return [];
    const base = path.posix.basename(uri.path).replace(/\.[^.]+$/, ""), want = uri.path.replace(/\.[^./]+$/, "").replace(/\/index$/, "");
    const cands = await vscode.workspace.findFiles(new vscode.RelativePattern(ws, "**/*.{ts,tsx,js,jsx,mjs,cjs,vue,svelte}"), SKIP, 600);
    const out = [];
    for (const c of cands) {
      if (out.length >= 8) break;
      if (c.toString() === uri.toString()) continue;
      let text;
      try { text = Buffer.from(await vscode.workspace.fs.readFile(c)).toString("utf8"); } catch { continue; }
      if (!text.includes(base)) continue;
      const dir = path.posix.dirname(c.path);
      const hit = [...text.matchAll(/(?:from\s*|import\s*\(?\s*|require\(\s*)['"](\.{1,2}\/[^'"\n]+)['"]/g)].some((m) => {
        const r = path.posix.normalize(path.posix.join(dir, m[1])).replace(/\.[cm]?[jt]sx?$|\.vue$|\.svelte$/i, "").replace(/\/index$/, "");
        return r === want;
      });
      if (!hit) continue;
      try { await vscode.workspace.openTextDocument(c); } catch { continue; }
      out.push({ uri: c, path: vscode.workspace.asRelativePath(c, (vscode.workspace.workspaceFolders ?? []).length > 1) });
    }
    if (out.length) await Promise.all(out.map((d) => this.waitChecked(d.uri, 4000)));
    return out;
  }
  // The project needs its packages installed (once per folder per message): a card with ▶ Run npm install.
  async needsSetup(f, pkgs, files) {
    let dir = vscode.Uri.joinPath(f.uri, ".."), pm = null, root = null;
    const ws = vscode.workspace.getWorkspaceFolder(f.uri);
    const has = (u, n) => vscode.workspace.fs.stat(vscode.Uri.joinPath(u, n)).then(() => true, () => false);
    for (let i = 0; i < 12 && ws && dir.path.startsWith(ws.uri.path); i++) {
      if (await has(dir, "package.json")) { root = dir; break; }
      const up = vscode.Uri.joinPath(dir, ".."); if (up.path === dir.path) break; dir = up;
    }
    if (root) pm = (await has(root, "pnpm-lock.yaml")) ? "pnpm install" : (await has(root, "yarn.lock")) ? "yarn" : "npm install";
    const where = root ? vscode.workspace.asRelativePath(root, (vscode.workspace.workspaceFolders ?? []).length > 1) : null;
    const key = (where ?? "") + "|" + pkgs.join(",");
    this.setupShown ??= new Set();
    if (this.setupShown.has(key)) return;
    this.setupShown.add(key);
    const cmd = root ? ((where && where !== root.path && where !== ws?.name && !/^[a-z]:/i.test(where) ? `cd "${where}" && ` : "") + pm) : null;
    this.post({ type: "setup", path: f.path, pkgs: pkgs.slice(0, 8), more: Math.max(0, pkgs.length - 8), files: files.slice(0, 5), cmd, noPkgJson: !root && pkgs.length > 0 });
  }
  // "Fix them": CodeFix gets its own broken file and the errors it added, and repairs only those.
  async selfFix(id, mode = "fix") {
    const f = this.fixes.get(id);
    if (!f?.uri || !f.added?.length) return;
    this.attached = [{ uri: f.uri, path: f.path }, ...(f.dependents ?? []).slice(0, 4).map((d) => ({ uri: d.uri, path: d.path }))]; this.pushFiles();
    const list = f.added.slice(0, 15).map((e) => `${e.file ?? f.path} line ${e.line}: ${e.msg}`).join("\n");
    this.post({ type: "selfFixing", path: f.path, n: f.added.length });
    const others = (f.dependents ?? []).map((d) => d.path);
    return this.send(`Your last change to ${f.path} added these errors${others.length ? ` (also in ${others.join(", ")}, which use${others.length === 1 ? "s" : ""} it)` : ""}. Fix only them, keep everything else as it is, and change no other files${others.length ? ` than ${[f.path, ...others].join(" and ")}` : ""}.`, mode, { selfCheck: true, noOpen: true, error: list });
  }
  // "Undo my change": the file goes back to how it was before CodeFix changed it.
  async undoFix(id) {
    const f = this.fixes.get(id);
    if (!f?.uri || f.prev == null) return;
    const doc = await vscode.workspace.openTextDocument(f.uri);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(f.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), f.prev);
    if (!(await vscode.workspace.applyEdit(edit))) return this.post({ type: "error", text: "VS Code didn't accept the undo — press Ctrl+Z in the file instead." });
    Object.assign(f, { start: 0, end: f.prev.length, original: f.prev, added: [] });
    this.post({ type: "undone", id, path: f.path });
  }

  // Checkpoint: each file as it was before CodeFix first touched it in this job (null: CodeFix created it).
  remember(uri, pathName, before) {
    const job = this.job; if (!job) return;
    const k = uri.toString();
    if (!job.files.has(k)) job.files.set(k, { uri, path: pathName, before });
    this.post({ type: "checkpoint", job: job.id, n: job.files.size, files: [...job.files.values()].map((x) => x.path).slice(0, 12) });
  }
  // "↶ Undo this whole job": every file CodeFix changed goes back as it was, and files it created are removed (asks first).
  async undoJob(id) {
    const job = (this.jobs ?? []).find((j) => j.id === id);
    if (!job || !job.files.size) return;
    const list = [...job.files.values()];
    const made = list.filter((x) => x.before == null).length;
    const ok = await vscode.window.showWarningMessage(`Put back ${list.length - made} file${list.length - made === 1 ? "" : "s"} as they were before this job${made ? ` and remove the ${made} file${made === 1 ? "" : "s"} CodeFix created` : ""}?\n\n${list.map((x) => x.path).slice(0, 15).join("\n")}`, { modal: true }, "Undo the whole job");
    if (ok !== "Undo the whole job") return;
    let done = 0;
    for (const x of list) {
      try {
        const edit = new vscode.WorkspaceEdit();
        if (x.before == null) edit.deleteFile(x.uri, { ignoreIfNotExists: true, recursive: false });
        else { const doc = await vscode.workspace.openTextDocument(x.uri); edit.replace(x.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), x.before); }
        if (await vscode.workspace.applyEdit(edit)) { done++; if (x.before != null) await (await vscode.workspace.openTextDocument(x.uri)).save(); }
      } catch { /* that file couldn't be put back */ }
    }
    job.files.clear();
    this.post({ type: "jobUndone", job: id, n: done, of: list.length });
  }

  async apply(id, auto = false) {
    const f = this.fixes.get(id);
    if (!f?.canApply) return;
    if (f.isNew) {
      let exists = false;
      try { await vscode.workspace.fs.stat(f.uri); exists = true; } catch { /* a new file */ }
      if (exists) { const doc = await vscode.workspace.openTextDocument(f.uri); Object.assign(f, { isNew: false, start: 0, end: doc.getText().length, original: doc.getText() }); }
      else {
        const edit = new vscode.WorkspaceEdit();
        edit.createFile(f.uri, { ignoreIfExists: true });
        this.remember(f.uri, f.path, null);
        edit.insert(f.uri, new vscode.Position(0, 0), f.code);
        if (!(await vscode.workspace.applyEdit(edit))) return this.post({ type: "error", text: `VS Code didn't create ${f.path}.` });
        const doc = await vscode.workspace.openTextDocument(f.uri); await doc.save();
        Object.assign(f, { isNew: false, start: 0, end: f.code.length, original: f.code, prev: null });
        await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.One });
        this.post({ type: "applied", id, auto, created: true });
        return this.checkChange(id, f, []);
      }
    }
    const at = await this.locate(f);
    if (!at) return this.post({ type: "error", text: "The file changed since this fix was made, so it wasn't applied. Ask CodeFix again." });
    // A change that removes most of an existing file asks first, even in Edit automatically: working code isn't thrown away.
    if (auto) {
      const old = at.doc.getText().slice(at.start, at.end).split("\n"), kept = new Set(f.code.split("\n").map((l) => l.trim()).filter(Boolean));
      const real = old.filter((l) => l.trim());
      const gone = real.filter((l) => !kept.has(l.trim())).length;
      if (real.length >= 30 && gone / real.length > 0.5) {
        for (;;) {
          const pick = await vscode.window.showWarningMessage(`CodeFix's change to ${f.path} removes or rewrites ${gone} of its ${real.length} lines. Apply it?`, { modal: true }, "Apply", "Show changes first", "Skip");
          if (pick === "Show changes first") { await this.diff(id); continue; }
          if (pick !== "Apply") { this.post({ type: "skippedFix", id, path: f.path }); return { ok: true, skipped: true }; }
          break;
        }
      }
    }
    const before = this.errorsIn(at.doc.uri); f.uri ??= at.doc.uri;
    this.remember(at.doc.uri, f.path, at.doc.getText());
    // Undo goes back to the file as it was before CodeFix's first change, even after its own repairs of that change.
    const earlier = [...this.fixes.values()].find((x) => x !== f && x.added?.length && x.prev != null && x.uri?.toString() === at.doc.uri.toString());
    f.prev = earlier ? earlier.prev : at.doc.getText();
    const edit = new vscode.WorkspaceEdit();
    edit.replace(at.doc.uri, new vscode.Range(at.doc.positionAt(at.start), at.doc.positionAt(at.end)), f.code);
    if (!(await vscode.workspace.applyEdit(edit))) return this.post({ type: "error", text: "VS Code didn't accept the change." });
    // Later "Apply"s of the same answer now start from the fixed text.
    Object.assign(f, { start: at.start, end: at.start + f.code.length, original: f.code });
    await vscode.window.showTextDocument(at.doc, { preview: false, viewColumn: vscode.ViewColumn.One });
    this.post({ type: "applied", id, auto });
    return this.checkChange(id, f, before);
  }

  async diff(id) {
    const f = this.fixes.get(id);
    if (!f) return;
    if (!f.canApply || f.isNew) {
      const doc = await vscode.workspace.openTextDocument({ content: f.code });
      return vscode.window.showTextDocument(doc, { preview: true });
    }
    const at = await this.locate(f);
    if (!at) return this.post({ type: "error", text: "The file changed since this fix was made. Ask CodeFix again." });
    const text = at.doc.getText();
    const proposalUri = vscode.Uri.from({ scheme: "codefix", path: `/${path.basename(at.doc.fileName) || "fixed"}`, query: id });
    this.proposals.set(proposalUri.toString(), text.slice(0, at.start) + f.code + text.slice(at.end));
    await vscode.commands.executeCommand("vscode.diff", at.doc.uri, proposalUri, `${path.basename(at.doc.fileName)}: yours ↔ CodeFix`, { viewColumn: vscode.ViewColumn.One });
  }
}

function html(nonce, logo = "", csp = "", voiceSrc = "") {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${csp} data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 0; margin: 0; display: flex; flex-direction: column; height: 100vh; }
  #brand { display: flex; align-items: center; gap: 6px; padding: 8px 12px 0; font-size: 12px; opacity: .9; }
  #brand .grow { flex: 1; }
  #chat { position: relative; }
  #acctMenu { position: absolute; right: 8px; top: 34px; z-index: 20; width: 270px; max-width: calc(100% - 16px); max-height: calc(100% - 50px); overflow-y: auto; background: var(--vscode-editorWidget-background, var(--vscode-dropdown-background)); border: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border, #555)); border-radius: 8px; padding: 4px; box-shadow: 0 4px 14px rgba(0,0,0,.35); font-size: 12.5px; }
  #acctMenu .mi { display: flex; justify-content: space-between; gap: 8px; width: 100%; padding: 6px 10px; border-radius: 6px; background: none; color: var(--vscode-foreground); text-align: left; cursor: pointer; border: 0; font: inherit; }
  #acctMenu .mi:hover, #acctMenu .mi:focus { background: var(--vscode-list-hoverBackground); outline: none; }
  #acctMenu .mi span:last-child { opacity: .65; }
  #acctMenu .mh { padding: 6px 10px; display: flex; flex-direction: column; overflow-wrap: anywhere; }
  #acctMenu .sep { height: 1px; background: var(--vscode-panel-border, #555); margin: 4px 6px; }
  #acctMenu textarea { width: 100%; box-sizing: border-box; min-height: 70px; }
  #log { flex: 1; overflow-y: auto; padding: 10px 12px; }
  .msg { margin: 0 0 12px; line-height: 1.5; }
  .me { background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); border-radius: 8px; padding: 8px 10px; }
  .me .tag { font-size: 11px; opacity: .7; display: block; margin-bottom: 2px; }
  .ai h4 { margin: 10px 0 2px; font-size: 12.5px; font-weight: 600; opacity: .8; }
  .ai p { margin: 0; white-space: pre-wrap; }
  pre { background: var(--vscode-textCodeBlock-background); padding: 8px; border-radius: 6px; overflow-x: auto; font-family: var(--vscode-editor-font-family); font-size: 12px; white-space: pre; margin: 6px 0; }
  code { font-family: var(--vscode-editor-font-family); background: var(--vscode-textCodeBlock-background); padding: 0 3px; border-radius: 3px; }
  .file { border: 1px solid var(--vscode-panel-border, #444); border-radius: 8px; padding: 8px; margin: 8px 0; }
  .file b { display: block; margin-bottom: 6px; }
  button { font: inherit; cursor: pointer; border: none; border-radius: 4px; padding: 5px 10px; background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.ghost { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button:disabled { opacity: .5; cursor: default; }
  .row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .sure { font-size: 12px; opacity: .85; margin-top: 8px; }
  .tasks { border: 1px solid var(--vscode-panel-border, rgba(128,128,128,.35)); border-radius: 8px; padding: 8px 10px; margin: 8px 0; }
  .tasks .grow { flex: 1; }
  .tasks .bar { height: 4px; border-radius: 4px; background: rgba(128,128,128,.25); margin: 6px 0 8px; overflow: hidden; }
  .tasks .bar i { display: block; height: 100%; background: #2e9e5b; }
  .task { display: flex; gap: 8px; padding: 1px 0; }
  .task .ck { width: 14px; flex: none; opacity: .7; }
  .task.done .tx { opacity: .65; text-decoration: line-through; }
  .task.done .ck { color: #2e9e5b; opacity: 1; font-weight: 700; }
  .recommend { border-left: 3px solid #d97757; padding: 2px 0 2px 10px; margin: 10px 0; }
  .rec { display: flex; align-items: flex-start; gap: 8px; margin-top: 6px; }
  .rec span { flex: 1; }
  .ask { margin-top: 8px; padding: 8px; border: 1px solid var(--vscode-focusBorder); border-radius: 6px; }
  .ask button { margin: 2px 4px 2px 0; }
  .err { color: var(--vscode-errorForeground); }
  .warn { border: 1px solid var(--vscode-editorWarning-foreground, #cca700); border-radius: 6px; padding: 8px; font-size: 12.5px; }
  .warn button { margin-right: 6px; }
  .note { border: 1px solid var(--vscode-textLink-foreground, #3794ff); border-radius: 6px; padding: 8px; font-size: 12.5px; }
  .muted { opacity: .7; font-size: 12px; }
  #box { padding: 6px 10px 10px; }
  #composer { border: 1px solid var(--vscode-input-border, var(--vscode-panel-border, #555)); border-radius: 12px; background: var(--vscode-input-background); padding: 6px 8px 4px; }
  #composer:focus-within { border-color: var(--vscode-focusBorder, #3794ff); }
  #bar { display: flex; align-items: center; gap: 2px; margin-top: 2px; flex-wrap: nowrap; min-width: 0; }
  #bar .grow { flex: 1; min-width: 4px; }
  #send { flex: none; }
  .icon { background: transparent; color: var(--vscode-foreground); padding: 3px 7px; border-radius: 6px; opacity: .8; font-size: 14px; line-height: 1; }
  .icon:hover { background: var(--vscode-toolbar-hoverBackground, rgba(128,128,128,.2)); opacity: 1; }
  .pill { background: transparent; border: none; color: var(--vscode-foreground); font-size: 12px; padding: 3px 2px; border-radius: 6px; opacity: .85; max-width: 150px; cursor: pointer; flex: none; }
  .icon { flex: none; }
  #readAloud[aria-pressed="true"] { opacity: 1; background: var(--vscode-button-secondaryBackground, rgba(127,127,127,.25)); }
  .pill:hover { background: var(--vscode-toolbar-hoverBackground, rgba(128,128,128,.2)); opacity: 1; }
  .pill option { background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); }
  #send { width: 28px; height: 28px; border-radius: 50%; padding: 0; font-size: 15px; font-weight: 700; line-height: 28px; text-align: center; margin-left: 4px; }
  #send.stop { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); font-size: 11px; }
  #left { font-size: 11px; opacity: .6; margin-right: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .queued { opacity: .6; border-style: dashed !important; }
  .queued .x { float: right; background: transparent; color: inherit; padding: 0 4px; }
  .next { margin-top: 8px; font-size: 12.5px; }
  .live p { margin: 0 0 4px; white-space: pre-wrap; }
  .live .caret { display: inline-block; width: 7px; height: 14px; background: currentColor; opacity: .6; vertical-align: -2px; margin-left: 1px; animation: blink 1s steps(2) infinite; }
  @keyframes blink { 50% { opacity: 0; } }
  .writing { font-size: 12.5px; opacity: .75; margin: 2px 0; }
  .tok { opacity: .6; }
  .runbar { display: flex; gap: 6px; margin: 2px 0 8px; flex-wrap: wrap; }
  .runbar button { padding: 2px 9px; font-size: 12px; }
  .next button { margin-left: 6px; padding: 3px 10px; }
  #ctx { font-size: 11px; margin-bottom: 4px; min-height: 14px; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
  .chip { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--vscode-panel-border, #555); border-radius: 10px; padding: 1px 4px 1px 8px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .chip.off { opacity: .45; text-decoration: line-through; background: transparent; color: inherit; }
  .chip img { width: 18px; height: 18px; object-fit: cover; border-radius: 3px; }
  #composer.drop { outline: 2px dashed var(--vscode-focusBorder); }
  .chip button { background: transparent; color: inherit; padding: 0 4px; font-size: 12px; }
  #plus { font-size: 16px; line-height: 1; padding: 3px 10px; }
  textarea { width: 100%; box-sizing: border-box; resize: none; min-height: 52px; max-height: 240px; font-family: inherit; font-size: 13.5px; font-weight: 600; line-height: 1.45; color: var(--vscode-input-foreground); background: transparent; border: none; padding: 4px 2px; }
  textarea::placeholder { font-weight: 500; opacity: .6; }
  textarea:focus { outline: none; }
  select { font: inherit; color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, #555); border-radius: 4px; padding: 3px; }
  #signin { padding: 18px 14px; text-align: center; }
  #signin h3 { margin: 6px 0; }
  #signin p { opacity: .85; line-height: 1.5; }
  a { color: var(--vscode-textLink-foreground); cursor: pointer; }
  .working { opacity: .85; font-size: 13px; }
  .working .verb { color: #e8783c; font-weight: 600; }
  .star { display: inline-block; color: #e8783c; animation: spin 2.4s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  /* The timeline, like Claude Code's: a thin line down the left, a dot per step, one compact row each. */
  .msg.run, .msg.step { position: relative; padding-left: 22px; margin: 0 0 10px; }
  .msg.run::after, .msg.step::after { content: ""; position: absolute; left: 4px; top: 16px; bottom: -12px; width: 1px; background: var(--vscode-panel-border, rgba(128,128,128,.35)); }
  .msg.run:last-child::after, .msg.step:last-child::after, .msg.run:has(+ .msg:not(.run, .step, .working))::after, .msg.step:has(+ .msg:not(.run, .step, .working))::after { display: none; }
  .runhead { display: flex; align-items: center; gap: 8px; font-size: 13px; min-width: 0; }
  .runhead .grow { flex: 1; }
  .runhead .where { opacity: .65; flex: none; }
  .runhead b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .run .dot { position: absolute; left: 0; top: 5px; width: 9px; height: 9px; box-sizing: border-box; border-radius: 50%; border: 2px solid #d97757; }
  .stoprun { margin: 0 8px; font-size: 11px; opacity: .8; }
  .ckpt button { margin-left: 6px; padding: 1px 8px; font-size: 12px; }
  .run[data-state="running"] .dot { animation: cfx-pulse 1.2s infinite; }
  .run[data-state="done"] .dot, .run[data-state="ready"] .dot { background: #2e9e5b; border-color: #2e9e5b; }
  .run[data-state="failed"] .dot, .run[data-state="error"] .dot { background: #e5534b; border-color: #e5534b; }
  .run .badge { flex: none; font-size: 12px; opacity: .7; }
  .run[data-state="failed"] .badge, .run[data-state="error"] .badge { color: #f0716a; opacity: 1; }
  .run .showout { flex: none; font-size: 12px; opacity: .7; text-decoration: none; color: inherit; }
  .run .showout:hover { opacity: 1; }
  .runcmd { margin: 3px 0 0; font: 11.5px/1.45 var(--vscode-editor-font-family, monospace); opacity: .65; white-space: pre-wrap; word-break: break-word; }
  .runout { max-height: 220px; overflow: auto; margin: 6px 0 0; font-size: 11.5px; }
  @keyframes cfx-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
  .step { font-size: 13px; opacity: .8; }
  .step::before { content: ""; position: absolute; left: 0; top: 6px; width: 9px; height: 9px; border-radius: 50%; background: #2e9e5b; }
  .step.bad::before { background: #e8783c; }
  #slash { position: relative; }
  #slash .menu { position: absolute; left: 0; right: 0; bottom: 4px; max-height: 260px; overflow-y: auto; background: var(--vscode-editorWidget-background, var(--vscode-dropdown-background)); border: 1px solid var(--vscode-editorWidget-border, var(--vscode-panel-border, #555)); border-radius: 8px; padding: 4px; box-shadow: 0 4px 14px rgba(0,0,0,.35); z-index: 5; }
  #slash .it { display: flex; gap: 10px; padding: 4px 8px; border-radius: 5px; cursor: pointer; font-size: 12.5px; align-items: baseline; }
  #slash .it b { font-weight: 600; min-width: 96px; font-family: var(--vscode-editor-font-family); }
  #slash .it span { opacity: .7; }
  #slash .it.on { background: var(--vscode-list-activeSelectionBackground, #04395e); color: var(--vscode-list-activeSelectionForeground, #fff); }
  #slash .it.on span { opacity: .9; }
  #slash .hint { font-size: 11px; opacity: .55; padding: 3px 8px 1px; }
  .dots::after { content: "…"; animation: d 1.2s steps(4) infinite; }
  @keyframes d { 0% { content: ""; } 25% { content: "."; } 50% { content: ".."; } 75% { content: "..."; } }
</style></head><body>
<div id="signin" hidden>
  <img src="${logo}" alt="Royalman Cloud" width="72" height="72" style="display:block;margin:0 auto 4px">
  <h3>Royalman CodeFix</h3>
  <p>AI that fixes your code. Open a file, say what's wrong, and apply the fix in one click.</p>
  <p><button id="signinBtn">Sign in with Royalman Cloud</button></p>
  <p id="signinNote" class="muted"></p>
  <p class="muted">No account yet? Signing in lets you create one, free. <br><a id="pasteKey">Paste a key instead</a></p>
</div>
<div id="chat" style="display:none;flex-direction:column;height:100%">
  <div id="brand"><img src="${logo}" alt="" width="20" height="20"><b>Royalman CodeFix</b><span class="grow"></span><button id="acct" class="icon" title="Your account" aria-haspopup="menu">👤</button></div>
  <div id="acctMenu" role="menu" hidden></div>
  <div id="log">
    <div class="msg muted" id="hello">Open the file with the problem, then type what's wrong — or just press <b>Send</b> to fix it. Press <b>+</b> to add more files from your project. Select lines first to fix only those. You can also ask about your project, like "what does this app do?".</div>
  </div>
  <div id="box">
    <button id="probs" class="ghost" hidden style="width:100%;margin-bottom:6px;text-align:left"></button>
    <button id="termFail" class="ghost" hidden style="width:100%;margin-bottom:6px;text-align:left"></button>
    <div id="slash"></div>
    <div id="composer">
      <div id="ctx"></div>
      <textarea id="text" rows="2" placeholder="Ask CodeFix to fix, build or explain… (Enter to send, / for commands)"></textarea>
      <div id="bar">
        <button id="plus" class="icon" title="Add files from your project or computer">+</button>
        <button id="term" class="icon" title="Read the terminal: send what it shows (with what you typed) to CodeFix">⌨</button>
        <button id="mic" class="icon" title="Speak instead of typing">🎤</button>
        <button id="readAloud" class="icon" title="Read answers aloud" aria-pressed="false">🔊</button>
        <select id="mode" class="pill" title="Fix · Teach me also explains why · Design builds and restyles pages"><option value="fix">🔧 Fix</option><option value="teach">🎓 Teach me</option><option value="design">🎨 Design</option></select>
        <select id="kind" class="pill" title="What to design (each comes at the right size)" hidden><option value="">Anything</option><option value="website">Website</option><option value="landing">Landing page</option><option value="logo">Logo</option><option value="flyer">Flyer / poster</option><option value="card">Business card</option><option value="social">Social post</option><option value="banner">Banner / ad</option><option value="app">App screens</option><option value="email">Email</option><option value="dashboard">Dashboard</option><option value="invoice">Invoice</option><option value="certificate">Certificate</option><option value="menu">Menu</option></select>
        <select id="apply" class="pill" title="Ask before edits: you press Apply for each change and Continue for each step. Edit automatically: changes go into your files and CodeFix keeps going until the job is done (Ctrl+Z undoes). Plan first: for a big job CodeFix shows its plan (files, steps, commands) and waits for your OK before it builds."><option value="manual">✋ Ask before edits</option><option value="auto">⚡ Edit automatically</option><option value="plan">📋 Plan first</option></select>
        <span class="grow"></span>
        <span id="left"></span>
        <button id="send" title="Send (Enter)">↑</button>
      </div>
    </div>
  </div>
</div>
${voiceSrc ? '<script nonce="' + nonce + '" src="' + voiceSrc + '"></script>' : ""}
<script nonce="${nonce}">
  const vs = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const log = $("log");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // Light formatting: code blocks, \`code\` and **bold**.
  const fmt = (s) => esc(s).replace(/\`\`\`[\\w+-]*\\n?([\\s\\S]*?)\`\`\`/g, (_m, c) => "<pre>" + c + "</pre>").replace(/\`([^\`\\n]+)\`/g, "<code>$1</code>").replace(/\\*\\*([^*\\n]+)\\*\\*/g, "<b>$1</b>");
  const add = (cls, inner) => { const d = document.createElement("div"); d.className = "msg " + cls; d.innerHTML = inner; log.appendChild(d); log.scrollTop = log.scrollHeight; return d; };
  let thinking = null, busy = false, timer = null, startedAt = 0, lastSpent = 0;
  // While CodeFix works: a word that changes every few seconds; each real step (a file read) gets its own line.
  const VERBS = ["Thinking", "Reading", "Hatching", "Stewing", "Ideating", "Pondering", "Untangling", "Tinkering", "Brewing", "Puzzling", "Cooking", "Polishing", "Noodling", "Crafting"];
  let verb = Math.floor(Math.random() * VERBS.length);
  // A command CodeFix ran, as a card: title, the command, a badge (Running, Ready, Done, Failed), the time and its output.
  const runCards = new Map();
  const BADGE = { stopped: "Stopped", sent: "Sent", running: "Running", ready: "Ready", error: "Error", done: "Done", failed: "Failed", ended: "Ended" };
  function runCard(m) {
    // One row on the timeline, like Claude Code's: ● Terminal  Run the tests ……… 12 lines ›  Finished · 3s
    const d = add("run", '<div class="runhead" title="Started ' + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + '"><span class="dot"></span><span class="where">Terminal</span><b>' + esc(m.title || "Run") + '</b><span class="grow"></span>'
      + '<a href="#" class="showout" hidden></a><a href="#" class="stoprun" data-stoprun="' + esc(m.id) + '" title="Stop this command (Ctrl+C)">■ Stop</a><span class="badge">' + (m.tracked ? "Running…" : "Sent") + '</span></div>'
      + '<div class="runcmd">$ ' + esc(m.cmd) + '</div><pre class="runout" hidden></pre>');
    d.dataset.state = m.tracked ? "running" : "sent";
    runCards.set(m.id, { el: d, t0: Date.now() });
    if (thinking) log.appendChild(thinking);
  }
  function runState(id, state, code, ms) {
    const c = runCards.get(id); if (!c || !state) return;
    c.el.dataset.state = state;
    if (/^(?:done|failed|ended|stopped)$/.test(state)) c.el.querySelector(".stoprun")?.remove();
    c.el.querySelector(".badge").textContent = BADGE[state] + (state === "failed" && code != null ? " (exit " + code + ")" : "");
    if (ms != null) c.el.querySelector(".badge").textContent = (state === "done" ? "Finished" : c.el.querySelector(".badge").textContent) + " · " + clock(ms);
  }
  function runOutput(id, out) {
    const c = runCards.get(id); if (!c || out == null) return;
    const pre = c.el.querySelector(".runout"); pre.textContent = out || "(no output)";
    const a = c.el.querySelector(".showout"), n = (out || "(no output)").split("\\n").length;
    a.hidden = false; a.textContent = n + (n === 1 ? " line " : " lines ") + (pre.hidden ? "›" : "⌄");
    if (!pre.hidden) pre.scrollTop = pre.scrollHeight;
  }
  log.addEventListener("click", (e) => {
    const sr = e.target.closest("a.stoprun"); if (sr) { e.preventDefault(); return vs.postMessage({ type: "stopRun", id: sr.dataset.stoprun }); }
    const uj = e.target.closest("button[data-undojob]"); if (uj) return vs.postMessage({ type: "undoJob", job: uj.dataset.undojob });
    const a = e.target.closest("a.showout"); if (!a) return;
    e.preventDefault(); const pre = a.closest(".msg").querySelector(".runout"); pre.hidden = !pre.hidden; a.textContent = a.textContent.slice(0, -1) + (pre.hidden ? "›" : "⌄");
    if (!pre.hidden) pre.scrollTop = pre.scrollHeight;
  });
  const step = (text, bad) => { const d = add("step" + (bad ? " bad" : ""), esc(text)); if (thinking) log.appendChild(thinking); return d; };
  const clock = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return t < 60 ? t + "s" : Math.floor(t / 60) + "m " + String(t % 60).padStart(2, "0") + "s"; };
  // Each menu is as wide as the option chosen, like Claude Code's footer.
  const meas = document.createElement("canvas").getContext("2d");
  const fit = (sel) => { if (sel.hidden) return; meas.font = getComputedStyle(sel).font; sel.style.width = Math.ceil(meas.measureText(sel.selectedOptions[0]?.text || "").width) + 24 + "px"; };
  const fitAll = () => ["mode", "kind", "apply"].forEach((i) => fit($(i)));
  ["mode", "kind", "apply"].forEach((i) => $(i).addEventListener("change", fitAll));
  $("mode").addEventListener("change", () => { $("kind").hidden = $("mode").value !== "design"; fitAll(); });
  // Like Claude Code: type while CodeFix works and your message waits in a queue; big jobs go step by step (NEXT),
  // by themselves with "Edit automatically", or with a Continue button with "Ask before edits". ■ stops.
  const MAX_STEPS = 10;
  let queue = [], pendingNext = "", steps = 0, stopped = false;
  const auto = () => $("apply").value === "auto";
  const FIGMA = "Make this design as an editable SVG file for Figma and Adobe XD (design.svg), the same size, layout, colours and text.";
  const msg = (text) => ({ type: "send", text, mode: $("mode").value, kind: $("mode").value === "design" ? $("kind").value : "" });
  const setBusyUi = () => {
    const working = busy || !!pendingNext && auto() && !stopped;
    const st = busy || runningAll;
    $("send").textContent = st ? "■" : "↑"; $("send").classList.toggle("stop", st); $("send").title = busy ? "Stop" : runningAll ? "Stop the commands" : "Send (Enter)";
    $("text").placeholder = busy ? "CodeFix is working — type your next message and it will wait its turn" : "Ask CodeFix to fix, build or explain… (Enter to send, / for commands)";
  };
  const showQueue = () => {
    document.querySelectorAll(".queued").forEach((d) => d.remove());
    queue.forEach((q, i) => { const d = add("me queued", '<button class="x" data-unqueue="' + i + '" title="Remove">×</button><span class="tag">Queued</span>' + fmt(q.text)); });
  };
  // "/" commands, like Claude Code: type / and a menu shows every command with what it does. Arrow keys or a click
  // picks one, Enter runs it, Esc closes. Commands that need more (like /run) wait for the rest of the line.
  let me = { plan: "", left: null, daily: null, version: "", tokens: null };
  // AI tokens, like Claude Code's usage: the box shows what's left; a note at 80% and when they run out.
  const tkn = (n) => n >= 1e6 ? (+(n / 1e6).toFixed(1)) + "M" : n >= 1000 ? Math.round(n / 1000) + "k" : String(n);
  const resetAt = (iso) => { try { return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); } catch { return "midnight"; } };
  const pctOf = (t) => t && t.daily ? Math.min(100, Math.round(t.used / t.daily * 100)) : 0;
  let warned = 0;
  const showLeft = () => {
    if (me.daily == null) return;
    const t = me.tokens, pct = pctOf(t);
    $("left").textContent = me.left + " left" + (t && t.daily ? " · " + pct + "% tokens" : "");
    $("left").title = me.left + " of " + me.daily + " repairs left today" + (t && t.daily ? "\\nAI tokens: " + tkn(t.used) + " of " + tkn(t.daily) + " used" + (t.bonus ? ", " + tkn(t.bonus) + " gift tokens left" : "") + " · resets " + resetAt(t.resetsAt) : t ? "\\nAI tokens: no limit" : "")
      + (t && t.session && t.session.open ? "\\nSession: " + t.session.used + " of " + t.session.minutes + " minutes used" : "") + (t && t.week ? "\\nThis week: " + tkn(t.week.used) + " of " + tkn(t.week.limit) + " tokens" : "");
  };
  // This session's minutes and this week's tokens (sessions work like Claude Code's: active minutes in a window of hours).
  const limitsText = (t) => {
    if (!t) return "";
    const s = t.session, w = t.week; let h = "";
    if (s) h += "<br>Session: " + (!s.open ? s.minutes + " minutes ready (starts with your next message, back " + s.windowHours + " hours after it starts)"
      : s.left <= 0 ? "<b>all " + s.minutes + " minutes used</b>, back at " + resetAt(s.resetsAt) : s.used + " of " + s.minutes + " minutes used, <b>" + s.left + " left</b> · new session at " + resetAt(s.resetsAt));
    if (w) h += "<br>This week: " + tkn(w.used) + " of " + tkn(w.limit) + " tokens used · resets Monday";
    return h;
  };
  let sessionWarned = "";
  const sessionWarn = () => {
    const s = me.tokens && me.tokens.session; if (!s || !s.open) return;
    const key = s.resetsAt + (s.left <= 5 ? ":low" : "");
    if (s.left <= 5 && s.left > 0 && sessionWarned !== key) { sessionWarned = key; note("⏳ " + s.left + " minute" + (s.left === 1 ? "" : "s") + " left in this CodeFix session. A new session starts at " + resetAt(s.resetsAt) + ". Type <code>/usage</code> to see more."); }
  };
  const tokenWarn = () => {
    sessionWarn();
    const t = me.tokens; if (!t || !t.daily) return;
    const pct = pctOf(t), level = t.left === 0 ? 3 : pct >= 100 ? 2 : pct >= 80 ? 1 : 0;
    if (level <= warned) return; warned = level;
    if (level === 3) note("⛔ You've used today's AI tokens. They come back at " + resetAt(t.resetsAt) + ". <a data-page=\\"/account/codefix\\">Upgrade for more</a>");
    else if (level === 2) note("Today's AI tokens are used up — CodeFix is now using your " + tkn(t.bonus) + " gift tokens. They come back at " + resetAt(t.resetsAt) + ".");
    else note("You've used " + pct + "% of today's AI tokens. They reset at " + resetAt(t.resetsAt) + ". Type <code>/usage</code> to see more.");
  };
  const setSel = (id, v) => { $(id).value = v; $(id).dispatchEvent(new Event("change")); };
  const note = (h) => add("muted", h);
  const SLASH = [
    { c: "fix", d: "Fix mode: find the problem and fix the code", run: () => { setSel("mode", "fix"); note("🔧 Fix mode"); } },
    { c: "teach", d: "Teach me: fix it and explain why, step by step", run: () => { setSel("mode", "teach"); note("🎓 Teach me mode"); } },
    { c: "design", d: "Design: build or restyle pages, logos, flyers and more", run: () => { setSel("mode", "design"); note("🎨 Design mode — pick what to design next to it"); } },
    { c: "auto", d: "Edit automatically: changes go into your files and CodeFix keeps going", run: () => { setSel("apply", "auto"); note("⚡ Edit automatically is on (Ctrl+Z undoes)"); } },
    { c: "ask", d: "Ask before edits: you press Apply for each change", run: () => { setSel("apply", "manual"); note("✋ Ask before edits is on"); } },
    { c: "new", d: "Start a new chat (CodeFix forgets this conversation)", run: () => vs.postMessage({ type: "newChat" }) },
    { c: "clear", d: "Same as /new: clear the chat and start fresh", run: () => vs.postMessage({ type: "newChat" }) },
    { c: "continue", d: "Carry on with the next step of the job", run: () => { const b = log.querySelector("button[data-next]"); if (b) b.click(); else if (!busy) vs.postMessage(msg("continue")); } },
    { c: "stop", d: "Stop what CodeFix is doing now", run: () => { if (busy) $("send").click(); else note("Nothing is running."); } },
    { c: "figma", d: "Make the design as an SVG that Figma and Adobe XD open with every layer editable", run: () => { if (busy) return note("Wait for CodeFix to finish, then try again."); setSel("mode", "design"); vs.postMessage(msg(FIGMA)); } },
    { c: "picture", d: "Add a picture or screenshot for CodeFix to look at (or paste one into the box)", run: () => vs.postMessage({ type: "attach", picture: true }) },
    { c: "files", d: "Add files from your project or computer", run: () => vs.postMessage({ type: "attach" }) },
    { c: "terminal", d: "Read the terminal and explain or fix what it shows", run: () => termAsk(false) },
    { c: "run", d: "Run a command in the terminal, e.g. /run npm run dev", arg: "command", run: (a) => a ? vs.postMessage({ type: "run", cmd: a }) : note("Type the command after /run, e.g. <code>/run npm run dev</code>") },
    { c: "preview", d: "Open your app inside VS Code (default localhost:3000)", arg: "address", run: (a) => vs.postMessage({ type: "preview", url: /^\\d+$/.test(a) ? "http://localhost:" + a : a || "http://localhost:3000" }) },
    { c: "problems", d: "Fix every error VS Code shows in the Problems panel", run: () => { if (!busy) vs.postMessage({ type: "problems", mode: $("mode").value }); } },
    { c: "usage", d: "How much you have used today, this session and this week", run: () => {
      if (me.daily == null) return note("Usage isn't loaded yet — try again in a moment.");
      const t = me.tokens, pct = pctOf(t);
      const bar = t && t.daily ? '<div style="height:6px;border-radius:3px;background:rgba(128,128,128,.25);margin:4px 0;max-width:260px"><div style="height:6px;border-radius:3px;width:' + pct + '%;background:' + (pct >= 100 ? "#e8783c" : pct >= 80 ? "#e8a33c" : "#2e9e5b") + '"></div></div>' : "";
      note("📊 <b>" + esc(me.plan || "Your plan") + "</b><br>Repairs: " + (me.daily - me.left) + " of " + me.daily + " used today, <b>" + me.left + " left</b>"
        + (t ? "<br>AI tokens: " + (t.daily ? tkn(t.used) + " of " + tkn(t.daily) + " used (" + pct + "%)" + bar + (t.bonus ? "Gift tokens left: <b>" + tkn(t.bonus) + "</b><br>" : "") : "no limit (" + tkn(t.used) + " used today)<br>") : "<br>")
        + "Resets at " + (t ? resetAt(t.resetsAt) : "midnight, Lagos time") + "." + limitsText(t) + " <a data-page=\\"/account/codefix\\">See plans</a>");
    } },
    { c: "plan", d: "Your plan, and upgrading to Student or Pro", run: () => vs.postMessage({ type: "page", path: "/account/codefix" }) },
    { c: "memory", d: "What CodeFix remembers about your projects", run: () => vs.postMessage({ type: "page", path: "/account/codefix" }) },
    { c: "update", d: "Check for a new CodeFix version and install it", run: () => vs.postMessage({ type: "update" }) },
    { c: "history", d: "Your recent chats (here, on the website and in Chrome) — open one to carry it on", run: () => vs.postMessage({ type: "history" }) },
    { c: "account", d: "Your account menu: plan, usage, language, feedback, apps, guest passes", run: () => $("acct").click() },
    { c: "feedback", d: "Send feedback to the Royalman team", run: () => { $("acct").click(); acctView = "feedback"; drawAcct(); $("fbText")?.focus(); } },
    { c: "language", d: "Choose the language CodeFix answers in", run: () => { $("acct").click(); acctView = "lang"; drawAcct(); } },
    { c: "signout", d: "Sign out of CodeFix in VS Code", run: () => vs.postMessage({ type: "signOut" }) },
    { c: "help", d: "List every command", run: () => note("<b>Commands</b> (type / to pick one):<br>" + SLASH.map((x) => "<code>/" + x.c + (x.arg ? " &lt;" + x.arg + "&gt;" : "") + "</code> — " + esc(x.d)).join("<br>") + (me.version ? "<br><span class=\\"muted\\">CodeFix " + esc(me.version) + "</span>" : "")) },
  ];
  let slashItems = [], slashOn = 0;
  const closeSlash = () => { slashItems = []; $("slash").innerHTML = ""; };
  const drawSlash = () => {
    if (!slashItems.length) return closeSlash();
    $("slash").innerHTML = '<div class="menu">' + slashItems.map((x, i) => '<div class="it' + (i === slashOn ? " on" : "") + '" data-i="' + i + '"><b>/' + x.c + (x.arg ? " …" : "") + "</b><span>" + esc(x.d) + "</span></div>").join("") + '<div class="hint">↑↓ to choose · Enter to run · Esc to close</div></div>';
    $("slash").querySelector(".it.on")?.scrollIntoView({ block: "nearest" });
  };
  const openSlash = () => {
    const v = $("text").value;
    if (!v.startsWith("/") || v.includes(" ") || v.includes("\\n")) return closeSlash();
    const q = v.slice(1).toLowerCase();
    const was = slashItems[slashOn]?.c;
    slashItems = SLASH.filter((x) => x.c.startsWith(q)).concat(q ? SLASH.filter((x) => !x.c.startsWith(q) && x.c.includes(q)) : []);
    slashOn = Math.max(0, slashItems.findIndex((x) => x.c === was));
    drawSlash();
  };
  const pickSlash = (x) => {
    if (!x) return;
    if (x.arg) { $("text").value = "/" + x.c + " "; closeSlash(); $("text").focus(); return; }
    $("text").value = ""; closeSlash(); x.run("");
  };
  const slashRun = (text) => {
    const m = text.trim().match(/^\\/([a-z]+)(?:\\s+([\\s\\S]*))?$/i); if (!m) return false;
    const x = SLASH.find((y) => y.c === m[1].toLowerCase()); if (!x) return false;
    x.run((m[2] || "").trim()); return true;
  };
  // "let run so i can see it", "run the app", "open localhost", "show me the site": a request to see the app, not a job.
  const wantsApp = (t) => {
    const x = t.trim().toLowerCase();
    if (!x || x.length > 90 || /\\b(?:fix|error|bug|add|change|remove|delete|build|create|make|why|how|what|explain|install|deploy|test)\\b/.test(x)) return false;
    return /\\blocalhost\\b/.test(x) || (/\\b(?:run|start|launch|open|show|see|view|preview|serve)\\b/.test(x) && /\\b(?:it|app|site|website|store|shop|project|preview|server|page|this|result)\\b/.test(x));
  };
  const send = () => {
    const text = $("text").value; if (!text.trim() && busy && !pics.length) return;
    window.CodefixVoice?.stop();
    if (slashRun(text)) { $("text").value = ""; closeSlash(); return; }
    if (!busy && !runningAll && !pics.length && wantsApp(text)) {
      $("text").value = ""; $("hello")?.remove(); add("me", fmt(text)); step("Starting your app and opening the preview…");
      runningAll = true; setBusyUi(); vs.postMessage({ type: "startApp" }); return;
    }
    $("text").value = "";
    const m = { ...msg(text), images: pics.map((p) => ({ name: p.name, type: p.type, data: p.data })) };
    pics = []; chips();
    if (busy) { queue.push(m); showQueue(); return; }
    stopped = false; steps = 0; pendingNext = ""; jobChanged = false;
    vs.postMessage(m);
  };
  const carryOn = (next) => { steps++; pendingNext = ""; step("Step " + (steps + 1) + ": " + next); vs.postMessage({ ...msg("Carry on with the next step: " + next), cont: true }); };
  // Edit automatically runs the answer's commands by itself; the next step waits until they're finished.
  let runningAll = false, waitAfter = false, jobChanged = false;
  const autoRun = (el, a) => {
    const bs = [...el.querySelectorAll("button[data-run]")];
    const cmds = [...new Set(bs.map((b) => b.dataset.run.trim()).filter(Boolean))];
    if (!cmds.length) return;
    // Installing and starting the app change no files, so they run by themselves in Ask before edits too.
    const startOnly = cmds.every((c) => /^(?:cd "[^"]*" && )?(?:(?:npm|pnpm|yarn|bun)(?: run)? (?:install|i|ci|dev|start|serve|preview)|npx (?:vite|next dev|serve)|yarn)(?:\\s|$)/.test(c.trim()));
    // Ask before edits is about files: an answer with no changes waiting for Apply runs its commands by itself too
    // (anything unusual, like git push, still asks first).
    const waiting = !!el.querySelector('button[data-do="apply"]:not([disabled])');
    if ((!auto() && !startOnly && waiting) || a.question || stopped) {
      if (cmds.length > 1) { const bar = Object.assign(document.createElement("div"), { className: "runbar" }); const b = document.createElement("button"); b.dataset.runall = JSON.stringify(cmds); b.textContent = "▶ Run all " + cmds.length + " in order"; b.title = "Runs them one after another; stops if one fails"; bar.appendChild(b); el.appendChild(bar); }
      return;
    }
    bs.forEach((b) => { b.disabled = true; b.textContent = "⚡ Runs by itself"; });
    runningAll = true; setBusyUi(); vs.postMessage({ type: "runAll", cmds });
  };
  const afterTurn = () => {
    if (runningAll) { waitAfter = true; return; }
    // The whole job is done and files changed: CodeFix shows the app (starts it if needed, opens the preview).
    if (!queue.length && !(pendingNext && !stopped && auto()) && auto() && jobChanged && !stopped) { jobChanged = false; runningAll = true; setBusyUi(); vs.postMessage({ type: "showApp" }); return; }
    if (queue.length) { const q = queue.shift(); showQueue(); stopped = false; steps = 0; pendingNext = ""; vs.postMessage(q); return; }
    if (pendingNext && !stopped && auto()) {
      if (steps + 1 >= MAX_STEPS) { add("muted", "That's " + MAX_STEPS + " steps in a row, so CodeFix is pausing here. Say <b>continue</b> to keep going."); pendingNext = ""; return; }
      return carryOn(pendingNext);
    }
  };
  $("send").onclick = () => { if (!busy && runningAll) { stopped = true; pendingNext = ""; return vs.postMessage({ type: "stopRun" }); } if (busy) { stopped = true; pendingNext = ""; queue = []; showQueue(); vs.postMessage({ type: "stop" }); return; } send(); };
  $("text").addEventListener("keydown", (e) => {
    if (slashItems.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); slashOn = (slashOn + (e.key === "ArrowDown" ? 1 : slashItems.length - 1)) % slashItems.length; return drawSlash(); }
      if (e.key === "Escape") { e.preventDefault(); return closeSlash(); }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !/\\s/.test($("text").value.trim()))) { e.preventDefault(); return pickSlash(slashItems[slashOn]); }
    }
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  });
  $("text").addEventListener("input", () => openSlash());
  $("slash").addEventListener("mousedown", (e) => { const it = e.target.closest(".it"); if (!it) return; e.preventDefault(); pickSlash(slashItems[Number(it.dataset.i)]); });
  $("signinBtn").onclick = () => vs.postMessage({ type: "signIn" });
  $("pasteKey").onclick = () => vs.postMessage({ type: "pasteKey" });
  $("plus").onclick = () => vs.postMessage({ type: "attach" });
  $("probs").onclick = () => { if (!busy) vs.postMessage({ type: "problems", mode: $("mode").value }); };
  const termAsk = (failed) => { if (busy) return; vs.postMessage({ type: "terminal", text: $("text").value, mode: $("mode").value, failed }); $("text").value = ""; };
  $("term").onclick = () => termAsk(false);
  $("termFail").onclick = () => termAsk(true);
  $("apply").onchange = () => vs.postMessage({ type: "auto", on: $("apply").value === "auto", plan: $("apply").value === "plan" });
  // 🔊 Read answers aloud (saved) and a Listen button on each answer: the computer's own voice (voice.js), free, nothing sent anywhere.
  const spoken = new Map(); let readAloud = false;
  const sayLang = () => (acctReply && acctReply !== "auto" ? acctReply : "English");
  const showRead = () => $("readAloud").setAttribute("aria-pressed", String(readAloud));
  $("readAloud").onclick = () => {
    if (!window.CodefixVoice?.available()) return add("muted", "🔊 This computer has no voice for reading aloud.");
    readAloud = !readAloud; showRead(); vs.postMessage({ type: "readAloud", on: readAloud });
    if (!readAloud) CodefixVoice.stop(); else CodefixVoice.say("I'll read my answers aloud.", { lang: sayLang() });
  };
  const listenBtn = (said) => { const id = "say-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6); spoken.set(id, said); return '<div class="row"><button class="ghost" data-say="' + id + '">🔊 Listen</button></div>'; };
  $("mic").onclick = () => { window.CodefixVoice?.stop(); $("text").focus(); add("muted", "🎤 To speak: the cursor is in the box — press <b>Windows + H</b> (on a Mac press <b>Fn</b> twice) and talk. Press <b>Send</b> when you're done."); };
  let openLabel = "", openOn = true, extra = [], pics = [];
  // Pictures (screenshots, designs, photos of an error): pasted, dropped or added with +. Made smaller here
  // (longest side 1568 px, JPEG) so they send fast and cost less; at most 3 a message.
  const addPicture = (name, src) => new Promise((done) => {
    if (pics.length >= 3) { add("muted", "Up to 3 pictures a message."); return done(); }
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1568 / Math.max(img.width, img.height)), w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      let url = c.toDataURL("image/jpeg", 0.85);
      if (url.length > 2700000) url = c.toDataURL("image/jpeg", 0.6);
      pics.push({ name: String(name || "picture").slice(0, 100), type: "image/jpeg", data: url.slice(url.indexOf(",") + 1), thumb: url });
      chips(); done();
    };
    img.onerror = () => { add("muted", "That picture couldn't be opened (use PNG, JPG, WebP or GIF)."); done(); };
    img.src = src;
  });
  const readPicture = (file) => new Promise((done) => { const r = new FileReader(); r.onload = () => addPicture(file.name || "screenshot", r.result).then(done); r.onerror = done; r.readAsDataURL(file); });
  const chips = () => {
    let h = openLabel ? '<span class="chip' + (openOn ? "" : " off") + '" title="The open file">📄 ' + esc(openLabel) + '<button data-x="open" title="' + (openOn ? "Leave out the open file" : "Include the open file") + '">' + (openOn ? "×" : "+") + "</button></span>" : "";
    for (const f of extra) h += '<span class="chip">📎 ' + esc(f.name.split("/").pop()) + '<button data-x="' + f.i + '" title="Remove">×</button></span>';
    pics.forEach((p, i) => { h += '<span class="chip" title="This picture goes with your next message"><img src="' + p.thumb + '" alt="">' + esc(p.name) + '<button data-pic="' + i + '" title="Remove">×</button></span>'; });
    $("ctx").innerHTML = h || '<span class="muted">No file open — press + to add files, or type your question</span>';
  };
  $("ctx").addEventListener("click", (e) => { const pb = e.target.closest("button[data-pic]"); if (pb) { pics.splice(Number(pb.dataset.pic), 1); return chips(); } const b = e.target.closest("button[data-x]"); if (!b) return; if (b.dataset.x === "open") vs.postMessage({ type: "toggleOpen" }); else vs.postMessage({ type: "unattach", i: b.dataset.x }); });
  // Paste a screenshot (Windows + Shift + S, then Ctrl+V) or drop a picture on the box.
  $("text").addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.items || [])].filter((x) => x.kind === "file" && String(x.type).startsWith("image/")).map((x) => x.getAsFile()).filter(Boolean);
    if (!files.length) return; e.preventDefault(); files.forEach(readPicture);
  });
  $("composer").addEventListener("dragover", (e) => { if ([...(e.dataTransfer?.items || [])].some((x) => x.kind === "file")) { e.preventDefault(); $("composer").classList.add("drop"); } });
  $("composer").addEventListener("dragleave", () => $("composer").classList.remove("drop"));
  $("composer").addEventListener("drop", (e) => {
    $("composer").classList.remove("drop");
    const files = [...(e.dataTransfer?.files || [])].filter((x) => String(x.type).startsWith("image/")); if (!files.length) return;
    e.preventDefault(); files.forEach(readPicture);
  });
  log.addEventListener("click", (e) => {
    const sp = e.target.closest("button[data-say]");
    if (sp) {
      if (sp.dataset.on) return CodefixVoice.stop();
      for (const b of log.querySelectorAll("button[data-say][data-on]")) { delete b.dataset.on; b.textContent = "🔊 Listen"; }
      sp.dataset.on = "1"; sp.textContent = "■ Stop";
      return CodefixVoice.say(spoken.get(sp.dataset.say) ?? "", { lang: sayLang(), onend: () => { delete sp.dataset.on; sp.textContent = "🔊 Listen"; } });
    }
    const pg = e.target.closest("a[data-page]"); if (pg) { e.preventDefault(); return vs.postMessage({ type: "page", path: pg.dataset.page }); }
    const oc = e.target.closest("button[data-openchat]"); if (oc) { if (busy) return; return vs.postMessage({ type: "openChat", id: oc.dataset.openchat }); }
    const l = e.target.closest("a[data-url]"); if (l) { e.preventDefault(); return vs.postMessage({ type: "openUrl", url: l.dataset.url }); }
    const rn = e.target.closest("button[data-run]"); if (rn) return vs.postMessage({ type: "run", cmd: rn.dataset.run });
    const ra = e.target.closest("button[data-runall]"); if (ra) { ra.disabled = true; ra.textContent = "Running them in order…"; return vs.postMessage({ type: "runAll", cmds: JSON.parse(ra.dataset.runall) }); }
    const dt = e.target.closest("button[data-dothis]"); if (dt) { if (busy) return; dt.disabled = true; $("text").value = "Please do this: " + dt.dataset.dothis; return send(); }
    const an = e.target.closest("button[data-answer]"); if (an) { an.closest(".ask").querySelectorAll("button").forEach((x) => (x.disabled = true)); $("text").value = an.dataset.answer; return send(); }
    const sf = e.target.closest("button[data-selffix]"); if (sf) { if (busy) return; sf.closest(".msg").querySelectorAll("button").forEach((b) => (b.disabled = true)); return vs.postMessage({ type: "selfFix", id: sf.dataset.selffix }); }
    const uf = e.target.closest("button[data-undofix]"); if (uf) { uf.disabled = true; return vs.postMessage({ type: "undoFix", id: uf.dataset.undofix }); }
    const pv = e.target.closest("button[data-preview]"); if (pv) return vs.postMessage({ type: "preview", url: pv.dataset.preview });
    const u = e.target.closest("button[data-unqueue]"); if (u) { queue.splice(Number(u.dataset.unqueue), 1); return showQueue(); }
    const fg = e.target.closest("button[data-figma]"); if (fg) { if (busy) return; fg.closest(".next").remove(); stopped = false; steps = 0; return vs.postMessage(msg(FIGMA)); }
    const c = e.target.closest("button[data-next]"); if (c) { if (busy) return; c.closest(".next").remove(); stopped = false; return carryOn(c.dataset.next); }
    const b = e.target.closest("button[data-do]"); if (b) vs.postMessage({ type: b.dataset.do, id: b.dataset.id });
  });
  const sure = { high: "✓ I'm confident in this fix", medium: "Fairly confident — give it a quick test", low: "Not fully sure — test it carefully" };
  // Live answer: the words appear as CodeFix writes them, a little at a time like typing; a file being written shows as one line.
  let liveRaw = "", liveShown = 0, liveEl = null, liveTimer = null;
  const tokens = (n) => n < 1000 ? n + " tokens" : (n / 1000).toFixed(1) + "k tokens";
  const LABEL = { PROBLEM: "", FIX: "What I changed", STEPS: "Steps", TEST: "How to test it", LESSON: "Lesson", QUESTION: "" };
  const planOf = (body) => body.split("\\n").map((l) => l.replace(/^[\\s*•\\-\\d.)]+/, "").trim()).filter(Boolean);
  const liveHtml = (t) => {
    const parts = t.split(/^===\\s*(.+?)\\s*===\\s*$/m); let h = parts[0].trim() ? "<p>" + fmt(parts[0].trim()) + "</p>" : "";
    let planned = 0, written = 0;
    for (let i = 1; i < parts.length; i += 2) {
      const head = parts[i], body = (parts[i + 1] ?? "").replace(/^\\r?\\n/, "");
      // Like Claude Code: the plan first, then each file as it is written ("2 of 5").
      if (head === "PLAN") { const ls = planOf(body); planned = ls.length; if (ls.length) h += '<div class="writing">📋 Plan: ' + ls.length + " file" + (ls.length > 1 ? "s" : "") + "<br>" + ls.map((l) => "· " + esc(l)).join("<br>") + "</div>"; continue; }
      if (/^FILE:/.test(head)) { written++; h += '<div class="writing">✍ Writing ' + esc(head.slice(5).trim()) + (planned > 1 ? " (" + written + " of " + Math.max(planned, written) + ")" : "") + " · " + body.split("\\n").length + " lines</div>"; continue; }
      if (!(head in LABEL) || !body.trim()) continue;
      h += (LABEL[head] ? "<h4>" + LABEL[head] + "</h4>" : "") + "<p>" + fmt(body.trim()) + "</p>";
    }
    return h;
  };
  const liveTick = () => {
    if (!liveEl) return;
    const gap = liveRaw.length - liveShown;
    if (gap > 0) { liveShown += Math.max(3, Math.ceil(gap / 6)); liveEl.innerHTML = liveHtml(liveRaw.slice(0, liveShown)) + '<span class="caret"></span>'; log.scrollTop = log.scrollHeight; }
    const tk = thinking?.querySelector(".tk"); if (tk) tk.textContent = " · ↓ " + tokens(Math.round(liveRaw.length / 4));
  };
  const liveEnd = () => { clearInterval(liveTimer); liveTimer = null; liveEl?.remove(); liveEl = null; liveRaw = ""; liveShown = 0; };
  // ▶ Run on commands and 🌐 Open preview on local addresses in an answer.
  const CMD = /^(cd|npm|npx|yarn|pnpm|bun|node|python3?|py|pip3?|php|composer|git|flutter|dart|expo|eas|docker|go|cargo|dotnet|mvn|gradle|\\.\\/gradlew|gradlew|deno|rails|bundle|rake|pytest|uvicorn|django-admin|mkdir|vite|next|ng|vercel|firebase|supabase|prisma)\\b/;
  const isCmd = (t) => { const ls = t.split("\\n").map((l) => l.replace(/^\\s*[$>]\\s+/, "").trim()).filter((l) => l && !l.startsWith("#")); return ls.length > 0 && ls.length <= 6 && t.length <= 600 && ls.every((l) => CMD.test(l)); };
  const addRunButtons = (el) => {
    el.querySelectorAll("pre, code").forEach((c) => {
      if (c.closest("pre") && c.tagName === "CODE") return;
      if (c.closest(".file") || !isCmd(c.textContent)) return;
      const b = document.createElement("button"); b.className = "ghost"; b.dataset.run = c.textContent; b.textContent = "▶ Run"; b.title = "Run this in VS Code's terminal";
      b.style.cssText = "padding:1px 8px;font-size:12px;margin:0 4px;vertical-align:1px";
      if (c.tagName === "PRE") { const bar = document.createElement("div"); bar.className = "runbar"; bar.appendChild(b); c.after(bar); }
      else c.after(b);
    });
    // Addresses in the words only (not inside written files), and only real ones: code like /products\${id} is not a page.
    const words = el.cloneNode(true); words.querySelectorAll(".file").forEach((x) => x.remove());
    const said = words.textContent;
    const urls = [...new Set([...said.matchAll(/https?:\\/\\/(?:localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0)(?::\\d{2,5})?(?:\\/[^\\s"'<>()\\[\\]{}\\\`$|]*)?/g)].filter((x) => !/^[$\\{\`]/.test(said.slice(x.index + x[0].length))).map((x) => x[0].replace(/[.,;:]+$/, "")))].slice(0, 3);
    if (urls.length) { const bar = Object.assign(document.createElement("div"), { className: "runbar" }); for (const u of urls) { const b = document.createElement("button"); b.dataset.preview = u; b.textContent = "🌐 Open preview " + u.replace(/^https?:\\/\\//, ""); b.title = "Open it inside VS Code (start the app first)"; bar.appendChild(b); } el.appendChild(bar); }
  };
  // The account menu (👤 at the top), like Claude's: email and plan, usage and when it resets, language, help,
  // feedback, upgrade, apps, guest passes, keys, sign out. Loaded fresh each time it opens.
  let acct = null, acctView = "", acctReply = "auto", acctLangs = [];
  const amenu = $("acctMenu");
  const whenIs = (iso) => { const d = new Date(iso), days = Math.round((d - Date.now()) / 86400000); const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); return days <= 0 ? "today " + t : days === 1 ? "tomorrow " + t : d.toLocaleDateString([], { weekday: "short" }); };
  const mi = (act, label, extra) => '<button class="mi" role="menuitem" data-act="' + act + '"><span>' + esc(label) + "</span><span>" + esc(extra || "") + "</span></button>";
  function drawAcct() {
    if (!acct) { amenu.innerHTML = '<div class="mh muted">Loading…</div>'; return; }
    const a = acct, u = a.usage || {}, pct = u.daily ? Math.min(100, Math.round((u.used / u.daily) * 100)) : null;
    if (acctView === "apps") amenu.innerHTML = mi("back", "‹ Back") + mi("url:" + a.links.apps.chrome, "Chrome extension", "↗") + mi("url:" + a.links.apps.windows, "Windows app", "↗") + mi("url:" + a.links.apps.web, "CodeFix on the website", "↗") + mi("url:" + a.links.apps.vscode, "VS Code (this one)", "↗");
    else if (acctView === "lang") amenu.innerHTML = mi("back", "‹ Back") + acctLangs.map((l) => mi("lang:" + l, l === "auto" ? "Same as I write" : l, acctReply === l ? "✓" : "")).join("");
    else if (acctView === "feedback") amenu.innerHTML = '<div class="mh"><b>Send feedback</b><span class="muted">The Royalman team reads every message. Don\\'t include passwords or keys.</span></div>'
      + '<div style="padding:4px 10px"><select id="fbKind" class="pill"><option value="idea">💡 Idea</option><option value="problem">🐞 Problem</option><option value="praise">🎉 Praise</option></select></div>'
      + '<div style="padding:4px 10px"><textarea id="fbText" maxlength="2000" placeholder="What should we know?"></textarea></div>'
      + '<div style="display:flex;gap:6px;padding:4px 10px 8px;justify-content:flex-end"><button class="ghost" data-act="back">Back</button><button data-act="sendFb">Send</button></div>';
    else amenu.innerHTML = '<div class="mh"><b>' + esc(a.email) + '</b><span class="muted">' + esc(a.plan.name) + (a.plan.paidUntil ? " · until " + new Date(a.plan.paidUntil).toLocaleDateString() : "") + "</span></div><div class=\\"sep\\"></div>"
      + mi("page:/account/codefix?tab=plans", "Usage", pct == null ? "no daily limit" : pct + "% · resets " + whenIs(u.resetsAt))
      + (u.week ? '<div class="mh muted" style="padding-top:0">This week: ' + Math.min(100, Math.round((u.week.used / u.week.limit) * 100)) + "% · resets " + whenIs(u.week.resetsAt) + "</div>" : "")
      + mi("view:lang", "Language", acctReply === "auto" ? "same as you write" : acctReply)
      + mi("page:/account/codefix?tab=memory", "Memory", "↗")
      + mi("url:" + a.links.help, "Get help", "↗")
      + mi("view:feedback", "Send feedback")
      + '<div class="sep"></div>'
      + (a.plan.id === "pro" && !a.plan.guest ? "" : mi("page:/account/codefix?tab=plans", "Upgrade plan", "↗"))
      + mi("view:apps", "Get apps and extensions", "›")
      + (a.guestPasses.canShare ? mi("guest", "Share a guest pass", a.guestPasses.left + " left · copies the link") : mi("page:/account/codefix?tab=guests", "Share guest passes", "↗"))
      + mi("page:/account/codefix?tab=vscode", "Get API keys", "↗")
      + '<div class="sep"></div>' + mi("signOut", "Log out");
    amenu.querySelector(".mi")?.focus();
  }
  const closeAcct = () => { amenu.hidden = true; acctView = ""; };
  $("acct").onclick = (e) => { e.stopPropagation(); if (!amenu.hidden) return closeAcct(); amenu.hidden = false; acctView = ""; drawAcct(); vs.postMessage({ type: "account" }); };
  document.addEventListener("click", (e) => { if (!amenu.hidden && !amenu.contains(e.target) && e.target !== $("acct")) closeAcct(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !amenu.hidden) closeAcct(); });
  amenu.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    e.stopPropagation();
    const act = b.dataset.act;
    if (act === "back") { acctView = ""; return drawAcct(); }
    if (act.startsWith("view:")) { acctView = act.slice(5); drawAcct(); if (acctView === "feedback") $("fbText")?.focus(); return; }
    if (act.startsWith("lang:")) { acctReply = act.slice(5); acctView = ""; drawAcct(); return vs.postMessage({ type: "setReply", lang: acctReply }); }
    if (act.startsWith("url:")) { closeAcct(); return vs.postMessage({ type: "openUrl", url: act.slice(4) }); }
    if (act.startsWith("page:")) { closeAcct(); return vs.postMessage({ type: "page", path: act.slice(5) }); }
    if (act === "guest") { closeAcct(); return vs.postMessage({ type: "guestPass" }); }
    if (act === "signOut") { closeAcct(); return vs.postMessage({ type: "signOut" }); }
    if (act === "sendFb") {
      const t = ($("fbText")?.value || "").trim(); if (t.length < 3) return $("fbText")?.focus();
      b.disabled = true; b.textContent = "Sending…";
      return vs.postMessage({ type: "feedback", kind: $("fbKind").value, message: t });
    }
  });
  window.addEventListener("message", ({ data: m }) => {
    if (m.type === "auth") {
      $("signin").hidden = m.signedIn; $("chat").hidden = !m.signedIn; $("chat").style.display = m.signedIn ? "flex" : "none";
      $("signinNote").textContent = m.waiting ? "Finish in your browser: sign in, press Connect VS Code, then allow it to open VS Code." : (m.note || "");
      if (m.signedIn) { me = { plan: m.plan || me.plan, left: m.left ?? me.left, daily: m.daily ?? me.daily, version: m.version || me.version, tokens: m.tokens ?? me.tokens }; warned = pctOf(me.tokens) >= 80 ? 1 : 0; }
      if (m.signedIn) showLeft();
      if (m.signedIn) fitAll();
      if (m.signedIn) $("text").focus();
    }
    if (m.type === "account") { acct = m.a; acctReply = m.reply || "auto"; acctLangs = m.langs || []; if (!amenu.hidden && !m.quiet) drawAcct(); else if (!amenu.hidden && acctView !== "feedback") drawAcct(); }
    if (m.type === "accountErr") { if (!amenu.hidden && !acct) amenu.innerHTML = '<div class="mh">' + esc(m.error) + "</div>"; else step(m.error, true); const sb = amenu.querySelector('[data-act="sendFb"]'); if (sb) { sb.disabled = false; sb.textContent = "Send"; } }
    if (m.type === "feedbackSent") { closeAcct(); step("Thanks — your feedback was sent to the Royalman team."); }
    if (m.type === "context") { openLabel = m.label; openOn = m.on !== false; chips(); }
    if (m.type === "files") { extra = m.files; chips(); }
    if (m.type === "picture") addPicture(m.name, "data:" + m.mime + ";base64," + m.data);
    if (m.type === "readAloud") { readAloud = !!m.on; showRead(); }
    if (m.type === "auto") { $("apply").value = m.on ? "auto" : m.plan ? "plan" : "manual"; fitAll(); }
    if (m.type === "termFail") { $("termFail").hidden = !m.cmd; $("termFail").textContent = "⚠ Fix it: " + m.cmd + (m.live ? " shows an error in the terminal" : " failed in the terminal"); }
    if (m.type === "termAuto") step("Your app showed an error after " + m.cmd + " — reading the terminal to fix it", true);
    if (m.type === "looked") step(m.what + (m.n != null && !m.miss && /^Searched/.test(m.what) ? " (" + (m.n ? m.n + " line" + (m.n === 1 ? "" : "s") : "nothing found") + ")" : ""), !!m.miss || (/^Searched/.test(m.what) && !m.n));
    if (m.type === "notesSaved") step("📝 Updated " + m.path + " — CodeFix's notes about this project (how to run it, folders, rules, what's done and next)");
    if (m.type === "spent") lastSpent = m.tokens;
    if (m.type === "termRead") add("muted", "⌨ Read " + esc(m.name) + " from the terminal");
    if (m.type === "problems") { $("probs").hidden = !m.n; $("probs").textContent = "⚠ Fix all problems (" + m.n + " error" + (m.n === 1 ? "" : "s") + " in VS Code)"; }
    if (m.type === "reading") { for (const n of m.names) step("Read " + n); for (const n of (m.missing || [])) step("Couldn't find " + n + " in the open folder", true); }
    if (m.type === "reset") { log.innerHTML = ""; add("muted", "New chat. Open the file with the problem and tell CodeFix what's wrong."); }
    if (m.type === "user") { $("hello")?.remove(); add("me", (m.label ? '<span class="tag">' + esc(m.label) + (m.mode === "teach" ? " · teach me" : m.mode === "design" ? " · design" : "") + "</span>" : "") + fmt(m.text)); }
    if (m.type === "thinking") {
      busy = m.on; setBusyUi();
      if (m.keep) return; // CodeFix is asking again with the files it needed: the timer keeps going
      clearInterval(timer);
      if (m.on && thinking) return;
      if (m.on) {
        const t0 = Date.now();
        thinking = add("working", '<span class="star">✻</span> <b class="verb">' + VERBS[verb % VERBS.length] + '…</b> <span class="tok">(<span class="secs">0s</span><span class="tk"></span>)</span>');
        timer = setInterval(() => {
          if (!thinking) return;
          const t = Date.now() - t0;
          thinking.querySelector(".secs").textContent = clock(t);
          if (Math.round(t / 1000) % 3 === 0) thinking.querySelector(".verb").textContent = VERBS[++verb % VERBS.length] + "…";
        }, 1000);
        startedAt = t0;
      } else { thinking?.remove(); thinking = null; afterTurn(); }
    }
    if (m.type === "stream") {
      if (!liveEl) { liveEl = add("ai live", ""); if (thinking) log.appendChild(thinking); liveTimer = setInterval(liveTick, 30); }
      liveRaw += m.text;
    }
    if (m.type === "streamReset") { liveRaw = ""; liveShown = 0; if (liveEl) liveEl.innerHTML = ""; }
    if (m.type === "searching") step("Searched Google: " + m.q + (m.n ? "" : " (nothing found)"), !m.n);
    if (m.type === "ran") runCard(m);
    if (m.type === "runStopped") runState(m.id, "stopped");
    if (m.type === "secretSkipped") step("🔒 " + m.path + " wasn't sent: it can hold passwords or keys, so CodeFix only knows its name.", true);
    if (m.type === "skippedFix") step("Skipped the change to " + m.path + " (you chose Skip) — the file stays as it was.", true);
    if (m.type === "cmdSkipped") step("Didn't run " + m.cmd + " (you chose not to).", true);
    if (m.type === "verifying") step("Checking the job like a developer before saying it's done: " + m.what);
    if (m.type === "verified") step(m.ok ? "✓ The check passed: it builds" : "The check found a problem — reading it to fix it", !m.ok);
    if (m.type === "checkpoint") {
      let el = document.querySelector('.ckpt[data-job="' + m.job + '"]');
      if (!el) { el = add("sure ckpt", ""); el.dataset.job = m.job; }
      el.innerHTML = "💾 Checkpoint: " + m.n + " file" + (m.n === 1 ? "" : "s") + " saved before CodeFix changed " + (m.n === 1 ? "it" : "them") + ' in this job <button class="ghost" data-undojob="' + esc(m.job) + '">↶ Undo this whole job</button>';
      el.title = m.files.join("\\n"); log.appendChild(el); if (thinking) log.appendChild(thinking);
    }
    if (m.type === "jobUndone") { const el = document.querySelector('.ckpt[data-job="' + m.job + '"]'); if (el) el.textContent = "↶ Undone: " + m.n + " of " + m.of + " file" + (m.of === 1 ? "" : "s") + " put back as they were before this job."; }
    if (m.type === "busyWait") step("CodeFix's AI is busy this minute — asking again by itself in " + m.secs + "s (try " + m.n + " of 3). Press ■ to stop.", true);
    if (m.type === "already") step("Your app is already running" + (m.url ? " at " + m.url.replace(/^https?:\\/\\//, "") : "") + ", so I didn't start it again: it reloads by itself when files change" + (m.url ? ". Opening the preview." : "."));
    if (m.type === "ranAll") { runningAll = false; setBusyUi(); if (!m.ok) pendingNext = ""; if (waitAfter) { waitAfter = false; afterTurn(); } }
    if (m.type === "runStart") runState(m.id, "running");
    if (m.type === "runOut") { runOutput(m.id, m.out); runState(m.id, m.state); }
    if (m.type === "runEnd") { runOutput(m.id, m.out); runState(m.id, m.code == null ? "ended" : m.code === 0 ? "done" : "failed", m.code, m.ms); if (m.note) step(m.note + "."); }
    // CodeFix checks its own change, like a developer: VS Code's errors in that file before and after.
    if (m.type === "check") {
      if (m.ok) step("Checked " + m.path + " — no new errors");
      else {
        const d = add("warn", "<b>⚠ My change added " + (m.errors.length + m.more) + " error" + (m.errors.length + m.more === 1 ? "" : "s") + " in " + esc(m.path) + "</b><br>" + m.errors.map(esc).join("<br>") + (m.more ? "<br>…and " + m.more + " more" : "")
          + (m.auto && m.retry ? '<div class="muted" style="margin-top:4px">Fixing them now…</div>' : '<div class="row" style="margin-top:6px">' + (m.retry || !m.auto ? '<button data-selffix="' + m.id + '">Fix them</button>' : "") + '<button class="ghost" data-undofix="' + m.id + '">Undo my change</button></div>'));
        d.dataset.check = m.id;
        const last = [...document.querySelectorAll(".msg.ai")].at(-1);
        if (last) last.querySelectorAll(".sure").forEach((x) => { if (/confident|Fairly|Not fully/.test(x.textContent)) x.textContent = "⚠ Not confirmed yet — VS Code found errors after my change"; });
      }
    }
    if (m.type === "setup") {
      const what = m.pkgs.length ? m.pkgs.map(esc).join(", ") + (m.more ? " and " + m.more + " more" : "") : "";
      add("note", "<b>📦 " + esc(m.path) + (m.pkgs.length ? " needs its packages installed first" : " uses files I haven't written yet") + "</b><br>"
        + (m.pkgs.length ? "VS Code can't find " + what + " because they aren't installed yet, so it marks every line that uses them. That isn't a mistake in the code. " : "")
        + (m.files.length ? "Still to come: " + m.files.map(esc).join(", ") + ". " : "")
        + (m.cmd ? '<div class="row" style="margin-top:6px"><button data-run="' + esc(m.cmd) + '">▶ Run ' + esc(m.cmd.replace(/^cd "[^"]*" && /, "")) + '</button></div>'
          : m.noPkgJson ? "<br>There's no package.json yet: ask me to add one, then install the packages." : ""));
    }
    if (m.type === "selfFixing") step("Fixing the " + m.n + " error" + (m.n === 1 ? "" : "s") + " my change added in " + m.path);
    if (m.type === "undone") { step("Put " + m.path + " back as it was before my change"); document.querySelectorAll('[data-check="' + m.id + '"] button').forEach((b) => (b.disabled = true)); }
    if (m.type === "movedPort") step("Your app is running at " + m.to.replace(/^https?:\\/\\//, "") + " (its terminal says so), not " + m.from.replace(/^https?:\\/\\//, "") + ", which another program is using. Opening " + m.to.replace(/^https?:\\/\\//, "") + ".", true);
    if (m.type === "bothApps") step("Starting the backend and the frontend, each in its own terminal. The preview shows the frontend when both are ready.");
    if (m.type === "busyRunning") step("Commands are still running from before, so I didn't start them again. Wait for them to finish, or press ■ Stop first.", true);
    if (m.type === "gitignore") step(m.made ? "Added a .gitignore so your packages (node_modules), build files and .env stay out of git — git add is much faster and your secrets aren't uploaded." : "Added node_modules to your .gitignore so the packages stay out of git.");
    if (m.type === "gitInit") step("This folder wasn't set up for git yet, so I'm doing that first (git init).");
    if (m.type === "noRemote") step("I didn't push: this project isn't on GitHub yet. Create an empty repository at github.com/new (no README), then paste its address here and I'll connect it and push.", true);
    if (m.type === "starting") step("Nothing was running at " + m.url.replace(/^https?:\\/\\//, "") + ", so I'm starting your app. The preview opens when it's ready.");
    if (m.type === "noApp") step("I couldn't find an app to start here: there's no package.json with a dev or start script. Ask me to set the project up first.", true);
    if (m.type === "notRunning") step("Nothing is running at " + m.url + " yet — start the app first (press ▶ Run on its start command), then open the preview again.", true);
    if (m.type === "stopped") { liveEnd(); }
    if (m.type === "stopped") { add("muted", "Stopped. Tell CodeFix what to do next, or say <b>continue</b>."); pendingNext = ""; }
    if (m.type === "error") { liveEnd(); add("err", esc(m.text)); }
    if (m.type === "limit") { liveEnd(); add("err", "⛔ " + esc(m.text.charAt(0).toUpperCase() + m.text.slice(1)) + "." + (m.upgrade ? ' <br><a data-page="/account/codefix?tab=plans"><b>Upgrade to CodeFix Student or Pro</b></a> to keep going now.' : "")); }
    if (m.type === "applied") { const b = document.querySelector('button[data-do="apply"][data-id="' + m.id + '"]'); if (b) { b.textContent = m.created ? "Created ✓" : (m.auto ? "Applied automatically ✓" : "Applied ✓") + "  (Ctrl+Z undoes it)"; b.disabled = true; } }
    // A conversation from before (after VS Code restarts or CodeFix updates), shown read-only: nothing in it runs again.
    if (m.type === "restore") {
      log.innerHTML = "";
      add("muted", "↻ Carrying on: <b>" + esc(m.title || "your last chat") + "</b> — CodeFix remembers this conversation. Press <b>/new</b> to start fresh.");
      for (const x of (m.messages || []).slice(-30)) {
        if (x.role === "user") { add("me", ((x.files || []).length ? '<span class="tag">' + esc(x.files.slice(0, 4).join(", ")) + (x.files.length > 4 ? " +" + (x.files.length - 4) : "") + "</span>" : "") + fmt(x.question || x.error || "Fix these files")); continue; }
        const a = x.answer || {}; let h = "";
        if (a.problem) h += "<p>" + fmt(a.problem) + "</p>";
        if (a.fix) h += "<h4>What I did</h4><p>" + fmt(a.fix) + "</p>";
        if (a.steps) h += "<h4>Steps</h4><p>" + fmt(a.steps) + "</p>";
        if (a.tasks && a.tasks.length) { const n = a.tasks.filter((t) => t.done).length;
          h += '<div class="tasks"><div class="row"><b>Tasks</b><span class="grow"></span><span class="muted">' + n + " of " + a.tasks.length + ' done</span></div>' + a.tasks.map((t) => '<div class="task' + (t.done ? " done" : "") + '"><span class="ck">' + (t.done ? "✓" : "○") + '</span><span class="tx">' + esc(t.text) + "</span></div>").join("") + "</div>"; }
        if ((a.files || []).length) h += '<p class="muted">📄 ' + a.files.map((f) => esc(f.path)).join(", ") + "</p>";
        if (a.test) h += "<h4>How to test it</h4><p>" + fmt(a.test) + "</p>";
        add("ai", h || '<p class="muted">(answer)</p>');
      }
      const last = (m.messages || []).filter((x) => x.role === "assistant").at(-1)?.answer;
      if (last && last.next) { add("ai", '<div class="next">↻ Next: ' + fmt(last.next) + ' <button data-next="' + esc(last.next) + '">Continue</button></div>'); }
    }
    // Recent chats (/history): open one to carry it on here.
    if (m.type === "history") {
      add("ai", (m.chats || []).length ? "<p><b>Recent chats</b></p>" + m.chats.slice(0, 12).map((c) => '<div class="row" style="gap:6px;margin:2px 0"><button class="ghost" data-openchat="' + esc(c.id) + '">' + esc(c.title) + '</button><span class="muted">' + esc(c.source) + " · " + new Date(c.at).toLocaleDateString() + "</span></div>").join("") : '<p class="muted">No chats yet.</p>');
    }
    if (m.type === "answer") {
      const a = m.answer; let h = ""; const streamed = !!liveEl;
      liveEnd();
      if (!streamed) for (const q of (a.searched || [])) step("Searched Google: " + q.q + (q.n ? "" : " (nothing found)"), !q.n);
      if (startedAt) step("Thought for " + clock(Math.max(1000, Date.now() - startedAt)) + (lastSpent ? " · " + tkn(lastSpent) + " tokens" : "")); lastSpent = 0;
      if (a.problem) h += "<p>" + fmt(a.problem) + "</p>"; // said like a friend would, no heading
      if (a.fix) h += "<h4>" + ((m.fixes || []).length ? "What I changed" : "What I found") + "</h4><p>" + fmt(a.fix) + "</p>";
      if (a.steps) h += "<h4>Steps</h4><p>" + fmt(a.steps) + "</p>";
      // A big job's checklist, like Claude Code's: done (✓) and still to do, with how far it has come.
      if (a.tasks && a.tasks.length) { const n = a.tasks.filter((t) => t.done).length;
        h += '<div class="tasks"><div class="row"><b>Tasks</b><span class="grow"></span><span class="muted">' + n + " of " + a.tasks.length + ' done</span></div><div class="bar"><i style="width:' + Math.round((n / a.tasks.length) * 100) + '%"></i></div>'
          + a.tasks.map((t) => '<div class="task' + (t.done ? " done" : "") + '"><span class="ck">' + (t.done ? "✓" : "○") + '</span><span class="tx">' + esc(t.text) + "</span></div>").join("") + "</div>"; }
      // One short question when the request was unclear: press an answer, or type your own.
      if (a.question) h += '<div class="ask"><p><b>' + fmt(a.question.text) + "</b></p>" + (a.question.options || []).map((o) => '<button class="ghost" data-answer="' + esc(o) + '">' + esc(o) + "</button>").join(" ") + '<div class="muted" style="margin-top:4px">…or type your own answer below.</div></div>';
      for (const f of m.fixes) h += '<div class="file"><b>📄 ' + esc(f.path) + (f.isNew ? ' <span class="muted">(new file)</span>' : "") + "</b><div class=\\"row\\">"
        + (f.canApply && f.isNew ? '<button data-do="apply" data-id="' + f.id + '">Create file</button><button class="ghost" data-do="diff" data-id="' + f.id + '">Open</button>'
          : f.canApply ? '<button data-do="apply" data-id="' + f.id + '">Apply fix</button><button class="ghost" data-do="diff" data-id="' + f.id + '">Show changes</button>'
                      : '<button class="ghost" data-do="diff" data-id="' + f.id + '">Open</button>')
        + '<button class="ghost" data-do="copy" data-id="' + f.id + '">Copy</button></div><details><summary class="muted">See the fixed code</summary><pre>' + esc(f.code) + "</pre></details></div>";
      if (a.recommend && a.recommend.length) h += '<div class="recommend"><b>CodeFix recommends</b>' + a.recommend.map((x) => '<div class="rec"><span>' + esc(x) + '</span><button class="ghost" data-dothis="' + esc(x) + '">Do this</button></div>').join("") + "</div>";
      if (a.test) h += "<h4>How to test it</h4><p>" + fmt(a.test) + "</p>";
      if (a.lesson) h += "<h4>Lesson</h4><p>" + fmt(a.lesson) + "</p>";
      if (a.sources && a.sources.length) h += '<h4>Sources</h4><p class="sources">' + a.sources.map((x) => '<a href="#" data-url="' + esc(x.url) + '">' + esc(x.title) + '</a> <span class="muted">' + esc(x.url.split("/")[2] || "") + "</span>").join("<br>") + "</p>";
      // What was really done this time, from the files themselves (never from the AI's words).
      if (m.fixes && m.fixes.length > 1) { const made = m.fixes.filter((f) => f.isNew).length, changed = m.fixes.length - made; h += '<div class="sure">✅ This step: ' + [made ? made + " new file" + (made > 1 ? "s" : "") : "", changed ? changed + " file" + (changed > 1 ? "s" : "") + " changed" : ""].filter(Boolean).join(", ") + (auto() ? "" : " — press Apply / Create on each") + "</div>"; }
      if (a.missing && a.missing.length) h += '<div class="sure">⏳ Not written yet: ' + a.missing.map(esc).join(", ") + (a.next ? " — I'll do " + (a.missing.length > 1 ? "them" : "it") + " next" : "") + "</div>";
      if (a.remember && a.remember.length) h += '<div class="sure">🧠 Remembered for next time: ' + esc(a.remember.join(" · ")) + "</div>";
      if (a.confidence && m.fixes && m.fixes.length) h += '<div class="sure">' + sure[a.confidence] + (a.why ? " · " + fmt(a.why) : "") + "</div>"; // only about real changes
      pendingNext = a.next && !stopped ? a.next : "";
      if (!pendingNext && $("mode").value === "design" && (m.fixes || []).some((f) => /\.html?$/i.test(f.path)) && !(m.fixes || []).some((f) => /\.svg$/i.test(f.path)))
        h += '<div class="next">🎨 Edit it in Figma or Adobe XD? <button class="ghost" data-figma="1">Make a Figma / XD file</button></div>';
      if ((m.fixes || []).some((f) => /\.svg$/i.test(f.path))) h += '<div class="sure">🎨 The .svg file opens in Figma (drag it in), Adobe XD, Illustrator or Canva with every shape and text editable.</div>';
      if (pendingNext && !auto()) h += '<div class="next">↻ Next: ' + fmt(pendingNext) + ' <button data-next="' + esc(pendingNext) + '">Continue</button></div>';
      if (!h && a.need && a.need.length) h = "<p>I'd like to see <b>" + a.need.map(esc).join(", ") + "</b>. Press + to add " + (a.need.length > 1 ? "them" : "it") + ", then ask again.</p>";
      if ((m.fixes || []).some((f) => f.canApply)) jobChanged = true;
      const words = h && window.CodefixVoice?.available() ? CodefixVoice.speakable({ ...a, files: m.fixes || [] }) : "";
      if (words) h += listenBtn(words);
      const said = add("ai", h || "<p>Sorry, I lost my words on that one. Please ask again, maybe in other words.</p>");
      if (words && readAloud) CodefixVoice.say(words, { lang: sayLang() });
      addRunButtons(said); autoRun(said, a);
      if (m.daily != null) { me.left = m.left; me.daily = m.daily; if (m.tokens) me.tokens = m.tokens; showLeft(); tokenWarn(); }
    }
  });
  vs.postMessage({ type: "ready" });
</script></body></html>`;
}

function activate(ctx) {
  const chat = new Chat(ctx);
  const focusAndSend = async (mode) => {
    await vscode.commands.executeCommand("codefix.chat.focus");
    if (!(await chat.key())) return chat.pushAuth();
    return chat.send("", mode);
  };
  ctx.subscriptions.push(
    vscode.window.registerWebviewViewProvider("codefix.chat", chat, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.workspace.registerTextDocumentContentProvider("codefix", { provideTextDocumentContent: (uri) => chat.proposals.get(uri.toString()) ?? "" }),
    vscode.window.registerUriHandler({ handleUri: (uri) => chat.handleUri(uri) }),
    vscode.window.onDidChangeActiveTextEditor((ed) => { if (ed && ed.document.uri.scheme !== "codefix") { chat.editor = ed; chat.pushContext(); } }),
    vscode.languages.onDidChangeDiagnostics(() => { clearTimeout(chat.diagTimer); chat.diagTimer = setTimeout(() => chat.pushProblems(), 800); }),
    vscode.window.onDidChangeTextEditorSelection((e) => { if (e.textEditor === chat.editor) chat.pushContext(); }),
    vscode.commands.registerCommand("codefix.open", () => vscode.commands.executeCommand("codefix.chat.focus")),
    vscode.commands.registerCommand("codefix.fix", () => focusAndSend("fix")),
    vscode.commands.registerCommand("codefix.teach", () => focusAndSend("teach")),
    vscode.commands.registerCommand("codefix.signIn", () => chat.signIn()),
    vscode.commands.registerCommand("codefix.setKey", () => chat.pasteKey()),
    vscode.commands.registerCommand("codefix.newChat", () => chat.newChat()),
    vscode.commands.registerCommand("codefix.removeKey", async () => { await ctx.secrets.delete(KEY); chat.newChat(); chat.pushAuth(); vscode.window.showInformationMessage("Signed out of CodeFix."); }));
  // First run after installing: show the panel so people find it.
  if (!ctx.globalState.get("codefix.shown")) { ctx.globalState.update("codefix.shown", true); vscode.commands.executeCommand("codefix.chat.focus"); }
  if (vscode.window.onDidStartTerminalShellExecution) {
    ctx.subscriptions.push(
      vscode.window.onDidStartTerminalShellExecution(async (e) => {
        const run = { terminal: e.terminal, term: e.terminal.name, cmd: e.execution.commandLine?.value ?? "", cwd: e.execution.cwd?.fsPath ?? "", out: "", code: null, end: 0, exec: e.execution, start: Date.now() };
        terminalRuns.push(run); if (terminalRuns.length > TERM_KEEP) terminalRuns.shift();
        // The command CodeFix sent to this terminal (▶ Run) gets its card updated as it runs.
        const card = (chat.runCards ?? []).find((x) => !x.run && x.terminal === e.terminal && Date.now() - x.at < 60_000);
        if (card) { card.run = run; run.cardId = card.id; run.card = card; run.check = card.check; chat.post({ type: "runStart", id: card.id }); }
        let lastPush = 0;
        const pushOut = (force) => { if (!run.cardId || (!force && Date.now() - lastPush < 700)) return; lastPush = Date.now(); chat.post({ type: "runOut", id: run.cardId, out: run.out.slice(-4000), state: run.broken ? "error" : run.okAt != null ? "ready" : "running" }); };
        try {
          for await (const d of e.execution.read()) {
            const was = run.out.length; run.out = cleanTerm(run.out + d).slice(-20_000);
            // While it runs: an error line marks it broken (shown at once, read by itself after ▶ Run in Edit automatically);
            // a "ready"/"listening" line after it means it recovered. Text before that point isn't looked at again.
            const from = Math.max(0, Math.min(was, run.out.length) - 200, Math.min(run.okAt ?? 0, run.out.length));
            const fresh = run.out.slice(from);
            if (run.check) { if (WATCHING.test(fresh)) run.card?.resolve?.({ watching: true, run }); }
            else if (!run.broken) {
              if (RUN_ERROR.test(fresh)) { run.broken = Date.now(); run.card?.resolve?.({ broken: true, run }); setTimeout(() => { chat.pushTerminal(); chat.autoTerm(run); }, 1500); }
            } else {
              const i = fresh.search(RUN_OK);
              if (i >= 0 && !RUN_ERROR.test(fresh.slice(i))) { run.broken = 0; run.autoAsked = false; run.okAt = from + i; chat.pushTerminal(); }
            }
            if (run.okAt == null && !run.broken && RUN_OK.test(fresh)) { run.okAt = run.out.length; if (run.card?.start) setTimeout(() => run.card.resolve({ ready: true, run }), 300); }
            pushOut(false);
          }
        } catch { /* the terminal closed */ }
      }),
      vscode.window.onDidEndTerminalShellExecution((e) => {
        const run = terminalRuns.find((r) => r.exec === e.execution); if (!run) return;
        run.code = e.exitCode ?? null; run.end = Date.now();
        // "git commit" with nothing new to save exits with 1, but nothing went wrong: everything is already committed.
        if (run.code === 1 && /(?:^|&&\s*)git\s+commit\b/.test(run.cmd) && /nothing to commit|nothing added to commit|no changes added to commit/i.test(run.out)) { run.code = 0; run.calm = "Nothing new to commit: everything is already saved in git"; }
        chat.pushTerminal();
        run.card?.resolve?.({ code: run.code ?? 0, run });
        if (chat.appTerms?.has(e.terminal)) chat.appTerms.delete(e.terminal);
        if (run.cardId) chat.post({ type: "runEnd", id: run.cardId, code: run.code, ms: run.end - run.start, out: run.out.slice(-4000), note: run.calm });
      }),
    );
  }
  const first = setTimeout(() => checkUpdate(ctx), 20_000), every = setInterval(() => checkUpdate(ctx), 6 * 3600_000);
  ctx.subscriptions.push({ dispose: () => { clearTimeout(first); clearInterval(every); } });
}

// Updates: VS Code's Auto Update downloads a new CodeFix but only starts it after "Restart Extensions", which is easy to
// miss. CodeFix checks the Marketplace itself (at start and every 6 hours) and offers one button that updates and restarts.
const newer = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function latestVersion() {
  const r = await fetch("https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery", { method: "POST", signal: AbortSignal.timeout(15000),
    headers: { "content-type": "application/json", accept: "application/json;api-version=3.0-preview.1" },
    body: JSON.stringify({ filters: [{ criteria: [{ filterType: 7, value: EXT_ID }] }], flags: 1 }) });
  if (!r.ok) return null;
  const v = (await r.json())?.results?.[0]?.extensions?.[0]?.versions?.[0]?.version;
  return typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v) ? v : null;
}
async function checkUpdate(ctx, manual = false) {
  try {
    const mine = String(ctx.extension?.packageJSON?.version ?? vscode.extensions.getExtension(EXT_ID)?.packageJSON?.version ?? "");
    const latest = await latestVersion();
    if (!mine || !latest || !newer(latest, mine)) { if (manual) vscode.window.showInformationMessage(latest ? `You have the newest CodeFix (${mine}).` : "Couldn't reach the Marketplace — try again in a minute."); return; }
    const asked = ctx.globalState.get("codefix.updateAsked") ?? {};
    if (!manual && asked.v === latest && Date.now() - asked.at < 86_400_000) return; // "Later" waits a day
    const pick = await vscode.window.showInformationMessage(`A new CodeFix (${latest}) is ready. You have ${mine}.`, "Update now", "Later");
    if (pick !== "Update now") return ctx.globalState.update("codefix.updateAsked", { v: latest, at: Date.now() });
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Updating CodeFix to ${latest}…` }, async () => {
      try { await vscode.commands.executeCommand("workbench.extensions.installExtension", EXT_ID); } catch { /* already downloaded by Auto Update */ }
    });
    await vscode.commands.executeCommand("workbench.action.restartExtensionHost");
  } catch { /* offline or the Marketplace is busy: try again later */ }
}

function deactivate() {}

module.exports = { activate, deactivate, _html: html, _Chat: Chat };
