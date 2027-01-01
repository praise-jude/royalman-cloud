// The CodeFix window: sign in, chat, and jobs on the computer (shown as a timeline while they run).
"use strict";
const cf = window.codefix;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (s) => esc(s).replace(/```[\w+-]*\n?([\s\S]*?)```/g, (_m, c) => "<pre>" + c + "</pre>").replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
const clock = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return t < 60 ? t + "s" : Math.floor(t / 60) + "m " + String(t % 60).padStart(2, "0") + "s"; };
const PLANS = "https://royalmancloud.com/codefix";

let me = null, mode = "chat", chatId = null, busy = false, jobView = null, jobWaiting = false;
const files = new Map();

async function api(method, route, body) {
  const r = await cf.api(method, route, body);
  if (!r.ok) { if (r.status === 401) showSignIn("Please sign in again."); throw Object.assign(new Error(r.error), { status: r.status, limit: r.limit, upgrade: r.upgrade }); }
  return r.data;
}
// An error for the chat. Out of tokens, repairs or session minutes (402 with limit): when it comes back, plus the plans.
const errHtml = (e) => e.limit
  ? "⛔ " + esc(e.message.charAt(0).toUpperCase() + e.message.slice(1)) + "." + (e.upgrade !== false ? ' <br><a href="#" data-plans><b>Upgrade to CodeFix Student or Pro</b></a> to keep going now.' : "")
  : esc(e.message);
document.addEventListener("click", (ev) => {
  if (!ev.target.closest?.("[data-plans]")) return;
  ev.preventDefault();
  cf.open("https://royalmancloud.com/account/codefix?tab=plans");
});
function add(cls, html) { $("hello")?.remove(); const d = document.createElement("div"); d.className = "msg " + cls; d.innerHTML = html; $("log").appendChild(d); $("log").scrollTop = $("log").scrollHeight; return d; }
const scroll = () => { $("log").scrollTop = $("log").scrollHeight; };

// ---------- signing in ----------
function showSignIn(note = "") { $("signin").hidden = false; $("chat").hidden = true; $("acctBtn").hidden = true; $("newBtn").hidden = true; $("acctMenu").hidden = true; $("left").textContent = ""; $("signinNote").textContent = note; }
async function start() {
  if (!(await cf.signed())) return showSignIn();
  $("signin").hidden = true; $("chat").hidden = false; $("acctBtn").hidden = false; $("newBtn").hidden = false;
  try { me = await api("GET", "/api/codefix/v1/me"); showLeft(me.usage); setMode(mode); }
  catch (e) { if (e.status !== 401) add("err", esc(e.message)); }
  $("text").focus();
}
function showLeft(u) {
  if (!u) return;
  $("left").textContent = u.left == null ? (me?.plan ?? "") : `${me?.plan ? me.plan + " · " : ""}${Math.max(0, u.left).toLocaleString()} tokens left`;
}
$("signinBtn").onclick = async () => { await cf.signIn(); $("signinNote").textContent = "Finish in your browser: sign in and press Connect the CodeFix app. This window updates by itself."; };
cf.onSignedIn(() => start());
$("newBtn").onclick = () => { if (busy) return; chatId = null; $("log").innerHTML = ""; add("cf", "<p>New chat. What are we working on?</p>"); };
$("plansBtn").onclick = () => cf.open(PLANS);

// ---------- chat or computer ----------
function setMode(m) {
  mode = m;
  for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.mode === m));
  const locked = m === "computer" && me && !me.computer;
  $("upgrade").hidden = !locked;
  $("sendBtn").disabled = locked && !jobWaiting;
  $("text").placeholder = jobWaiting ? "Answer CodeFix, or say what to do next…" : m === "computer" ? "What should CodeFix do on your computer?" : "Paste code or an error, or ask anything…";
  $("hint").textContent = m === "computer" && !locked ? "You'll be asked to allow it first. Esc stops it." : "";
}
for (const b of document.querySelectorAll(".tabs button")) b.onclick = () => setMode(b.dataset.mode);
$("text").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || !e.shiftKey) && !e.isComposing) { e.preventDefault(); $("ask").requestSubmit(); } });
$("ask").onsubmit = (e) => {
  e.preventDefault();
  const t = $("text").value.trim();
  if (!t || busy) return;
  window.CodefixVoice?.stop();
  if (jobWaiting) return answerJob(t);
  if (mode === "computer") return askAllow(t);
  chat(t);
};

async function chat(t) {
  add("me", esc(t)); $("text").value = "";
  busy = true; $("sendBtn").disabled = true;
  const wait = add("cf", '<span class="dots"><i></i><i></i><i></i></span>');
  const at = Date.now();
  try {
    const r = await api("POST", "/api/codefix/v1/fix", { mode: "fix", question: t, reply: replyLang(), features: ["question", "tasks", "recommend"], chatId: chatId ?? undefined });
    chatId = r.chatId;
    wait.remove();
    render(r.answer, Date.now() - at);
    if (r.usage) showLeft(r.usage); else api("GET", "/api/codefix/v1/me").then((m) => { me = m; showLeft(m.usage); }).catch(() => {});
  } catch (e) { wait.remove(); add("err", errHtml(e)); }
  finally { busy = false; setMode(mode); }
}

function render(a, ms) {
  let h = "";
  const talk = !a.fix && !a.files?.length && !a.steps && !a.test;
  if (a.problem) h += (talk ? "" : "<h4>The problem</h4>") + `<p>${fmt(a.problem)}</p>`;
  if (a.tasks?.length) { const n = a.tasks.filter((t) => t.done).length;
    h += `<div class="tasks"><div class="row"><b>Tasks</b><span class="grow"></span><span class="muted small">${n} of ${a.tasks.length} done</span></div><div class="bar"><i style="width:${Math.round((n / a.tasks.length) * 100)}%"></i></div>`
      + a.tasks.map((t) => `<div class="task${t.done ? " done" : ""}"><span class="ck">${t.done ? "✓" : "○"}</span><span>${esc(t.text)}</span></div>`).join("") + "</div>"; }
  if (a.question) h += `<p><b>${fmt(a.question.text ?? a.question)}</b></p>` + (a.question.options ?? []).map((o) => `<button class="sm" data-say="${esc(o)}">${esc(o)}</button> `).join("");
  if (a.fix) h += `<h4>The fix</h4><p>${fmt(a.fix)}</p>`;
  if (a.steps) h += `<h4>Steps</h4><p>${fmt(a.steps)}</p>`;
  for (const f of a.files ?? []) {
    const id = `f${files.size}`; files.set(id, f);
    h += `<div class="file"><b>📄 ${esc(f.path === "snippet" ? "Your code, fixed" : f.path)}</b><div class="row"><button class="sm" data-copy="${id}">Copy fixed code</button></div><details><summary class="muted small">See the code</summary><pre>${esc(f.code)}</pre></details></div>`;
  }
  if (a.recommend?.length) h += `<div class="recommend"><b>CodeFix recommends</b>${a.recommend.map((x) => `<div class="rec"><span>${esc(x)}</span><button class="ghost sm" data-say="${esc(x)}">Do this</button></div>`).join("")}</div>`;
  if (a.test) h += `<h4>How to test it</h4><p>${fmt(a.test)}</p>`;
  h += `<p class="muted small">Thought for ${clock(Math.max(1000, ms))}</p>`;
  // 🔊 Listen: the answer read aloud by the computer's own voice (voice.js), free.
  const words = window.CodefixVoice?.available() ? CodefixVoice.speakable(a) : "";
  if (words) { const id = `say-${spoken.size}`; spoken.set(id, words); h += `<div class="row"><button class="ghost sm" data-listen="${id}">🔊 Listen</button></div>`; }
  add("cf", h);
  if (words && readAloud) CodefixVoice.say(words, { lang: sayLang() });
}
$("log").addEventListener("click", async (e) => {
  const c = e.target.closest("[data-copy]");
  if (c) { await navigator.clipboard.writeText(files.get(c.dataset.copy)?.code ?? ""); c.textContent = "Copied ✓"; return; }
  const sp = e.target.closest("[data-listen]");
  if (sp) {
    if (sp.dataset.on) return CodefixVoice.stop();
    for (const b of $("log").querySelectorAll("[data-listen][data-on]")) { delete b.dataset.on; b.textContent = "🔊 Listen"; }
    sp.dataset.on = "1"; sp.textContent = "■ Stop";
    return CodefixVoice.say(spoken.get(sp.dataset.listen) ?? "", { lang: sayLang(), onend: () => { delete sp.dataset.on; sp.textContent = "🔊 Listen"; } });
  }
  const s = e.target.closest("[data-say]");
  if (s) { $("text").value = s.dataset.say; $("text").focus(); }
});

// ---------- a job on the computer ----------
let pendingGoal = "";
function askAllow(goal) { pendingGoal = goal; $("allowGoal").textContent = goal; $("allow").hidden = false; $("allowYes").focus(); }
$("allowNo").onclick = () => { $("allow").hidden = true; };
$("allowYes").onclick = async () => {
  $("allow").hidden = true;
  add("me", esc(pendingGoal)); $("text").value = "";
  newJobView();
  busy = true; $("sendBtn").disabled = true; $("stopBtn").hidden = false;
  if (!(await cf.start(pendingGoal, replyLang()))) { busy = false; $("stopBtn").hidden = true; add("err", "A job is already running."); }
};
function newJobView() {
  const d = add("cf", '<div class="tl"></div>');
  jobView = { el: d.querySelector(".tl"), rows: new Map(), started: Date.now(), steps: 0 };
  sayLine("Looking at your screen", true);
}
function sayLine(t, thinking = false) {
  if (!jobView) return;
  jobView.el.querySelector(".say.thinking")?.remove();
  const p = document.createElement("div"); p.className = "say" + (thinking ? " thinking" : ""); p.innerHTML = fmt(t) + (thinking ? ' <span class="dots"><i></i><i></i><i></i></span>' : "");
  jobView.el.appendChild(p); scroll();
}
async function answerJob(t) {
  add("me", esc(t)); $("text").value = "";
  jobWaiting = false; busy = true; $("sendBtn").disabled = true; $("stopBtn").hidden = false;
  newJobView();
  if (!(await cf.answer(t))) { busy = false; $("stopBtn").hidden = true; add("err", "This job has ended. Start it again."); setMode(mode); }
}
$("stopBtn").onclick = () => cf.stop();
cf.onJob((ev) => {
  if (!jobView) newJobView();
  switch (ev.type) {
    case "say": sayLine(ev.text); break;
    case "step": {
      let row = jobView.rows.get(ev.id);
      if (!row) { row = document.createElement("div"); row.className = "run"; row.innerHTML = '<i class="dot"></i><span class="t"></span><span class="note"></span>'; jobView.el.appendChild(row); jobView.rows.set(ev.id, row); jobView.steps++; }
      row.dataset.state = ev.state; row.querySelector(".t").textContent = ev.title; row.querySelector(".note").textContent = ev.note || "";
      if (ev.state === "done") sayLine("Looking again", true);
      scroll(); break;
    }
    case "usage": showLeft(ev.usage); break;
    default: finish(ev);
  }
});
function finish(ev) {
  jobView?.el.querySelector(".say.thinking")?.remove();
  busy = false; $("stopBtn").hidden = true;
  const took = jobView ? clock(Date.now() - jobView.started) : "";
  const n = jobView?.steps ?? 0;
  if (ev.type === "waiting") { jobWaiting = true; endLine(`Waiting for you · ${n} step${n === 1 ? "" : "s"} · ${took}`); }
  else if (ev.type === "done") { jobWaiting = false; endLine(`Done in ${n} step${n === 1 ? "" : "s"} · ${took}`); }
  else if (ev.type === "stopped") { jobWaiting = false; endLine(`Stopped · ${ev.why}`); }
  else if (ev.type === "error") {
    jobWaiting = false;
    // 402 without limit: working the computer needs Student or Pro (the box); with limit: out of tokens or minutes.
    if (ev.status === 402 && !ev.limit) { $("upgrade").hidden = false; }
    add("err", ev.limit ? errHtml({ message: ev.text, limit: ev.limit, upgrade: ev.upgrade }) : esc(ev.text));
  }
  jobView = null;
  setMode(mode);
  $("text").focus();
}
function endLine(t) { if (!jobView) return; const p = document.createElement("div"); p.className = "end"; p.textContent = t; jobView.el.appendChild(p); scroll(); }

start();

// ---------- the account menu (👤), the same as on the website, in VS Code and in Chrome ----------
const LANGS = ["auto", "English", "Nigerian Pidgin", "Yoruba", "Igbo", "Hausa", "French"];
function replyLang() { const v = localStorage.getItem("cfx.reply") || "auto"; return LANGS.includes(v) ? v : "auto"; }
let acct = null, acctView = "";
const amenu = $("acctMenu");
const whenIs = (iso) => { const d = new Date(iso), days = Math.round((d - Date.now()) / 86400000); const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); return days <= 0 ? "today " + t : days === 1 ? "tomorrow " + t : d.toLocaleDateString([], { weekday: "short" }); };
const mi = (act, label, extra = "") => `<button class="mi" role="menuitem" data-act="${esc(act)}"><span>${esc(label)}</span><span class="muted">${esc(extra)}</span></button>`;
const page = (tab) => "https://royalmancloud.com/account/codefix" + (tab ? "?tab=" + tab : "");
function drawAcct() {
  if (!acct) { amenu.innerHTML = '<div class="mh muted">Loading…</div>'; return; }
  const a = acct, u = a.usage || {}, pct = u.daily ? Math.min(100, Math.round((u.used / u.daily) * 100)) : null, lang = replyLang();
  if (acctView === "apps") amenu.innerHTML = mi("back", "‹ Back") + mi("url:" + a.links.apps.vscode, "VS Code extension", "↗") + mi("url:" + a.links.apps.chrome, "Chrome extension", "↗") + mi("url:" + a.links.apps.web, "CodeFix on the website", "↗");
  else if (acctView === "lang") amenu.innerHTML = mi("back", "‹ Back") + LANGS.map((l) => mi("lang:" + l, l === "auto" ? "Same as I write" : l, lang === l ? "✓" : "")).join("");
  else if (acctView === "feedback") amenu.innerHTML = `<div class="mh"><b>Send feedback</b><span class="muted small">The Royalman team reads every message. Don't include passwords or keys.</span></div>
    <div class="fb"><select id="fbKind"><option value="idea">💡 Idea</option><option value="problem">🐞 Problem</option><option value="praise">🎉 Praise</option></select>
    <textarea id="fbText" maxlength="2000" rows="4" placeholder="What should we know?"></textarea>
    <div class="row"><span class="grow"></span><button class="ghost sm" data-act="back">Back</button><button class="primary sm" data-act="sendFb">Send</button></div></div>`;
  else amenu.innerHTML = `<div class="mh"><b>${esc(a.email)}</b><span class="muted small">${esc(a.plan.name)}${a.plan.paidUntil ? " · until " + new Date(a.plan.paidUntil).toLocaleDateString() : ""}</span></div><div class="sep"></div>`
    + mi("url:" + page("plans"), "Usage", pct == null ? "no daily limit" : `${pct}% · resets ${whenIs(u.resetsAt)}`)
    + (u.week ? `<div class="mh muted small" style="padding-top:0">This week: ${Math.min(100, Math.round((u.week.used / u.week.limit) * 100))}% · resets ${whenIs(u.week.resetsAt)}</div>` : "")
    + mi("view:lang", "Language", lang === "auto" ? "same as you write" : lang)
    + mi("url:" + page("memory"), "Memory", "↗")
    + mi("url:" + a.links.help, "Get help", "↗")
    + mi("view:feedback", "Send feedback")
    + '<div class="sep"></div>'
    + (a.plan.id === "pro" && !a.plan.guest ? "" : mi("url:" + page("plans"), "Upgrade plan", "↗"))
    + mi("view:apps", "Get apps and extensions", "›")
    + (a.guestPasses.canShare ? mi("guest", "Share a guest pass", a.guestPasses.left + " left · copies the link") : mi("url:" + page("guests"), "Share guest passes", "↗"))
    + mi("url:" + page("vscode"), "Get API keys", "↗")
    + '<div class="sep"></div>' + mi("signOut", "Log out");
}
function closeAcct() { amenu.hidden = true; acctView = ""; }
async function loadAcct() { try { acct = await api("GET", "/api/codefix/v1/account"); } catch (e) { if (!acct) amenu.innerHTML = `<div class="mh">${esc(e.message)}</div>`; return; } if (!amenu.hidden && acctView !== "feedback") drawAcct(); }
$("acctBtn").onclick = (e) => { e.stopPropagation(); if (!amenu.hidden) return closeAcct(); amenu.hidden = false; acctView = ""; drawAcct(); loadAcct(); };
document.addEventListener("click", (e) => { if (!amenu.hidden && !amenu.contains(e.target)) closeAcct(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !amenu.hidden) closeAcct(); });
amenu.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  e.stopPropagation();
  const act = b.dataset.act;
  if (act === "back") { acctView = ""; return drawAcct(); }
  if (act.startsWith("view:")) { acctView = act.slice(5); drawAcct(); return $("fbText")?.focus(); }
  if (act.startsWith("lang:")) { localStorage.setItem("cfx.reply", act.slice(5)); acctView = ""; return drawAcct(); }
  if (act.startsWith("url:")) { closeAcct(); return cf.open(act.slice(4)); }
  if (act === "signOut") { closeAcct(); if (!confirm("Sign out of CodeFix on this computer?")) return; await cf.signOut(); acct = null; return showSignIn(); }
  if (act === "guest") {
    closeAcct();
    try { const p = await api("POST", "/api/codefix/v1/guest-passes"); await navigator.clipboard.writeText(p.url).catch(() => {}); add("cf", `<p>Guest pass link copied: <code>${esc(p.url)}</code><br>Send it to a friend — they get CodeFix Pro free for ${p.days} days.</p>`); loadAcct(); }
    catch (x) { add("err", esc(x.message)); }
    return;
  }
  if (act === "sendFb") {
    const t = ($("fbText").value || "").trim(); if (t.length < 3) return $("fbText").focus();
    b.disabled = true; b.textContent = "Sending…";
    try { await api("POST", "/api/codefix/v1/feedback", { message: t, kind: $("fbKind").value, source: "windows" }); closeAcct(); add("cf", "<p>Thanks — your feedback was sent to the Royalman team.</p>"); }
    catch (x) { b.disabled = false; b.textContent = "Send"; add("err", esc(x.message)); }
  }
});

// ---------- a newer CodeFix for Windows: a bar at the top with the download (checked when the app opens) ----------
(async () => {
  const u = await cf.updateCheck().catch(() => null); if (!u) return;
  if (localStorage.getItem("cfx.skipUpdate") === u.version) return;
  $("updateText").textContent = `CodeFix ${u.version} is out. Download it, close this window and run the installer (your sign-in stays).`;
  $("updateBar").hidden = false;
  $("updateBtn").onclick = () => cf.open(u.url);
  $("updateLater").onclick = () => { localStorage.setItem("cfx.skipUpdate", u.version); $("updateBar").hidden = true; };
})();

// 🔊 Read answers aloud (saved on this computer). Only the computer's own voice: nothing is sent anywhere and it costs nothing.
const spoken = new Map();
let readAloud = localStorage.getItem("cfx.readAloud") === "1";
const sayLang = () => { const l = replyLang(); return l === "auto" ? "English" : l; };
const showRead = () => $("readAloud").setAttribute("aria-pressed", String(readAloud));
showRead();
$("readAloud").onclick = () => {
  if (!window.CodefixVoice?.available()) return add("muted", "🔊 This computer has no voice for reading aloud.");
  readAloud = !readAloud; showRead(); localStorage.setItem("cfx.readAloud", readAloud ? "1" : "0");
  if (!readAloud) CodefixVoice.stop(); else CodefixVoice.say("I'll read my answers aloud.", { lang: sayLang() });
};
