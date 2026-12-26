// Royalman CodeFix side panel: a chat with CodeFix. Code can be pasted, added as files, or sent from any page with a right-click;
// "Check this website" asks CodeFix (with the Website Doctor's scan) what's wrong with the site in the open tab.
const SERVER = "https://royalmancloud.com";
const MAX_FILE = 200_000;
const $ = (id) => document.getElementById(id);
const log = $("log");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (s) => esc(s).replace(/```[\w+-]*\n?([\s\S]*?)```/g, (_m, c) => "<pre>" + c + "</pre>").replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
const clock = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return t < 60 ? t + "s" : Math.floor(t / 60) + "m " + String(t % 60).padStart(2, "0") + "s"; };
const sure = { high: "Sure of this fix", medium: "Fairly sure — test it", low: "Not sure — test carefully" };

let askedToRead = false, key = null, chatId = null, chatMode = "fix", siteDomain = null, busy = false, attached = [], fixes = new Map(), fileMax = 3, charsMax = 12_000, page = null;

async function api(method, route, body) {
  const res = await fetch(SERVER + route, { method, headers: { authorization: `Bearer ${key}`, "x-codefix-client": "chrome", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined })
    .catch(() => { throw new Error("can't reach CodeFix — check your internet"); });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.error || `CodeFix answered ${res.status}`), { status: res.status });
  return j;
}

function add(cls, inner) { $("hello")?.remove(); const d = document.createElement("div"); d.className = "msg " + cls; d.innerHTML = inner; log.appendChild(d); log.scrollTop = log.scrollHeight; return d; }
const showLeft = (left, daily) => { if (daily != null) $("left").textContent = `${left} of ${daily} left today`; };

async function showAuth(note = "") {
  ({ key } = await chrome.storage.local.get("key"));
  if (!key) { $("signin").hidden = false; $("chat").hidden = true; $("newChat").hidden = true; $("signOut").hidden = true; $("signinNote").textContent = note; return; }
  $("signin").hidden = true; $("chat").hidden = false; $("newChat").hidden = false; $("signOut").hidden = false;
  try { const me = await api("GET", "/api/codefix/v1/me"); fileMax = me.files ?? 3; charsMax = me.chars ?? 12_000; showLeft(Math.max(0, me.daily - me.used), me.daily); }
  catch (e) { if (e.status === 401) { await chrome.storage.local.remove("key"); return showAuth("Please sign in again."); } }
  $("text").focus();
}

$("signinBtn").onclick = async () => {
  const state = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await chrome.storage.session.set({ signInState: state });
  chrome.tabs.create({ url: `${SERVER}/account/codefix/connect?state=${state}&scheme=chrome` });
  $("signinNote").textContent = "Finish in the new tab: sign in and press Connect Chrome. This panel updates by itself.";
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.key) showAuth();
  if (area === "session" && changes.job?.newValue) runJob(changes.job.newValue);
});

// ---------- files ----------
function chips() {
  $("chips").innerHTML = attached.map((f, i) => `<span class="chip">📎 ${esc(f.name)}<button data-i="${i}" title="Remove">×</button></span>`).join("");
}
$("chips").onclick = (e) => { const b = e.target.closest("button[data-i]"); if (b) { attached.splice(Number(b.dataset.i), 1); chips(); } };
$("files").onchange = async (e) => {
  for (const f of [...e.target.files]) {
    if (f.size > MAX_FILE) { add("err", `${esc(f.name)} is too big (over 200 KB).`); continue; }
    if (attached.length >= fileMax) { add("err", `Your plan takes ${fileMax} files at a time.`); break; }
    attached.push({ name: f.name, code: await f.text() });
  }
  e.target.value = ""; chips();
};

// Pasted code (several lines that look like code) goes as a file, so CodeFix returns it corrected.
const looksLikeCode = (t) => t.split("\n").length >= 3 && /[;{}<>()=$]/.test(t) && /(function|=>|<\?php|<\/?\w+|def |class |import |const |let |var |\$\w+|#include|SELECT |public )/i.test(t);

// ---------- asking ----------
let timer = null, startedAt = 0, thinking = null;
function working(on) {
  busy = on; $("send").disabled = on; $("site").disabled = on; $("read").disabled = on;
  clearInterval(timer); thinking?.remove(); thinking = null;
  if (on) {
    startedAt = Date.now();
    thinking = add("muted", '<span class="dots">CodeFix is working</span> <span id="secs">0s</span>');
    timer = setInterval(() => { const s = $("secs"); if (s) s.textContent = clock(Date.now() - startedAt); }, 1000);
  }
}

async function ask(body, label, shown) {
  if (busy) return;
  if (!key) return showAuth();
  add("me", (label ? `<span class="tag">${esc(label)}</span>` : "") + esc(shown));
  working(true);
  try {
    const r = await api("POST", "/api/codefix/v1/fix", { ...body, chatId: chatId ?? undefined });
    chatId = r.chatId;
    render(r.answer);
    showLeft(Math.max(0, r.daily - r.used), r.daily);
  } catch (e) {
    if (e.status === 401) { await chrome.storage.local.remove("key"); return showAuth("Please sign in again."); }
    add("err", esc(e.message));
  } finally { working(false); }
}

function render(a) {
  let h = "";
  if (a.problem) h += `<h4>${chatMode === "site" ? "What's wrong" : "The problem"}</h4><p>${fmt(a.problem)}</p>`;
  if (a.fix) h += `<h4>The fix</h4><p>${fmt(a.fix)}</p>`;
  if (a.steps) h += `<h4>Steps</h4><p>${fmt(a.steps)}</p>`;
  if (a.need?.length && !a.files?.length) h += `<p>CodeFix needs to see: <b>${a.need.map(esc).join(", ")}</b>. Press 📎 to add ${a.need.length > 1 ? "them" : "it"}, then Send.</p>`;
  for (const [i, f] of (a.files ?? []).entries()) {
    const id = `${chatId}-${Date.now()}-${i}`; fixes.set(id, f);
    const tryable = page && (/\.css$/i.test(f.path) || f.path === page.path);
    h += `<div class="file"><b>📄 ${esc(f.path === "snippet" ? "Your code, fixed" : f.path)}</b><div class="row">${tryable ? `<button data-do="try" data-id="${id}">▶ Try it on the page</button>` : ""}<button ${tryable ? 'class="ghost" ' : ""}data-do="copy" data-id="${id}">Copy fixed code</button><button class="ghost" data-do="download" data-id="${id}">Download</button></div>`
      + `<details><summary class="muted">See the fixed code</summary><pre>${esc(f.code)}</pre></details></div>`;
  }
  if (a.test) h += `<h4>How to test it</h4><p>${fmt(a.test)}</p>`;
  if (a.lesson) h += `<h4>Lesson</h4><p>${fmt(a.lesson)}</p>`;
  if (a.remember?.length) h += `<div class="sure">🧠 Remembered for next time: ${esc(a.remember.join(" · "))}</div>`;
  if (a.confidence) h += `<div class="sure">${sure[a.confidence]}${a.why ? " · " + fmt(a.why) : ""}</div>`;
  h += `<div class="muted" style="margin-top:4px">⏱ ${clock(Math.max(1000, Date.now() - startedAt))}</div>`;
  add("ai", h);
}
log.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-do]"); if (!b) return;
  const f = fixes.get(b.dataset.id); if (!f) return;
  if (b.dataset.do === "try") return tryOnPage(f, b);
  if (b.dataset.do === "copy") { await navigator.clipboard.writeText(f.code); b.textContent = "Copied ✓"; }
  if (b.dataset.do === "download") {
    const url = URL.createObjectURL(new Blob([f.code], { type: "text/plain" }));
    Object.assign(document.createElement("a"), { href: url, download: f.path === "snippet" ? "fixed-code.txt" : f.path.split("/").pop() }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
});

async function sendTyped() {
  const text = $("text").value.trim();
  // A question with no code and no files is about the page that's open: read it first. Follow-ups in a page chat already have it.
  if (text && !attached.length && !looksLikeCode(text) && chatMode !== "site" && !page) {
    const url = (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.url; // unknown until pages may be read
    const allowed = await chrome.permissions.contains(ALL_SITES);
    if ((allowed && /^https?:/.test(url ?? "")) || (!allowed && !askedToRead)) {
      askedToRead = true; // Chrome's "Allow" question is asked once per panel; after a No, the 📄 button still asks
      if (await readAndAsk(true)) return;
    }
  }
  const mode = $("mode").value;
  if (!text && !attached.length) return;
  if (chatMode === "site" && siteDomain && !attached.length && !looksLikeCode(text)) {
    $("text").value = "";
    return ask({ mode: "site", domain: siteDomain, question: text }, siteDomain, text);
  }
  chatMode = mode;
  const files = attached.map((f) => ({ path: f.name, code: f.code }));
  let question = text;
  if (!files.length && looksLikeCode(text)) { files.push({ path: "snippet", code: text }); question = ""; }
  const label = files.length ? files.map((f) => (f.path === "snippet" ? "pasted code" : f.path)).join(", ") : "";
  attached = []; chips(); $("text").value = "";
  ask({ mode, files, question: question.slice(0, 4000) }, label + (mode === "teach" ? " · teach me" : mode === "design" ? " · design" : ""), text || "Fix these files");
}
$("send").onclick = sendTyped;
$("text").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendTyped(); } });

async function checkSite(url) {
  let domain, q = $("text").value.trim();
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw 0; domain = u.hostname.replace(/^www\./, ""); }
  catch {
    // Chrome may not share the tab's address; a website address typed in the box works too.
    const typed = q.match(/^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\S*$/i);
    if (!typed) return add("err", "Open the website in this tab, or type its address in the box (like mybusiness.com.ng), then press 🌐 Check this website.");
    domain = typed[1].toLowerCase(); q = "";
  }
  newChat(); chatMode = "site"; siteDomain = domain;
  q = q || "Check this website for problems and tell me how to fix them.";
  $("text").value = "";
  ask({ mode: "site", domain, question: q }, `🌐 ${domain}`, q);
}
$("site").onclick = async () => { const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); checkSite(tab?.url ?? ""); };

function newChat() { chatId = null; chatMode = "fix"; siteDomain = null; page = null; fixes.clear(); log.innerHTML = ""; }

// ---------- reading and changing the open page (only when the customer presses the button) ----------
const ALL_SITES = { origins: ["http://*/*", "https://*/*"] };
async function pageAccess() {
  // Asked once: Chrome shows "Read and change your data on all websites"; CodeFix only uses it when a button is pressed.
  if (await chrome.permissions.contains(ALL_SITES)) return true;
  return chrome.permissions.request(ALL_SITES).catch(() => false);
}
// Runs inside the page (its own JavaScript world, so errors the page logged are visible). Starts catching errors the first time.
function readThePage(maxChars) {
  const w = window;
  const firstLook = !w.__codefix;
  if (firstLook) {
    w.__codefix = [];
    const keep = (t) => { if (w.__codefix.length < 30) w.__codefix.push(String(t).slice(0, 400)); };
    w.addEventListener("error", (e) => keep(e.message ? `${e.message} (${e.filename || ""}:${e.lineno || ""})` : `could not load ${e.target?.src || e.target?.href || "a file"}`), true);
    w.addEventListener("unhandledrejection", (e) => keep(`unhandled promise: ${e.reason?.message || e.reason}`));
    const ce = console.error.bind(console);
    console.error = (...a) => { keep(a.map((x) => (x && x.message) || String(x)).join(" ")); ce(...a); };
  }
  const clone = document.documentElement.cloneNode(true);
  clone.querySelectorAll("script").forEach((s) => { if (s.textContent.length > 3000) s.textContent = s.textContent.slice(0, 3000) + "\n/* …the rest of this script was left out… */"; });
  clone.querySelectorAll("svg").forEach((s) => { if (s.outerHTML.length > 1500) s.innerHTML = "<!-- icon -->"; });
  let html = "<!DOCTYPE html>\n" + clone.outerHTML.replace(/data:[^"')\s]{200,}/g, "data:…");
  if (html.length > maxChars) html = html.slice(0, maxChars) + "\n<!-- …the page was cut here (too long) -->";
  const notes = [];
  const broken = [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.currentSrc || i.src).slice(0, 10);
  if (broken.length) notes.push("Images that don't load: " + broken.join(", "));
  const failed = performance.getEntriesByType("resource").filter((r) => r.responseStatus >= 400).map((r) => `${r.responseStatus} ${r.name}`).slice(0, 10);
  if (failed.length) notes.push("Files that failed to load: " + failed.join(", "));
  const noAlt = [...document.images].filter((i) => !i.hasAttribute("alt")).length;
  if (noAlt) notes.push(`${noAlt} images have no alt text`);
  if (!document.querySelector('meta[name="viewport"]')) notes.push("No viewport meta tag (the page may not fit phones)");
  if (w.__codefix.length) notes.push("JavaScript errors on the page:\n" + w.__codefix.join("\n"));
  notes.push(`Screen: ${innerWidth}×${innerHeight}`);
  return { url: location.href, title: document.title, html, notes: notes.join("\n").slice(0, 2000), firstLook };
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:/.test(tab.url ?? "")) { add("err", "Open a website in this tab first (Chrome's own pages can't be read)."); return null; }
  return tab;
}

$("read").onclick = () => readAndAsk();
async function readAndAsk(quiet = false) {
  if (busy) return;
  if (!(await pageAccess())) { if (!quiet) add("err", "CodeFix needs your OK to read pages. Press 📄 again and choose Allow."); return false; }
  const tab = quiet ? (await chrome.tabs.query({ active: true, currentWindow: true }))[0] : await activeTab();
  if (!tab?.id || !/^https?:/.test(tab.url ?? "")) return false;
  let r;
  try { [{ result: r }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func: readThePage, args: [Math.max(4000, charsMax - 3000)] }); }
  catch (e) { if (!quiet) add("err", "Chrome didn't let CodeFix read this page: " + esc(e.message)); return false; }
  const u = new URL(r.url);
  const name = (u.pathname.split("/").pop() || "index") .replace(/\.(php|aspx?|jsp)$/i, "") ;
  const path = /\.html?$/i.test(name) ? name : `${name}.html`;
  const mode = $("mode").value;
  if (!page || page.tabId !== tab.id || page.url !== r.url) newChat();
  page = { tabId: tab.id, url: r.url, path }; chatMode = mode;
  const typed = $("text").value.trim(); $("text").value = "";
  const question = (typed || (mode === "design" ? "Make this page look more professional." : "Read this page and find what is broken or could be better, then fix it."))
    + "\n(This is the live page open in the browser at " + r.url + ". When the change is only styling, answer with a new file named codefix.css holding just the CSS to add, so it can be tried on the page.)";
  if (r.firstLook) add("muted", "CodeFix is now catching JavaScript errors on this page. If something breaks when you click, do it, then press 📄 again.");
  ask({ mode, files: [{ path, code: r.html }], error: r.notes, question: question.slice(0, 4000) }, `📄 ${u.host}${u.pathname}${mode === "design" ? " · design" : mode === "teach" ? " · teach me" : ""}`, typed || `Read ${r.title || u.host}`);
  return true;
}

// "Try it on the page": CSS is added to the page; a whole page replaces what's shown. Only in this browser tab; reload to undo.
async function tryOnPage(f, b) {
  if (!page) return;
  try {
    if (/\.css$/i.test(f.path)) await chrome.scripting.insertCSS({ target: { tabId: page.tabId }, css: f.code });
    else await chrome.scripting.executeScript({ target: { tabId: page.tabId }, world: "MAIN", args: [f.code], func: (html) => {
      const d = new DOMParser().parseFromString(html, "text/html");
      document.head.innerHTML = d.head.innerHTML; document.body.innerHTML = d.body.innerHTML;
      for (const a of d.body.attributes) document.body.setAttribute(a.name, a.value);
    } });
    b.textContent = "✓ On the page — reload it to undo";
    add("muted", "This change is only in your browser, to see how it looks. To keep it, copy the fixed code into your website's files (or ask CodeFix how).");
  } catch (e) { add("err", "Couldn't put it on the page: " + esc(e.message)); }
}
$("signOut").onclick = async () => { if (!confirm("Sign out of CodeFix in Chrome?")) return; await chrome.storage.local.remove("key"); newChat(); showAuth("Signed out. To remove this computer completely, delete its key in My account → CodeFix → VS Code."); };
$("newChat").onclick = () => { newChat(); add("muted", "New chat. Paste your code or press 📎 to add files."); };

// Voice: Chrome's speech recognition when it's allowed here, otherwise the computer's own dictation.
$("mic").onclick = () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  $("text").focus();
  if (!SR) return add("muted", "🎤 Press <b>Windows + H</b> (Mac: <b>Fn</b> twice) and talk.");
  const r = new SR(); r.lang = "en-NG"; r.interimResults = false;
  r.onresult = (e) => { $("text").value += ($("text").value ? " " : "") + e.results[0][0].transcript; };
  r.onerror = () => add("muted", "🎤 Chrome couldn't use the microphone here. Press <b>Windows + H</b> (Mac: <b>Fn</b> twice) and talk instead.");
  r.onstart = () => { $("mic").textContent = "⏺"; };
  r.onend = () => { $("mic").textContent = "🎤"; };
  try { r.start(); } catch { r.onerror(); }
};

// A right-click on a page left a job for the panel.
let lastJob = 0;
async function runJob(job) {
  if (!job || job.at === lastJob || Date.now() - job.at > 120_000) return;
  lastJob = job.at;
  await chrome.storage.session.remove("job");
  if (!key) await showAuth();
  if (!key) return;
  if (job.kind === "site") return checkSite(job.url);
  newChat(); chatMode = job.mode;
  let host = ""; try { host = new URL(job.from).hostname; } catch {}
  ask({ mode: job.mode, files: [{ path: "snippet", code: job.code.slice(0, MAX_FILE) }], question: "" }, `code from ${host || "the page"}${job.mode === "teach" ? " · teach me" : ""}`, job.code.length > 600 ? job.code.slice(0, 600) + "…" : job.code);
}

showAuth().then(async () => { const { job } = await chrome.storage.session.get("job"); runJob(job); });
