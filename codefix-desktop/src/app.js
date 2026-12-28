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
  if (!r.ok) { if (r.status === 401) showSignIn("Please sign in again."); throw Object.assign(new Error(r.error), { status: r.status }); }
  return r.data;
}
function add(cls, html) { $("hello")?.remove(); const d = document.createElement("div"); d.className = "msg " + cls; d.innerHTML = html; $("log").appendChild(d); $("log").scrollTop = $("log").scrollHeight; return d; }
const scroll = () => { $("log").scrollTop = $("log").scrollHeight; };

// ---------- signing in ----------
function showSignIn(note = "") { $("signin").hidden = false; $("chat").hidden = true; $("outBtn").hidden = true; $("newBtn").hidden = true; $("left").textContent = ""; $("signinNote").textContent = note; }
async function start() {
  if (!(await cf.signed())) return showSignIn();
  $("signin").hidden = true; $("chat").hidden = false; $("outBtn").hidden = false; $("newBtn").hidden = false;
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
$("outBtn").onclick = async () => { if (!confirm("Sign out of CodeFix on this computer?")) return; await cf.signOut(); showSignIn(); };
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
    const r = await api("POST", "/api/codefix/v1/fix", { mode: "fix", question: t, features: ["question", "tasks", "recommend"], chatId: chatId ?? undefined });
    chatId = r.chatId;
    wait.remove();
    render(r.answer, Date.now() - at);
    if (r.usage) showLeft(r.usage); else api("GET", "/api/codefix/v1/me").then((m) => { me = m; showLeft(m.usage); }).catch(() => {});
  } catch (e) { wait.remove(); add("err", esc(e.message)); }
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
  add("cf", h);
}
$("log").addEventListener("click", async (e) => {
  const c = e.target.closest("[data-copy]");
  if (c) { await navigator.clipboard.writeText(files.get(c.dataset.copy)?.code ?? ""); c.textContent = "Copied ✓"; return; }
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
  if (!(await cf.start(pendingGoal))) { busy = false; $("stopBtn").hidden = true; add("err", "A job is already running."); }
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
    if (ev.status === 402) { $("upgrade").hidden = false; }
    add("err", esc(ev.text));
  }
  jobView = null;
  setMode(mode);
  $("text").focus();
}
function endLine(t) { if (!jobView) return; const p = document.createElement("div"); p.className = "end"; p.textContent = t; jobView.el.appendChild(p); scroll(); }

start();
