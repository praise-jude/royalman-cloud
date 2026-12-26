// Royalman CodeFix for VS Code. Select the broken code (or nothing, for the whole file), run "CodeFix: Fix this",
// see the fix side by side and choose Apply or Reject. The key lives in VS Code's secret storage; it can only ask for repairs.
const vscode = require("vscode");
const path = require("path");
const https = require("https");
const http = require("http");

const KEY = "codefix.key";
const KEY_RE = /^cfx_[A-Za-z0-9]{40}$/;
const proposals = new Map(); // codefix:/… uri → proposed text
let review = null; // { doc, version, range, text, proposalUri }
let out;

function post(server, route, key, body) {
  const url = new URL(route, server);
  const lib = url.protocol === "http:" ? http : https;
  const data = Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = lib.request(url, { method: "POST", timeout: 180_000, headers: { "content-type": "application/json", "content-length": data.length, authorization: `Bearer ${key}`, "user-agent": "royalman-codefix-vscode/0.1" } }, (res) => {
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
    req.on("error", (e) => reject(new Error(e.message.includes("ENOTFOUND") || e.message.includes("ECONNREFUSED") ? "can't reach CodeFix — check your internet" : e.message)));
    req.end(data);
  });
}

const LANG = { php: "PHP", javascript: "JavaScript", javascriptreact: "JavaScript", typescript: "TypeScript", typescriptreact: "TypeScript", python: "Python", html: "HTML/CSS", css: "HTML/CSS", scss: "HTML/CSS",
  sql: "SQL", java: "Java", csharp: "C#", c: "C/C++", cpp: "C/C++", go: "Go", dart: "Dart/Flutter", kotlin: "Kotlin", swift: "Swift", ruby: "Ruby", shellscript: "Bash" };

async function getKey(ctx, ask = true) {
  const k = await ctx.secrets.get(KEY);
  if (k || !ask) return k;
  const pick = await vscode.window.showInformationMessage("Add your CodeFix key first. Make one at royalmancloud.com → My account → CodeFix → VS Code.", "Paste my key", "Open my account");
  if (pick === "Open my account") vscode.env.openExternal(vscode.Uri.parse("https://royalmancloud.com/account/codefix"));
  if (pick === "Paste my key") return setKey(ctx);
  return undefined;
}

async function setKey(ctx) {
  const k = await vscode.window.showInputBox({ prompt: "Paste your CodeFix key (starts with cfx_)", password: true, ignoreFocusOut: true,
    validateInput: (v) => (KEY_RE.test(v.trim()) ? null : "A CodeFix key starts with cfx_ and has 44 characters") });
  if (!k) return undefined;
  await ctx.secrets.store(KEY, k.trim());
  vscode.window.showInformationMessage("CodeFix key saved. Select broken code and run CodeFix: Fix this.");
  return k.trim();
}

function show(answer, by, mode) {
  out.clear();
  const add = (title, text) => { if (text) { out.appendLine(`== ${title} ==`); out.appendLine(text); out.appendLine(""); } };
  add("The problem", answer.problem);
  add("The fix", answer.fix);
  add("Steps", answer.steps);
  add("How to test it", answer.test);
  if (mode === "teach") add("Lesson", answer.lesson);
  if (answer.confidence) add("How sure", `${{ high: "Sure of this fix", medium: "Fairly sure — test it", low: "Not sure — test carefully" }[answer.confidence]}${answer.why ? `. ${answer.why}` : ""}`);
  if (answer.files.length > 1) add("Other files", `CodeFix also changed: ${answer.files.slice(1).map((f) => f.path).join(", ")}. Open the conversation at royalmancloud.com/account/codefix to copy them.`);
  out.appendLine("Check the fix before you keep it." + (by ? ` (answered by ${by})` : ""));
  out.show(true);
}

async function fix(ctx, mode) {
  const ed = vscode.window.activeTextEditor;
  if (!ed) return vscode.window.showWarningMessage("Open the file with the broken code first.");
  const key = await getKey(ctx);
  if (!key) return;
  const doc = ed.document;
  const whole = ed.selection.isEmpty;
  const range = whole ? new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)) : new vscode.Range(ed.selection.start, ed.selection.end);
  const code = doc.getText(range);
  if (!code.trim()) return vscode.window.showWarningMessage("There's no code to fix here.");
  // The editor's own error for this code, if it has one, as a starting point.
  const diag = vscode.languages.getDiagnostics(doc.uri).filter((d) => d.severity === vscode.DiagnosticSeverity.Error && range.intersection(d.range))
    .map((d) => `line ${d.range.start.line + 1}: ${d.message}`).slice(0, 5).join("\n");
  const error = await vscode.window.showInputBox({ prompt: "Paste the error message (or leave empty)", value: diag, ignoreFocusOut: true });
  if (error === undefined) return;
  const question = await vscode.window.showInputBox({ prompt: "What should happen, or what's wrong? (or leave empty)", ignoreFocusOut: true });
  if (question === undefined) return;
  const name = vscode.workspace.asRelativePath(doc.uri, false) || path.basename(doc.fileName) || "snippet";
  const where = whole ? "" : `This is lines ${range.start.line + 1}–${range.end.line + 1} of ${name}; return only these lines, corrected. `;
  const server = vscode.workspace.getConfiguration("codefix").get("server") || "https://royalmancloud.com";
  const version = doc.version;
  let r;
  try {
    r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: mode === "teach" ? "CodeFix is fixing and explaining…" : "CodeFix is fixing your code…" },
      () => post(server, "/api/codefix/v1/fix", key, { mode, language: LANG[doc.languageId] ?? "auto", error: error.trim(), question: (where + question).trim(), files: [{ path: name, code }] }));
  } catch (e) {
    if (e.status === 401) {
      const pick = await vscode.window.showErrorMessage(`CodeFix: ${e.message}`, "Paste a new key");
      if (pick) await setKey(ctx);
      return;
    }
    return vscode.window.showErrorMessage(`CodeFix: ${e.message}`);
  }
  const answer = r.answer;
  show(answer, r.by, mode);
  const fixed = answer.files[0];
  if (!fixed) return vscode.window.showInformationMessage("CodeFix explained the problem (see the CodeFix panel) but didn't change code.");
  if (doc.version !== version) return vscode.window.showWarningMessage("The file changed while CodeFix was working. Run it again on the new code.");
  const text = doc.getText();
  const proposed = text.slice(0, doc.offsetAt(range.start)) + fixed.code + text.slice(doc.offsetAt(range.end));
  const proposalUri = vscode.Uri.from({ scheme: "codefix", path: `/${path.basename(doc.fileName)}`, query: String(Date.now()) });
  proposals.set(proposalUri.toString(), proposed);
  review = { doc, version, range, text: fixed.code, proposalUri };
  await vscode.commands.executeCommand("setContext", "codefix.reviewing", true);
  await vscode.commands.executeCommand("vscode.diff", doc.uri, proposalUri, `${path.basename(doc.fileName)}: your code ↔ CodeFix`);
  const pick = await vscode.window.showInformationMessage(`CodeFix: ${r.used ?? "?"} of ${r.daily ?? "?"} repairs used today. Keep this fix?`, "Apply", "Reject");
  if (pick === "Apply") await apply();
  else if (pick === "Reject") await reject();
}

async function closeReview() {
  if (!review) return;
  const target = review.proposalUri.toString();
  for (const g of vscode.window.tabGroups.all) for (const t of g.tabs) {
    if (t.input instanceof vscode.TabInputTextDiff && t.input.modified.toString() === target) await vscode.window.tabGroups.close(t).catch(() => {});
  }
  proposals.delete(target);
  review = null;
  await vscode.commands.executeCommand("setContext", "codefix.reviewing", false);
}

async function apply() {
  if (!review) return;
  const { doc, version, range, text } = review;
  if (doc.isClosed || doc.version !== version) { await closeReview(); return vscode.window.showWarningMessage("The file changed since the fix was made, so it wasn't applied. Run CodeFix again."); }
  const edit = new vscode.WorkspaceEdit();
  edit.replace(doc.uri, range, text);
  const ok = await vscode.workspace.applyEdit(edit);
  await closeReview();
  if (ok) vscode.window.showInformationMessage("Fix applied. Press Ctrl+Z (Cmd+Z) to undo it. Save the file, then test it.");
  await vscode.window.showTextDocument(doc);
}

async function reject() {
  await closeReview();
  vscode.window.showInformationMessage("Fix rejected. Your file wasn't changed.");
}

function activate(ctx) {
  out = vscode.window.createOutputChannel("CodeFix");
  ctx.subscriptions.push(out,
    vscode.workspace.registerTextDocumentContentProvider("codefix", { provideTextDocumentContent: (uri) => proposals.get(uri.toString()) ?? "" }),
    vscode.commands.registerCommand("codefix.fix", () => fix(ctx, "fix")),
    vscode.commands.registerCommand("codefix.teach", () => fix(ctx, "teach")),
    vscode.commands.registerCommand("codefix.setKey", () => setKey(ctx)),
    vscode.commands.registerCommand("codefix.removeKey", async () => { await ctx.secrets.delete(KEY); vscode.window.showInformationMessage("CodeFix key removed from VS Code."); }),
    vscode.commands.registerCommand("codefix.apply", apply),
    vscode.commands.registerCommand("codefix.reject", reject));
}

function deactivate() {}

module.exports = { activate, deactivate };
