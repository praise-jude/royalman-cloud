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

let key = null, chatId = null, chatMode = "fix", siteDomain = null, busy = false, attached = [], fixes = new Map(), fileMax = 3;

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
  if (!key) { $("signin").hidden = false; $("chat").hidden = true; $("newChat").hidden = true; $("signinNote").textContent = note; return; }
  $("signin").hidden = true; $("chat").hidden = false; $("newChat").hidden = false;
  try { const me = await api("GET", "/api/codefix/v1/me"); fileMax = me.files ?? 3; showLeft(Math.max(0, me.daily - me.used), me.daily); }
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
  busy = on; $("send").disabled = on; $("site").disabled = on;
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
    h += `<div class="file"><b>📄 ${esc(f.path === "snippet" ? "Your code, fixed" : f.path)}</b><div class="row"><button data-do="copy" data-id="${id}">Copy fixed code</button><button class="ghost" data-do="download" data-id="${id}">Download</button></div>`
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
  if (b.dataset.do === "copy") { await navigator.clipboard.writeText(f.code); b.textContent = "Copied ✓"; }
  if (b.dataset.do === "download") {
    const url = URL.createObjectURL(new Blob([f.code], { type: "text/plain" }));
    Object.assign(document.createElement("a"), { href: url, download: f.path === "snippet" ? "fixed-code.txt" : f.path.split("/").pop() }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
});

function sendTyped() {
  const text = $("text").value.trim();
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

function newChat() { chatId = null; chatMode = "fix"; siteDomain = null; fixes.clear(); log.innerHTML = ""; }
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
