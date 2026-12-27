// Royalman CodeFix for VS Code: a chat panel in the side bar. Open a file, type what's wrong (or nothing), and CodeFix
// answers with the problem and the fixed code; "Apply" puts it in the file (Ctrl+Z undoes it). Sign in opens
// royalmancloud.com, which hands a CodeFix key back to VS Code; the key lives in VS Code's secret storage.
const vscode = require("vscode");
const path = require("path");
const https = require("https");
const http = require("http");
const crypto = require("crypto");

const KEY = "codefix.key";
const KEY_RE = /^cfx_[A-Za-z0-9]{40}$/;
const EXT_ID = "royalmancloud.royalman-codefix";
// Design kinds the server knows (each comes at the right size: flyer A5, post 1080×1080, logo SVG…).
const KINDS = ["website", "landing", "logo", "flyer", "card", "social", "banner", "app", "email", "dashboard", "invoice", "certificate", "menu"];
const LANG = { php: "PHP", javascript: "JavaScript", javascriptreact: "JavaScript", typescript: "TypeScript", typescriptreact: "TypeScript", python: "Python", html: "HTML/CSS", css: "HTML/CSS", scss: "HTML/CSS",
  sql: "SQL", java: "Java", csharp: "C#", c: "C/C++", cpp: "C/C++", go: "Go", dart: "Dart/Flutter", kotlin: "Kotlin", swift: "Swift", ruby: "Ruby", shellscript: "Bash" };

// Folders that are never project code (packages, builds, phone app builds) and files that aren't text.
const SKIP = "{**/node_modules/**,**/.git/**,**/dist/**,**/build/**,**/.next/**,**/out/**,**/vendor/**,**/.expo/**,**/android/**,**/ios/**,**/coverage/**,**/.venv/**,**/venv/**,**/__pycache__/**,**/*.lock,**/package-lock.json,**/*.min.js,**/*.map}";
const TEXT = /\.(php|js|jsx|mjs|cjs|ts|tsx|vue|svelte|py|html?|css|scss|sass|less|json|ya?ml|toml|xml|sql|java|kt|kts|swift|dart|go|rs|rb|cs|c|h|cpp|hpp|sh|bash|ps1|md|txt|env\.example|ini|conf|gradle|properties|twig|blade\.php|ejs|hbs|graphql|prisma)$/i;
const MAX_FILE = 200_000;

const server = () => vscode.workspace.getConfiguration("codefix").get("server") || "https://royalmancloud.com";

function call(method, route, key, body) {
  const url = new URL(route, server());
  const lib = url.protocol === "http:" ? http : https;
  const data = body ? Buffer.from(JSON.stringify(body)) : null;
  return new Promise((resolve, reject) => {
    const req = lib.request(url, { method, timeout: 200_000, headers: { ...(data ? { "content-type": "application/json", "content-length": data.length } : {}), authorization: `Bearer ${key}`, "user-agent": "royalman-codefix-vscode/0.2" } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        let json = {};
        try { json = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { /* not JSON */ }
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(json);
        else reject(Object.assign(new Error(json.error || `CodeFix answered ${res.statusCode}`), { status: res.statusCode }));
      });
    });
    req.on("timeout", () => req.destroy(new Error("CodeFix took too long — try again with less code")));
    req.on("error", (e) => reject(e.status ? e : new Error(/ENOTFOUND|ECONNREFUSED|EAI_AGAIN|ETIMEDOUT/.test(e.message) ? "can't reach CodeFix — check your internet" : e.message)));
    req.end(data ?? undefined);
  });
}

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
    const names = uris.map((u) => vscode.workspace.asRelativePath(u, true)).filter((n) => TEXT.test(n)).sort();
    let out = "";
    for (const n of names) { if (out.length + n.length + 1 > 7500) { out += "…and more"; break; } out += n + "\n"; }
    return (this.projectList = out.trim());
  }

  pushFiles() {
    this.post({ type: "files", files: this.attached.map((a, i) => ({ i, name: a.path })) });
  }

  // + button: pick files from this project (searchable, tick several) or browse the computer.
  async attach() {
    const how = await vscode.window.showQuickPick([
      { label: "$(files) Pick files from this project", id: "project", description: "search and tick several" },
      { label: "$(folder-opened) Browse my computer…", id: "browse" },
    ], { placeHolder: "Add files for CodeFix to read" });
    if (!how) return;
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
    view.webview.html = html(crypto.randomBytes(16).toString("hex"), String(logo), view.webview.cspSource);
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
      this.post({ type: "auth", signedIn: true, name: me.name, left: Math.max(0, me.daily - me.used), daily: me.daily });
      this.pushProblems();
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
    if (m.type === "ready") { this.post({ type: "auto", on: !!this.ctx.globalState.get("codefix.auto") }); this.pushContext(); return this.pushAuth(); }
    if (m.type === "signIn") return this.signIn();
    // A source CodeFix cited: opened in the browser (web pages only).
    if (m.type === "openUrl") { if (/^https?:\/\//i.test(String(m.url ?? ""))) await vscode.env.openExternal(vscode.Uri.parse(String(m.url))); return; }
    if (m.type === "pasteKey") return this.pasteKey();
    if (m.type === "newChat") return this.newChat();
    if (m.type === "attach") return this.attach();
    if (m.type === "problems") return this.fixProblems(m.mode === "teach" ? "teach" : "fix");
    if (m.type === "auto") { await this.ctx.globalState.update("codefix.auto", !!m.on); return; }
    if (m.type === "unattach") { this.attached.splice(Number(m.i), 1); return this.pushFiles(); }
    if (m.type === "toggleOpen") { this.useOpenFile = !this.useOpenFile; return this.pushContext(); }
    if (m.type === "send") this.kind = KINDS.includes(m.kind) ? m.kind : "";
    if (m.type === "send") return this.send(String(m.text ?? ""), ["teach", "design"].includes(m.mode) ? m.mode : "fix");
    if (m.type === "apply") return this.apply(m.id);
    if (m.type === "diff") return this.diff(m.id);
    if (m.type === "copy") { const f = this.fixes.get(m.id); if (f) { await vscode.env.clipboard.writeText(f.code); vscode.window.showInformationMessage("Fixed code copied."); } }
  }

  newChat() { this.chatId = null; this.fixes.clear(); this.attached = []; this.projectList = null; this.useOpenFile = true; this.post({ type: "reset" }); this.pushFiles(); this.pushContext(); }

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
    const key = await this.key();
    if (!key) return this.post({ type: "auth", signedIn: false });
    const ed = !opts.noOpen && this.useOpenFile && this.editor && !this.editor.document.isClosed ? this.editor : null;
    if (!ed && !this.attached.length && !text.trim()) return this.post({ type: "error", text: "Open the file with the problem, add files with +, or type your question." });
    let files = [], error = opts.error ?? "", where = "", target = null;
    const targets = new Map();
    if (ed) {
      const doc = ed.document;
      const whole = ed.selection.isEmpty;
      const range = whole ? new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)) : new vscode.Range(ed.selection.start, ed.selection.end);
      const code = doc.getText(range);
      const name = vscode.workspace.asRelativePath(doc.uri, false) || path.basename(doc.fileName) || "snippet";
      if (code.trim()) {
        files = [{ path: name, code }];
        target = { uri: doc.uri, start: doc.offsetAt(range.start), end: doc.offsetAt(range.end), original: code, path: name };
        if (!whole) where = `This is lines ${range.start.line + 1}–${range.end.line + 1} of ${name}; return only these lines, corrected. `;
        // The editor's own errors for this code come along, so "fix it" is enough.
        error = [error, vscode.languages.getDiagnostics(doc.uri).filter((d) => d.severity === vscode.DiagnosticSeverity.Error && range.intersection(d.range))
          .map((d) => `line ${d.range.start.line + 1}: ${d.message}`).slice(0, 8).join("\n")].filter(Boolean).join("\n");
      }
    }
    if (target) targets.set(target.path, target);
    // Files added with +: read in full (an open, unsaved file is read as it is on screen).
    for (const a of this.attached) {
      if (targets.has(a.path)) continue;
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
    if (!opts.silent) this.post({ type: "user", text: text.trim() || (names.length ? (names.length > 1 ? "Fix these files" : "Fix this file") : ""), label, mode });
    const sentAttached = this.attached;
    this.attached = []; this.pushFiles();
    let again = null;
    this.busy = true;
    this.post({ type: "thinking", on: true });
    try {
      const r = await call("POST", "/api/codefix/v1/fix", key, { mode, ...(mode === "design" && this.kind ? { kind: this.kind } : {}), chatId: this.chatId ?? undefined, language: LANG[ed?.document.languageId] ?? "auto", error, question: ((where + text).trim() + ((opts.round ?? 0) > 0 ? "\n(These are the files you asked for. Answer now with what you have; don't ask for the same files again.)" : "")).trim(), files, project });
      this.chatId = r.chatId;
      // CodeFix asked to see more files: read them from the project and ask again by itself (twice at most).
      if (r.answer.need?.length && !r.answer.files?.length && (opts.round ?? 0) < 2) {
        const found = await this.findProjectFiles(r.answer.need);
        if (found.length) {
          const missing = r.answer.need.filter((p) => !found.some((f) => f.path === p || f.path.endsWith("/" + p.replace(/^\.?\//, "")) || p.endsWith("/" + f.path)));
          this.post({ type: "reading", names: found.map((f) => f.path), missing });
          const keep = sentAttached.filter((a) => !found.some((f) => f.path === a.path));
          again = { attached: [...keep, ...found], opts: { ...opts, round: (opts.round ?? 0) + 1, silent: true } };
        } else r.answer.problem = `CodeFix needs to see: ${r.answer.need.join(", ")}. Those files weren't found in the open folder — press + to add them.`;
      }
      if (!again) {
      const fixes = (r.answer.files ?? []).map((f, i) => {
        const id = `${r.chatId}-${Date.now()}-${i}`;
        // Matched to the file it fixes; a lone answer for a lone file is that file.
        const t = targets.get(f.path) ?? (targets.size === 1 && r.answer.files.length === 1 ? [...targets.values()][0] : null);
        this.fixes.set(id, { ...(t ?? {}), code: f.code, path: f.path, canApply: !!t });
        return { id, path: t ? t.path : f.path, code: f.code, canApply: !!t };
      });
      this.post({ type: "answer", answer: { ...r.answer, files: undefined }, fixes, left: r.daily != null ? Math.max(0, r.daily - r.used) : null, daily: r.daily });
      // Auto: the fixes go straight into the files (Ctrl+Z undoes each one).
      if (this.ctx.globalState.get("codefix.auto")) for (const f of fixes) if (f.canApply) await this.apply(f.id, true);
      }
    } catch (e) {
      if (e.status === 401) { await this.ctx.secrets.delete(KEY); this.post({ type: "auth", signedIn: false, note: "Please sign in again." }); }
      else this.post({ type: "error", text: e.message });
    } finally {
      this.busy = false;
      if (!again) this.post({ type: "thinking", on: false });
    }
    if (again) { this.attached = again.attached; this.post({ type: "thinking", on: false, keep: true }); return this.send(text, mode, again.opts); }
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

  // ⚠ Fix problems: every file with errors in VS Code's Problems list, with the errors, in one go.
  problemFiles() {
    return vscode.languages.getDiagnostics()
      .filter(([u, d]) => u.scheme === "file" && !/[\\/](node_modules|dist|build|\.next|vendor)[\\/]/.test(u.fsPath) && d.some((x) => x.severity === vscode.DiagnosticSeverity.Error))
      .map(([u, d]) => ({ uri: u, path: vscode.workspace.asRelativePath(u, false), errors: d.filter((x) => x.severity === vscode.DiagnosticSeverity.Error) }));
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

  async apply(id, auto = false) {
    const f = this.fixes.get(id);
    if (!f?.canApply) return;
    const at = await this.locate(f);
    if (!at) return this.post({ type: "error", text: "The file changed since this fix was made, so it wasn't applied. Ask CodeFix again." });
    const edit = new vscode.WorkspaceEdit();
    edit.replace(at.doc.uri, new vscode.Range(at.doc.positionAt(at.start), at.doc.positionAt(at.end)), f.code);
    if (!(await vscode.workspace.applyEdit(edit))) return this.post({ type: "error", text: "VS Code didn't accept the change." });
    // Later "Apply"s of the same answer now start from the fixed text.
    Object.assign(f, { start: at.start, end: at.start + f.code.length, original: f.code });
    await vscode.window.showTextDocument(at.doc, { preview: false, viewColumn: vscode.ViewColumn.One });
    this.post({ type: "applied", id, auto });
  }

  async diff(id) {
    const f = this.fixes.get(id);
    if (!f) return;
    if (!f.canApply) {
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

function html(nonce, logo = "", csp = "") {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${csp}; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 0; margin: 0; display: flex; flex-direction: column; height: 100vh; }
  #brand { display: flex; align-items: center; gap: 6px; padding: 8px 12px 0; font-size: 12px; opacity: .9; }
  #log { flex: 1; overflow-y: auto; padding: 10px 12px; }
  .msg { margin: 0 0 12px; line-height: 1.5; }
  .me { background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); border-radius: 8px; padding: 8px 10px; }
  .me .tag { font-size: 11px; opacity: .7; display: block; margin-bottom: 2px; }
  .ai h4 { margin: 10px 0 2px; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; opacity: .75; }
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
  .err { color: var(--vscode-errorForeground); }
  .muted { opacity: .7; font-size: 12px; }
  #box { border-top: 1px solid var(--vscode-panel-border, #444); padding: 8px 10px 10px; }
  #ctx { font-size: 11px; margin-bottom: 4px; min-height: 14px; display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
  .chip { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--vscode-panel-border, #555); border-radius: 10px; padding: 1px 4px 1px 8px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .chip.off { opacity: .45; text-decoration: line-through; background: transparent; color: inherit; }
  .chip button { background: transparent; color: inherit; padding: 0 4px; font-size: 12px; }
  #plus { font-size: 16px; line-height: 1; padding: 3px 10px; }
  textarea { width: 100%; box-sizing: border-box; resize: vertical; min-height: 72px; max-height: 260px; font-family: inherit; font-size: 14px; font-weight: 600; line-height: 1.45; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 2px solid var(--vscode-focusBorder, #3794ff); border-radius: 8px; padding: 8px 10px; }
  textarea::placeholder { font-weight: 500; opacity: .75; }
  textarea:focus { outline: none; box-shadow: 0 0 0 2px var(--vscode-focusBorder, #3794ff); }
  select { font: inherit; color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, #555); border-radius: 4px; padding: 3px; }
  #signin { padding: 18px 14px; text-align: center; }
  #signin h3 { margin: 6px 0; }
  #signin p { opacity: .85; line-height: 1.5; }
  a { color: var(--vscode-textLink-foreground); cursor: pointer; }
  .working { opacity: .85; font-size: 13px; }
  .working .verb { color: #e8783c; font-weight: 600; }
  .star { display: inline-block; color: #e8783c; animation: spin 2.4s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .step { position: relative; margin: 0 0 6px; padding-left: 16px; font-size: 12.5px; opacity: .75; }
  .step::before { content: ""; position: absolute; left: 2px; top: 7px; width: 7px; height: 7px; border-radius: 50%; background: #2e9e5b; }
  .step.bad::before { background: #e8783c; }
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
  <div id="brand"><img src="${logo}" alt="" width="20" height="20"><b>Royalman CodeFix</b></div>
  <div id="log">
    <div class="msg muted" id="hello">Open the file with the problem, then type what's wrong — or just press <b>Send</b> to fix it. Press <b>+</b> to add more files from your project. Select lines first to fix only those. You can also ask about your project, like "what does this app do?".</div>
  </div>
  <div id="box">
    <button id="probs" class="ghost" hidden style="width:100%;margin-bottom:6px;text-align:left"></button>
    <div id="ctx"></div>
    <textarea id="text" placeholder="What's wrong? e.g. the form sends nothing (Enter to send)"></textarea>
    <div class="row" style="justify-content:space-between;margin-top:6px">
      <button id="plus" class="ghost" title="Add files from your project or computer">+</button>
      <select id="apply" title="Manual: you press Apply fix. Auto: fixes go into your files straight away (Ctrl+Z undoes)."><option value="manual">Manual</option><option value="auto">Auto</option></select>
      <button id="mic" class="ghost" title="Speak instead of typing">🎤</button>
      <select id="mode" title="Teach me also explains why"><option value="fix">Fix</option><option value="teach">Fix and teach me</option><option value="design">Design / improve the look</option></select>
      <select id="kind" title="What to design (each comes at the right size)" hidden><option value="">Anything</option><option value="website">Website</option><option value="landing">Landing page</option><option value="logo">Logo</option><option value="flyer">Flyer / poster</option><option value="card">Business card</option><option value="social">Social post</option><option value="banner">Banner / ad</option><option value="app">App screens</option><option value="email">Email</option><option value="dashboard">Dashboard</option><option value="invoice">Invoice</option><option value="certificate">Certificate</option><option value="menu">Menu</option></select>
      <span class="muted" id="left"></span>
      <button id="send">Send</button>
    </div>
  </div>
</div>
<script nonce="${nonce}">
  const vs = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const log = $("log");
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // Light formatting: code blocks, \`code\` and **bold**.
  const fmt = (s) => esc(s).replace(/\`\`\`[\\w+-]*\\n?([\\s\\S]*?)\`\`\`/g, (_m, c) => "<pre>" + c + "</pre>").replace(/\`([^\`\\n]+)\`/g, "<code>$1</code>").replace(/\\*\\*([^*\\n]+)\\*\\*/g, "<b>$1</b>");
  const add = (cls, inner) => { const d = document.createElement("div"); d.className = "msg " + cls; d.innerHTML = inner; log.appendChild(d); log.scrollTop = log.scrollHeight; return d; };
  let thinking = null, busy = false, timer = null, startedAt = 0;
  // While CodeFix works: a word that changes every few seconds; each real step (a file read) gets its own line.
  const VERBS = ["Thinking", "Reading", "Hatching", "Stewing", "Ideating", "Pondering", "Untangling", "Tinkering", "Brewing", "Puzzling", "Cooking", "Polishing", "Noodling", "Crafting"];
  let verb = Math.floor(Math.random() * VERBS.length);
  const step = (text, bad) => { const d = add("step" + (bad ? " bad" : ""), esc(text)); if (thinking) log.appendChild(thinking); return d; };
  const clock = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return t < 60 ? t + "s" : Math.floor(t / 60) + "m " + String(t % 60).padStart(2, "0") + "s"; };
  $("mode").addEventListener("change", () => { $("kind").hidden = $("mode").value !== "design"; });
  const send = () => { if (busy) return; vs.postMessage({ type: "send", text: $("text").value, mode: $("mode").value, kind: $("mode").value === "design" ? $("kind").value : "" }); $("text").value = ""; };
  $("send").onclick = send;
  $("text").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
  $("signinBtn").onclick = () => vs.postMessage({ type: "signIn" });
  $("pasteKey").onclick = () => vs.postMessage({ type: "pasteKey" });
  $("plus").onclick = () => vs.postMessage({ type: "attach" });
  $("probs").onclick = () => { if (!busy) vs.postMessage({ type: "problems", mode: $("mode").value }); };
  $("apply").onchange = () => vs.postMessage({ type: "auto", on: $("apply").value === "auto" });
  $("mic").onclick = () => { $("text").focus(); add("muted", "🎤 To speak: the cursor is in the box — press <b>Windows + H</b> (on a Mac press <b>Fn</b> twice) and talk. Press <b>Send</b> when you're done."); };
  let openLabel = "", openOn = true, extra = [];
  const chips = () => {
    let h = openLabel ? '<span class="chip' + (openOn ? "" : " off") + '" title="The open file">📄 ' + esc(openLabel) + '<button data-x="open" title="' + (openOn ? "Leave out the open file" : "Include the open file") + '">' + (openOn ? "×" : "+") + "</button></span>" : "";
    for (const f of extra) h += '<span class="chip">📎 ' + esc(f.name.split("/").pop()) + '<button data-x="' + f.i + '" title="Remove">×</button></span>';
    $("ctx").innerHTML = h || '<span class="muted">No file open — press + to add files, or type your question</span>';
  };
  $("ctx").addEventListener("click", (e) => { const b = e.target.closest("button[data-x]"); if (!b) return; if (b.dataset.x === "open") vs.postMessage({ type: "toggleOpen" }); else vs.postMessage({ type: "unattach", i: b.dataset.x }); });
  log.addEventListener("click", (e) => {
    const l = e.target.closest("a[data-url]"); if (l) { e.preventDefault(); return vs.postMessage({ type: "openUrl", url: l.dataset.url }); }
    const b = e.target.closest("button[data-do]"); if (b) vs.postMessage({ type: b.dataset.do, id: b.dataset.id });
  });
  const sure = { high: "Sure of this fix", medium: "Fairly sure — test it", low: "Not sure — test carefully" };
  window.addEventListener("message", ({ data: m }) => {
    if (m.type === "auth") {
      $("signin").hidden = m.signedIn; $("chat").hidden = !m.signedIn; $("chat").style.display = m.signedIn ? "flex" : "none";
      $("signinNote").textContent = m.waiting ? "Finish in your browser: sign in, press Connect VS Code, then allow it to open VS Code." : (m.note || "");
      if (m.signedIn && m.daily != null) $("left").textContent = m.left + " of " + m.daily + " left today";
      if (m.signedIn) $("text").focus();
    }
    if (m.type === "context") { openLabel = m.label; openOn = m.on !== false; chips(); }
    if (m.type === "files") { extra = m.files; chips(); }
    if (m.type === "auto") $("apply").value = m.on ? "auto" : "manual";
    if (m.type === "problems") { $("probs").hidden = !m.n; $("probs").textContent = "⚠ Fix all problems (" + m.n + " error" + (m.n === 1 ? "" : "s") + " in VS Code)"; }
    if (m.type === "reading") { for (const n of m.names) step("Read " + n); for (const n of (m.missing || [])) step("Couldn't find " + n + " in the open folder", true); }
    if (m.type === "reset") { log.innerHTML = ""; add("muted", "New chat. Open the file with the problem and tell CodeFix what's wrong."); }
    if (m.type === "user") { $("hello")?.remove(); add("me", (m.label ? '<span class="tag">' + esc(m.label) + (m.mode === "teach" ? " · teach me" : m.mode === "design" ? " · design" : "") + "</span>" : "") + fmt(m.text)); }
    if (m.type === "thinking") {
      busy = m.on; $("send").disabled = m.on;
      if (m.keep) return; // CodeFix is asking again with the files it needed: the timer keeps going
      clearInterval(timer);
      if (m.on && thinking) return;
      if (m.on) {
        const t0 = Date.now();
        thinking = add("working", '<span class="star">✻</span> <b class="verb">' + VERBS[verb % VERBS.length] + '…</b> <span class="secs">0s</span>');
        timer = setInterval(() => {
          if (!thinking) return;
          const t = Date.now() - t0;
          thinking.querySelector(".secs").textContent = clock(t);
          if (Math.round(t / 1000) % 3 === 0) thinking.querySelector(".verb").textContent = VERBS[++verb % VERBS.length] + "…";
        }, 1000);
        startedAt = t0;
      } else { thinking?.remove(); thinking = null; }
    }
    if (m.type === "error") add("err", esc(m.text));
    if (m.type === "applied") { const b = document.querySelector('button[data-do="apply"][data-id="' + m.id + '"]'); if (b) { b.textContent = (m.auto ? "Applied automatically ✓" : "Applied ✓") + "  (Ctrl+Z undoes it)"; b.disabled = true; } }
    if (m.type === "answer") {
      const a = m.answer; let h = "";
      for (const q of (a.searched || [])) step("Searched Google: " + q.q + (q.n ? "" : " (nothing found)"), !q.n);
      if (startedAt) step("Thought for " + clock(Math.max(1000, Date.now() - startedAt)));
      const talk = !a.fix && !(m.fixes && m.fixes.length) && !a.steps && !a.test; // conversation: just the words, like a friend would say them
      if (a.problem) h += (talk ? "" : "<h4>The problem</h4>") + "<p>" + fmt(a.problem) + "</p>";
      if (a.fix) h += "<h4>The fix</h4><p>" + fmt(a.fix) + "</p>";
      if (a.steps) h += "<h4>Steps</h4><p>" + fmt(a.steps) + "</p>";
      for (const f of m.fixes) h += '<div class="file"><b>📄 ' + esc(f.path) + "</b><div class=\\"row\\">"
        + (f.canApply ? '<button data-do="apply" data-id="' + f.id + '">Apply fix</button><button class="ghost" data-do="diff" data-id="' + f.id + '">Show changes</button>'
                      : '<button class="ghost" data-do="diff" data-id="' + f.id + '">Open</button>')
        + '<button class="ghost" data-do="copy" data-id="' + f.id + '">Copy</button></div><details><summary class="muted">See the fixed code</summary><pre>' + esc(f.code) + "</pre></details></div>";
      if (a.test) h += "<h4>How to test it</h4><p>" + fmt(a.test) + "</p>";
      if (a.lesson) h += "<h4>Lesson</h4><p>" + fmt(a.lesson) + "</p>";
      if (a.sources && a.sources.length) h += '<h4>Sources</h4><p class="sources">' + a.sources.map((x) => '<a href="#" data-url="' + esc(x.url) + '">' + esc(x.title) + '</a> <span class="muted">' + esc(x.url.split("/")[2] || "") + "</span>").join("<br>") + "</p>";
      if (a.remember && a.remember.length) h += '<div class="sure">🧠 Remembered for next time: ' + esc(a.remember.join(" · ")) + "</div>";
      if (a.confidence) h += '<div class="sure">' + sure[a.confidence] + (a.why ? " · " + fmt(a.why) : "") + "</div>";
      if (!h && a.need && a.need.length) h = "<p>I'd like to see <b>" + a.need.map(esc).join(", ") + "</b>. Press + to add " + (a.need.length > 1 ? "them" : "it") + ", then ask again.</p>";
      add("ai", h || "<p>Sorry, I lost my words on that one. Please ask again, maybe in other words.</p>");
      if (m.daily != null) $("left").textContent = m.left + " of " + m.daily + " left today";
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
}

function deactivate() {}

module.exports = { activate, deactivate, _html: html, _Chat: Chat };
