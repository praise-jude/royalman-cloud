// Royalman CodeFix side panel: a chat with CodeFix. Code can be pasted, added as files, or sent from any page with a right-click.
// Buttons work on the website open in the tab, only when pressed: read the page, point at one part, phone view, speed,
// several pages of the site, or the Website Doctor check. Functions that run inside the page are in page-tools.js.
const SERVER = "https://royalmancloud.com";
const MAX_FILE = 200_000;
const $ = (id) => document.getElementById(id);
const log = $("log");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (s) => esc(s).replace(/```[\w+-]*\n?([\s\S]*?)```/g, (_m, c) => "<pre>" + c + "</pre>").replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
const clock = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return t < 60 ? t + "s" : Math.floor(t / 60) + "m " + String(t % 60).padStart(2, "0") + "s"; };
const sure = { high: "✓ I'm confident in this fix", medium: "Fairly confident — give it a quick test", low: "Not fully sure — test it carefully" };
const TOOLS = ["read", "pick", "phone", "speed", "whole", "site", "act"];
const ADD_CSS = "When the change is only styling, answer with a new file named codefix.css holding just the CSS to add, so it can be tried on the page.";

let account = null, askedToRead = false, key = null, chatId = null, chatMode = "fix", siteDomain = null, busy = false, attached = [], fixes = new Map(), fileMax = 3, charsMax = 12_000, page = null, picked = null;

async function api(method, route, body) {
  const res = await fetch(SERVER + route, { method, headers: { authorization: `Bearer ${key}`, "x-codefix-client": "chrome", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined })
    .catch(() => { throw new Error("can't reach CodeFix — check your internet"); });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.error || `CodeFix answered ${res.status}`), { status: res.status, limit: j.limit, upgrade: j.upgrade });
  return j;
}
// An error for the chat. Out of tokens, repairs or session minutes (402 with limit): when it comes back, plus the plans.
const errHtml = (e) => e.limit
  ? "⛔ " + esc(e.message.charAt(0).toUpperCase() + e.message.slice(1)) + "." + (e.upgrade !== false ? ' <br><a href="#" data-plans><b>Upgrade to CodeFix Student or Pro</b></a> to keep going now.' : "")
  : esc(e.message);
document.addEventListener("click", (ev) => {
  if (!ev.target.closest?.("[data-plans]")) return;
  ev.preventDefault();
  chrome.tabs.create({ url: `${SERVER}/account/codefix?tab=plans` });
});

function add(cls, inner) { $("hello")?.remove(); const d = document.createElement("div"); d.className = "msg " + cls; d.innerHTML = inner; log.appendChild(d); log.scrollTop = log.scrollHeight; return d; }
const showLeft = (left, daily) => { if (daily != null) $("left").textContent = `${left} of ${daily} left today`; };

async function showAuth(note = "") {
  ({ key } = await chrome.storage.local.get("key"));
  if (!key) { showPage(null); $("signin").hidden = false; $("chat").hidden = true; $("bar").hidden = true; $("signinNote").textContent = note; return; }
  $("signin").hidden = true; $("chat").hidden = false; $("bar").hidden = false;
  try { const me = await api("GET", "/api/codefix/v1/me"); account = me; fileMax = me.files ?? 3; charsMax = me.chars ?? 12_000; showLeft(Math.max(0, me.daily - me.used), me.daily); }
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

// The language CodeFix answers in (kept on this computer).
chrome.storage.local.get("reply").then(({ reply }) => { if (reply) $("reply").value = reply; });
$("reply").onchange = () => { chrome.storage.local.set({ reply: $("reply").value }); $("setReply").value = $("reply").value; };
$("mode").addEventListener("change", () => { $("kind").hidden = $("mode").value !== "design"; });

// ---------- files and the picked part of the page ----------
function chips() {
  $("chips").innerHTML = (picked ? `<span class="chip" title="${esc(picked.selector)}">🎯 ${esc(picked.label)}<button data-unpick title="Forget this part">×</button></span>` : "")
    + attached.map((f, i) => `<span class="chip">📎 ${esc(f.name)}<button data-i="${i}" title="Remove">×</button></span>`).join("");
}
$("chips").onclick = (e) => {
  if (e.target.closest("button[data-unpick]")) { picked = null; return chips(); }
  const b = e.target.closest("button[data-i]"); if (b) { attached.splice(Number(b.dataset.i), 1); chips(); }
};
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
// While CodeFix works: a word that changes every few seconds and the time; each real step gets its own line (● Read index.html).
const VERBS = ["Thinking", "Reading", "Hatching", "Stewing", "Ideating", "Pondering", "Untangling", "Tinkering", "Brewing", "Puzzling", "Cooking", "Polishing", "Noodling", "Crafting"];
let timer = null, startedAt = 0, thinking = null;
function working(on, what = "") {
  busy = on; $("send").disabled = on; $("send").classList.toggle("busy", on); for (const t of TOOLS) $(t).disabled = on;
  clearInterval(timer); thinking?.remove(); thinking = null;
  if (on) {
    startedAt = Date.now();
    let k = Math.floor(Math.random() * VERBS.length);
    thinking = add("working", `<span class="dots3" aria-hidden="true"><i></i><i></i><i></i></span> <b class="verb">${esc(what || VERBS[k])}…</b> <span class="secs">0s</span><span class="muted">· thinking</span>`);
    timer = setInterval(() => {
      if (!thinking) return;
      const t = Date.now() - startedAt;
      thinking.querySelector(".secs").textContent = clock(t);
      if (Math.round(t / 1000) % 3 === 0) thinking.querySelector(".verb").textContent = VERBS[++k % VERBS.length] + "…";
    }, 1000);
  }
}
const step = (text, ok = true) => { const d = add("step" + (ok ? "" : " bad"), esc(text)); if (thinking) log.appendChild(thinking); return d; };
// Each job CodeFix does in the page or in Chrome is a card, like Claude Code's: where, what, Running → Done / Problems found /
// Failed, the time it took, what it found and (Show output) the details. `since` backdates the start of jobs already done.
const hhmm = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function card(title, { where = "Page", cmd = "", since = Date.now() } = {}) {
  // One row on the timeline, like Claude Code's: ● Page  Read the page ……… 12 lines ›   (the result underneath).
  const d = add("run", `<div class="runhead" title="${esc(cmd)}"><span class="dot"></span><span class="where">${esc(where)}</span><b>${esc(title)}</b><span class="grow"></span>`
    + `<a href="#" class="showout" hidden></a><span class="badge">Running…</span></div><div class="runnote" hidden></div><pre class="runout" hidden></pre>`);
  d.dataset.state = "running";
  if (thinking) log.appendChild(thinking);
  const out = (text) => {
    if (!text) return;
    const full = (cmd ? `${cmd}\n\n` : "") + text, n = full.split("\n").length;
    d.querySelector(".runout").textContent = full;
    const a = d.querySelector(".showout"); a.hidden = false; a.textContent = `${n} line${n === 1 ? "" : "s"} ›`;
  };
  const end = (state, note, details) => {
    if (d.dataset.state !== "running") return;
    d.dataset.state = state;
    const took = clock(Math.max(1000, Date.now() - since));
    d.querySelector(".badge").textContent = { done: "Finished", warn: "Problems found", failed: "Failed" }[state];
    d.querySelector(".runhead").title = `${cmd ? cmd + " · " : ""}${state === "failed" ? "failed after" : "took"} ${took} · started ${hhmm(since)}`;
    if (note) { const n = d.querySelector(".runnote"); n.textContent = note; n.hidden = false; }
    out(details);
    if (!d.querySelector(".showout").hidden && state === "done") d.querySelector(".badge").hidden = true; // "12 lines ›" says it
  };
  return { el: d, out, done: (n, x) => end("done", n, x), warn: (n, x) => end("warn", n, x), fail: (n, x) => end("failed", n, x), drop: () => d.remove() };
}
// A grey line on the timeline: what CodeFix is doing, in its own words ("Opening your profile.").
const say = (text) => { const d = add("say", esc(text)); if (thinking) log.appendChild(thinking); return d; };

// Plan first (like VS Code 0.8.0): a big job comes back as a plan with "Yes, build it". On unless switched off in settings.
let planFirst = true;
chrome.storage.local.get("planFirst").then((o) => { planFirst = o.planFirst !== false; $("setPlanFirst").checked = planFirst; });
$("setPlanFirst").onchange = () => { planFirst = $("setPlanFirst").checked; chrome.storage.local.set({ planFirst }); };
const LOOKED = "(CodeFix looked: ";
async function ask(body, label, shown, opts = {}) {
  if (!key) return showAuth();
  if (!opts.silent) add("me", (label ? `<span class="tag">${esc(label)}</span>` : "") + esc(shown));
  working(true);
  let again = null;
  // CodeFix can look around the website of the page it's working on (its own scripts, styles and links), not in a site check.
  const canLook = !!page && body.mode !== "site";
  try {
    const r = await api("POST", "/api/codefix/v1/fix", { ...body, features: ["tasks", "recommend", "question", ...(planFirst ? ["planFirst"] : []), ...(canLook ? ["look"] : [])], reply: $("reply").value, ...(body.mode === "design" && $("kind").value ? { kind: $("kind").value } : {}), chatId: chatId ?? undefined });
    chatId = r.chatId; lastAt = r.at;
    for (const q of r.answer.searched ?? []) step(`Searched Google: ${q.q}${q.n ? "" : " (nothing found)"}`, !!q.n);
    step(`Thought for ${clock(Math.max(1000, Date.now() - startedAt))}`);
    render(r.answer, r.at);
    voiceAfter(r.answer);
    // It asked to look around the website first: look (in the page, same website only), then ask again by itself, 4 times at most.
    if (canLook && r.answer.look?.length && !r.answer.files?.length && (opts.round ?? 0) < 4) {
      let seen = null;
      try { seen = await inPage(page.tabId, siteLook, [r.answer.look.slice(0, 6)], "ISOLATED"); } catch (e) { step("Couldn't look around this website: " + e.message, false); }
      if (seen) {
        for (const x of seen.steps) step(`${x.what}${x.miss ? "" : x.n ? ` · ${x.n} ${/^Read/.test(x.what) ? "lines" : "found"}` : " · nothing found"}`, !x.miss);
        const looked = ((opts.looked ? opts.looked + "\n\n" : "") + seen.text).slice(-70000);
        again = [{ mode: body.mode === "site" ? "fix" : body.mode, question: (LOOKED + seen.steps.map((x) => x.what).join(" · ") + ")").slice(0, 4000), looked }, null, "", { silent: true, round: (opts.round ?? 0) + 1, looked }];
      }
    }
    // It answered an action with words ("I don't have access…"): offer to do it in the browser instead.
    const said = `${r.answer.problem ?? ""} ${r.answer.fix ?? ""}`;
    if (body.mode !== "site" && shown && ACTION_RE.test(shown) && (SITE_WORDS_RE.test(shown) || NO_ACCESS_RE.test(said)))
      add("cf", `<button class="tool act" data-agent="${esc(shown)}">🧭 Do it for me in the browser</button>`);
    showLeft(Math.max(0, r.daily - r.used), r.daily);
  } catch (e) {
    if (e.status === 401) { await chrome.storage.local.remove("key"); return showAuth("Please sign in again."); }
    add("err", errHtml(e));
    if (talking) setTimeout(() => voiceAfter({ problem: `Sorry, that didn't work. ${e.message}` }), 0);
  } finally { working(false); }
  if (again) return ask(...again);
}

const fileName = (f) => (f.path === "snippet" ? "fixed-code.txt" : f.path);
let lastAt = null;
function render(a, at = null, worked = false) {
  let h = "";
  const talk = !a.fix && !a.files?.length && !a.steps && !a.test; // conversation: just the words, like a friend would say them
  if (a.problem) h += (talk ? "" : `<h4>${chatMode === "site" ? "What's wrong" : "The problem"}</h4>`) + `<p>${fmt(a.problem)}</p>`;
  // A big job's checklist, like Claude Code's: what's done (✓) and what's still to do, with how far it has come.
  if (a.tasks?.length) { const n = a.tasks.filter((t) => t.done).length;
    h += `<div class="tasks"><div class="row"><b>Tasks</b><span class="grow"></span><span class="muted">${n} of ${a.tasks.length} done</span></div><div class="bar"><i style="width:${Math.round((n / a.tasks.length) * 100)}%"></i></div>`
      + a.tasks.map((t) => `<div class="task${t.done ? " done" : ""}"><span class="ck">${t.done ? "✓" : "○"}</span><span class="tx">${esc(t.text)}</span></div>`).join("") + "</div>"; }
  if (a.plan?.length) h += `<div class="recommend"><b>The plan</b>${a.plan.map((p, k) => `<div class="rec"><span>${k + 1}. <b>${esc(p.path)}</b>${p.what ? " — " + esc(p.what) : ""}</span></div>`).join("")}</div>`;
  if (a.fix) h += `<h4>The fix</h4><p>${fmt(a.fix)}</p>`;
  if (a.steps) h += `<h4>Steps</h4><p>${fmt(a.steps)}</p>`;
  if (a.need?.length && !a.files?.length) h += `<p>CodeFix needs to see: <b>${a.need.map(esc).join(", ")}</b>. Press 📎 to add ${a.need.length > 1 ? "them" : "it"}, then Send.</p>`;
  const files = a.files ?? [];
  if (files.length > 1) { const id = `zip-${Date.now()}`; fixes.set(id, { zip: files, notes: a }); h += `<button class="zipall" data-do="zip" data-id="${id}">⬇ Download all ${files.length} fixed files (.zip)</button>`; }
  for (const [i, f] of files.entries()) {
    const id = `${chatId}-${Date.now()}-${i}`; fixes.set(id, f);
    const tryable = page && (/\.css$/i.test(f.path) || f.path === page.path || (page.selector && f.path === "picked-element.html"));
    h += `<div class="file"><b>📄 ${esc(f.path === "snippet" ? "Your code, fixed" : f.path)}</b><div class="row">${tryable ? `<button data-do="try" data-id="${id}">▶ Try it on the page</button>` : ""}<button ${tryable ? 'class="ghost" ' : ""}data-do="copy" data-id="${id}">Copy fixed code</button><button class="ghost" data-do="download" data-id="${id}">Download</button></div>`
      + `<details><summary class="muted">See the fixed code</summary><pre>${esc(f.code)}</pre></details></div>`;
  }
  if (a.recommend?.length) h += `<div class="recommend"><b>CodeFix recommends</b>${a.recommend.map((x) => `<div class="rec"><span>${esc(x)}</span><button class="ghost sm" data-dothis="${esc(x)}">Do this</button></div>`).join("")}</div>`;
  if (a.question?.text) h += `<div class="recommend"><b>${esc(a.question.text)}</b>${a.question.options?.length ? `<div class="row">${a.question.options.map((o, k) => `<button class="${k ? "ghost " : ""}sm" data-reply="${esc(o)}">${esc(o)}</button>`).join("")}</div>` : `<div class="muted">Answer below.</div>`}</div>`;
  if (a.test) h += `<h4>How to test it</h4><p>${fmt(a.test)}</p>`;
  if (a.lesson) h += `<h4>Lesson</h4><p>${fmt(a.lesson)}</p>`;
  if (a.sources?.length) h += `<h4>Sources</h4><p>${a.sources.filter((x) => /^https?:\/\//.test(x.url)).map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a> <span class="muted">${esc(new URL(x.url).hostname)}</span>`).join("<br>")}</p>`;
  if (a.remember?.length) h += `<div class="sure">🧠 Remembered for next time: ${esc(a.remember.join(" · "))}</div>`;
  if (a.confidence && a.files?.length) h += `<div class="sure">${sure[a.confidence]}${a.why ? " · " + fmt(a.why) : ""}</div>`;
  // "It worked" teaches CodeFix (privately, and as a shared lesson unless sharing is switched off on the website).
  if (at != null && chatId && (a.fix || a.files?.length || a.steps)) h += worked ? `<div class="sure">✓ You said this worked — thank you</div>`
    : `<div class="row"><button class="ghost sm" data-worked="${at}" data-chat="${esc(chatId)}">👍 It worked</button></div>`;
  // 🔊 Listen: the answer read aloud by the computer's own voice (voice.js).
  const said = window.CodefixVoice?.available() ? CodefixVoice.speakable(a) : "";
  if (said) { const sid = `say-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`; spoken.set(sid, said); h += `<div class="row"><button class="ghost sm" data-say="${sid}">🔊 Listen</button></div>`; }
  add("ai", h);
}
function save(blob, name) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// Every fixed file in one .zip, folders kept, with CODEFIX-NOTES.txt saying what was changed and how to test it.
function zipAll({ zip, notes }) {
  const text = [["THE PROBLEM", notes.problem], ["THE FIX", notes.fix], ["STEPS", notes.steps], ["HOW TO TEST IT", notes.test]].filter(([, t]) => t).map(([h, t]) => `${h}\n${t}`).join("\n\n");
  const where = page?.url ? `Fixed by Royalman CodeFix for ${page.url}\n\n` : "Fixed by Royalman CodeFix\n\n";
  let host = "code"; try { host = new URL(page?.url).hostname.replace(/^www\./, ""); } catch {}
  save(makeZip([...zip.map((f) => ({ name: fileName(f), text: f.code })), { name: "CODEFIX-NOTES.txt", text: where + text + "\n" }]), `codefix-${host}-${new Date().toISOString().slice(0, 10)}.zip`);
}
log.addEventListener("click", async (e) => {
  const sp = e.target.closest("button[data-say]");
  if (sp) {
    if (sp.dataset.on) { CodefixVoice.stop(); return; }
    for (const b of log.querySelectorAll("button[data-say][data-on]")) { delete b.dataset.on; b.textContent = "🔊 Listen"; }
    sp.dataset.on = "1"; sp.textContent = "■ Stop";
    CodefixVoice.say(spoken.get(sp.dataset.say) ?? "", { lang: $("reply").value, onend: () => { delete sp.dataset.on; sp.textContent = "🔊 Listen"; } });
    return;
  }
  const rp = e.target.closest("button[data-reply]");
  if (rp) { if (busy) return; rp.closest(".row").querySelectorAll("button").forEach((b) => (b.disabled = true)); $("text").value = rp.dataset.reply; return sendTyped(); }
  const dt = e.target.closest("button[data-dothis]");
  if (dt) { if (busy) return; $("text").value = `Please do this: ${dt.dataset.dothis}`; return sendTyped(); }
  const ag = e.target.closest("button[data-agent]");
  if (ag) { if (busy || agent?.running) return; ag.disabled = true; return startAgent(ag.dataset.agent); }
  const so = e.target.closest("a.showout");
  if (so) { e.preventDefault(); const pre = so.closest(".msg").querySelector(".runout"); pre.hidden = !pre.hidden; so.textContent = so.textContent.replace(/[›⌄]$/, pre.hidden ? "›" : "⌄"); return; }
  const w = e.target.closest("button[data-worked]");
  if (w) {
    w.disabled = true;
    try { const r = await api("POST", `/api/codefix/v1/chats/${w.dataset.chat}/worked`, { at: Number(w.dataset.worked) }); w.outerHTML = `<span class="sure">✓ Thanks! ${r.shared ? "CodeFix learned from this fix." : "CodeFix will remember this fix for you."}</span>`; }
    catch (x) { w.disabled = false; add("err", esc(x.message)); }
    return;
  }
  const img = e.target.closest("img.shot"); if (img) return chrome.tabs.create({ url: img.src }).catch(() => {});
  const b = e.target.closest("button[data-do]"); if (!b) return;
  const f = fixes.get(b.dataset.id); if (!f) return;
  if (b.dataset.do === "zip") { zipAll(f); b.textContent = "✓ Saved to your Downloads"; return; }
  if (b.dataset.do === "try") return tryOnPage(f, b);
  if (b.dataset.do === "copy") { await navigator.clipboard.writeText(f.code); b.textContent = "Copied ✓"; }
  if (b.dataset.do === "download") save(new Blob([f.code], { type: "text/plain" }), fileName(f).split("/").pop());
});

async function sendTyped() {
  window.CodefixVoice?.stop();
  if (agent?.running) { agent.stop = true; return; } // the send button is Stop while CodeFix works the page
  if (busy) return;
  const text = $("text").value.trim();
  // CodeFix asked something while working the page: the answer carries the same job on.
  if (agent?.asked && text) { $("text").value = ""; add("me", esc(text)); agent.steps.push({ did: "Asked the customer", result: `They answered: ${text.slice(0, 300)}` }); agent.asked = false; return runAgent(); }
  if (text && (agentNext || (!attached.length && !picked && !looksLikeCode(text) && wantsAgent(text) && !parseBrowserCommands(text)))) { agentNext = false; $("text").value = ""; return startAgent(text); }
  // Browser jobs in plain words ("mute this tab", "open facebook then search for hosting") are done straight away, free.
  const acts = !attached.length && !picked ? parseBrowserCommands(text) : null;
  if (acts) {
    $("text").value = "";
    add("me", esc(text));
    busy = true;
    try {
      await runBrowserActions(acts, { pageAccess, onStep: (title) => card(title, { where: "Chrome" }) });
    } finally { busy = false; }
    return;
  }
  if (picked) return askPicked(text);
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
    if (!typed) return add("err", "Open the website in this tab, or type its address in the box (like mybusiness.com.ng), then press 🌐 Check site.");
    domain = typed[1].toLowerCase(); q = "";
  }
  newChat(); chatMode = "site"; siteDomain = domain;
  q = q || "Check this website for problems and tell me how to fix them.";
  $("text").value = "";
  ask({ mode: "site", domain, question: q }, `🌐 ${domain}`, q);
}
$("site").onclick = async () => { if (busy) return; const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); checkSite(tab?.url ?? ""); };

function newChat() { chatId = null; chatMode = "fix"; siteDomain = null; page = null; picked = null; fixes.clear(); log.innerHTML = ""; chips(); }

// ---------- CodeFix works the browser (like Claude in Chrome) ----------
// The customer says what to do; CodeFix reads the page, the AI picks one step, the panel does it (each step a card),
// reads the page again, and so on until the AI says it's done or asks something. Each website is allowed first; it never
// types passwords or pays, sends or deletes without asking; Stop (in the panel or on the page) ends it at once.
const TASK_RE = /^(?:please\s+|pls\s+|kindly\s+|can you\s+|could you\s+|help me\s+)*(?:take me|go to|go back to|navigate|find (?:me|the|my)|click|press|tap|fill|sign ?up|register|log ?in|sign ?in|book|order|buy|look up|show me|set up|setup|turn (?:on|off)|subscribe|check out|apply|change my|update my|open my|open the)\b/i;
// Verbs that could be coding ("create a login page") start the browser agent only when the words name a website or
// something done on one ("create a repository on GitHub", "schedule a meeting", "send an email to Ada").
const SITE_TASK_RE = /^(?:please\s+|pls\s+|kindly\s+|can you\s+|could you\s+|help me\s+|i want (?:you )?to\s+|go ahead and\s+)*(?:create|make|add|new|start|schedule|send|reply|invite|post|share|upload|delete|remove|star|fork|follow|join|accept|rename|edit|write|search|download)\b/i;
const SITE_WORDS_RE = /\b(?:on|in|at|to|into|from)\s+(?:this|the|my)\s+(?:page|site|website|tab|account|profile|dashboard)\b|\b(?:on|in|at)\s+(?:github|gitlab|gmail|google|facebook|instagram|twitter|x\.com|linkedin|youtube|whatsapp|slack|notion|trello|jira|canva|figma|vercel|netlify|cloudflare|stripe|paystack|shopify|wordpress|calendar|zoom|meet|teams)\b|\b(?:repo|repository|pull request|issue on|meeting|calendar|invite|inbox|email to|e-mail to|reply to|tweet|post on)\b/i;
const wantsAgent = (t) => TASK_RE.test(t) || (SITE_TASK_RE.test(t) && SITE_WORDS_RE.test(t));
// An action CodeFix answered with words: the answer gets a "Do it for me in the browser" button.
const ACTION_RE = new RegExp(TASK_RE.source.replace(/\)\\b\/?$/, "") + "|create|make|add|schedule|send|reply|invite|post|upload|delete|star|fork|search)\\b", "i");
const NO_ACCESS_RE = /\b(?:don['’]?t|do not|can['’]?t|cannot|unable to)\s+(?:have\s+)?(?:direct\s+)?(?:access|see|reach|check|click|open|log ?in|do that|do this)\b/i;
const MAX_STEPS = 25;
let agent = null, agentNext = false;
chrome.runtime.onMessage.addListener((m) => { if (m?.type === "codefix-agent-stop" && agent?.running) agent.stop = true; });
$("act").onclick = () => {
  if (busy) return;
  const t = $("text").value.trim();
  if (t) { $("text").value = ""; return startAgent(t); }
  agentNext = true;
  $("text").placeholder = "What should CodeFix do in the browser? (like: take me to my profile, or fill this form with my business details)";
  $("text").focus();
};
// Websites CodeFix may work on: for this time (until Chrome closes) or always (kept, listed in Extension settings).
const agentSites = async () => [...((await chrome.storage.session.get("agentSites")).agentSites ?? []), ...((await chrome.storage.local.get("agentAlways")).agentAlways ?? [])];
async function paintAgentSites() {
  const { agentAlways = [] } = await chrome.storage.local.get("agentAlways");
  const { agentSites: now = [] } = await chrome.storage.session.get("agentSites");
  const list = [...agentAlways.map((h) => [h, "always"]), ...now.filter((h) => !agentAlways.includes(h)).map((h) => [h, "until Chrome closes"])];
  $("agentList").innerHTML = list.length ? list.map(([h, w]) => `<div class="line"><span><b>${esc(h)}</b> <span class="muted">${w}</span></span><button class="ghost sm" data-unsite="${esc(h)}">Remove</button></div>`).join("")
    : `<p class="muted">None yet. CodeFix asks the first time it works on a website.</p>`;
}
$("agentList").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-unsite]"); if (!b) return;
  const h = b.dataset.unsite;
  const { agentAlways = [] } = await chrome.storage.local.get("agentAlways");
  const { agentSites: now = [] } = await chrome.storage.session.get("agentSites");
  await chrome.storage.local.set({ agentAlways: agentAlways.filter((x) => x !== h) });
  await chrome.storage.session.set({ agentSites: now.filter((x) => x !== h) });
  paintAgentSites();
});
// "May CodeFix use this website?" asked in the chat, once per website while Chrome is open.
function allowSite(host) {
  return new Promise((done) => {
    const d = add("agentask", `<p>🧭 May CodeFix click and type on <b>${esc(host)}</b> for you? You watch every step, it asks before paying, sending or deleting anything, it never types passwords, and you can press <b>Stop</b> any time.</p><div class="row"><button data-a="yes">Allow this time</button><button class="ghost" data-a="always">Always allow on ${esc(host)}</button><button class="ghost" data-a="no">Not now</button></div>`);
    d.addEventListener("click", async (e) => {
      const b = e.target.closest("button[data-a]"); if (!b) return;
      const ok = b.dataset.a !== "no", always = b.dataset.a === "always";
      d.innerHTML = `<p class="muted">${!ok ? "OK, CodeFix won't touch this website." : always ? `✓ CodeFix may always use ${esc(host)} (remove it any time in ⋯ → Extension settings).` : `✓ CodeFix may use ${esc(host)} until Chrome closes.`}</p>`;
      if (always) { const { agentAlways = [] } = await chrome.storage.local.get("agentAlways"); await chrome.storage.local.set({ agentAlways: [...new Set([...agentAlways, host])] }); }
      else if (ok) { const { agentSites: now = [] } = await chrome.storage.session.get("agentSites"); await chrome.storage.session.set({ agentSites: [...new Set([...now, host])] }); }
      done(ok);
    });
  });
}
async function startAgent(goal, again = false) {
  if (!key) return showAuth();
  if (!again) add("me", `<span class="tag">🧭 Do it for me</span>${esc(goal)}`);
  $("text").placeholder = "Paste code or the error, or say what's wrong (Enter to send, Shift+Enter for a new line)";
  const tab = await openSite(() => startAgent(goal, true)); if (!tab) return;
  agent = { goal, steps: [], tabId: tab.id, running: false, stop: false, asked: false };
  runAgent();
}
const settleTab = (tabId, ms = 15000) => new Promise((res) => {
  let t = null;
  const end = () => { clearTimeout(t); chrome.tabs.onUpdated.removeListener(on); setTimeout(res, 500); };
  function on(id, info) { if (id === tabId && info.status === "complete") end(); }
  t = setTimeout(end, ms);
  chrome.tabs.onUpdated.addListener(on);
  chrome.tabs.get(tabId).then((x) => { if (x?.status === "complete") setTimeout(() => { if (t) end(); }, 900); }).catch(end);
});
const actionTitle = (a, els) => {
  const el = els.find((e) => e.id === a.id), what = el ? `“${(el.label || el.kind).slice(0, 50)}”` : "";
  if (a.do === "fill") return `Fill in ${a.fields?.length ?? 0} field${a.fields?.length === 1 ? "" : "s"} of the form`;
  return { click: `Click ${what}`, type: `Type “${String(a.text ?? "").slice(0, 40)}”${what ? ` into ${what}` : ""}`, select: `Choose “${a.text}”${what ? ` in ${what}` : ""}`, enter: "Press Enter",
    scroll: `Scroll ${a.where}`, open: `Open ${String(a.url ?? "").replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}`, back: "Go back", wait: "Wait for the page" }[a.do] ?? "Next step";
};
async function runAgent() {
  const A = agent; if (!A) return;
  A.running = true; A.stop = false;
  working(true, "Working on the page");
  $("send").disabled = false; $("send").title = "Stop";
  let tabId = A.tabId;
  const t0 = Date.now(), did0 = A.steps.length;
  const overlay = (on) => chrome.scripting.executeScript({ target: { tabId }, func: agentOverlay, args: [on, "CodeFix is working here"] }).catch(() => {});
  try {
    for (let n = 0; n < MAX_STEPS; n++) {
      if (A.stop) break;
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) { add("err", "The tab CodeFix was working in was closed."); break; }
      if (!/^https?:/.test(tab.url ?? "")) { add("err", "CodeFix can only work on websites (Chrome's own pages can't be used)."); break; }
      const host = new URL(tab.url).host;
      if (!(await agentSites()).includes(host)) { working(false); if (!(await allowSite(host))) break; working(true, "Working on the page"); $("send").disabled = false; }
      await overlay(true);
      let page;
      try { [{ result: page }] = await chrome.scripting.executeScript({ target: { tabId }, func: agentRead }); }
      catch (e) { add("err", "Chrome didn't let CodeFix read this page: " + esc(e.message)); break; }
      const shot = tab.active ? await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 45 }).catch(() => "") : "";
      if (A.stop) break;
      // While the AI decides, the cursor looks around the page step by step (after the screenshot, so it isn't in it).
      chrome.scripting.executeScript({ target: { tabId }, func: agentLook }).catch(() => {});
      let r;
      try { r = await api("POST", "/api/codefix/v1/browse", { goal: A.goal, ...page, steps: A.steps.slice(-15), reply: $("reply").value, ...(shot ? { screenshot: shot.split(",")[1] } : {}) }); }
      catch (e) { if (e.status === 401) { await chrome.storage.local.remove("key"); showAuth("Please sign in again."); } else add("err", errHtml(e)); break; }
      if (A.stop) break;
      const a = r.action;
      // A longer job starts with CodeFix's plan, like Claude: what it is going to do, in order.
      if (r.plan?.length && !A.planned) { A.planned = true; say(`Here's my plan: ${r.plan.map((p, k) => `${k + 1}. ${p}`).join("  ")}`); }
      if (a.do === "done") {
        const n = A.steps.length - did0;
        add("ai", `<p>${fmt(a.text || r.say)}</p>` + (n ? `<p class="muted">✓ Done in ${n} step${n === 1 ? "" : "s"} · ${clock(Date.now() - t0)}</p>` : ""));
        agent = null; break;
      }
      if (a.do === "ask") { add("ai", `<p>${fmt(a.text)}</p><p class="muted">Answer in the box and press Send, and CodeFix carries on.</p>`); A.asked = true; break; }
      if (r.say) say(r.say);
      const c = card(actionTitle(a, page.elements), { where: "Chrome", cmd: page.url });
      let res;
      try {
        if (a.do === "open") { if (!/^https?:\/\//i.test(a.url)) throw new Error("not a website address"); await chrome.tabs.update(tabId, { url: a.url }); await settleTab(tabId); res = { ok: true }; }
        else if (a.do === "back") { await chrome.tabs.goBack(tabId); await settleTab(tabId); res = { ok: true }; }
        else if (a.do === "wait") { await new Promise((x) => setTimeout(x, 1500)); res = { ok: true }; }
        else {
          const before = tab.url;
          // A click that opens a new tab: CodeFix follows it there.
          const opened = []; const onNew = (t) => { if (t.openerTabId === tabId) opened.push(t.id); };
          chrome.tabs.onCreated.addListener(onNew);
          try {
            [{ result: res }] = await chrome.scripting.executeScript({ target: { tabId }, func: agentDo, args: [a] });
            await new Promise((x) => setTimeout(x, 900));
          } finally { chrome.tabs.onCreated.removeListener(onNew); }
          if (opened.length && res?.ok) {
            await overlay(false);
            tabId = A.tabId = opened.at(-1);
            await chrome.tabs.update(tabId, { active: true }).catch(() => {});
            await settleTab(tabId);
            res.what = `${res.what ? res.what + " · " : ""}it opened a new tab, so I carried on there`;
          } else {
            const now = await chrome.tabs.get(tabId).catch(() => null);
            if (now && (now.status === "loading" || now.url !== before)) await settleTab(tabId);
          }
        }
      } catch (e) { res = { ok: false, why: e.message }; }
      if (res?.ok) c.done(res.what ? (a.do === "fill" ? res.what[0].toUpperCase() + res.what.slice(1) : `Done: ${res.what}`) : "Done");
      else c.fail(res?.why || "That didn't work");
      A.steps.push({ did: actionTitle(a, page.elements), result: res?.ok ? (res.what && a.do === "fill" ? res.what : "done") : `didn't work: ${res?.why || "unknown"}` });
      if (n === MAX_STEPS - 1) add("ai", `<p>I've done ${MAX_STEPS} steps on this and stopped so it doesn't run on forever. Tell me to carry on if you want me to keep going.</p>`), A.asked = true;
    }
    if (A.stop) add("muted", "■ Stopped. Nothing else was done.");
  } finally {
    A.running = false;
    await overlay(false);
    working(false); $("send").title = "";
    if (agent === A && (A.stop || !A.asked)) agent = null; // kept only while CodeFix waits for their answer
  }
}

// ---------- reading and changing the open page (only when the customer presses a button) ----------
const ALL_SITES = { origins: ["http://*/*", "https://*/*"] };
async function pageAccess() {
  // Asked once: Chrome shows "Read and change your data on all websites"; CodeFix only uses it when a button is pressed.
  if (await chrome.permissions.contains(ALL_SITES)) return true;
  return chrome.permissions.request(ALL_SITES).catch(() => false);
}
async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:/.test(tab.url ?? "")) { add("err", "Open a website in this tab first (Chrome's own pages can't be read)."); return null; }
  return tab;
}
async function inPage(tabId, func, args = [], world = "MAIN") {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, world, func, args });
  return result;
}
// Access + the open tab, or null (with the reason shown).
async function openSite(retry = null) {
  if (busy) return null;
  if (!(await pageAccess())) { askAccess(retry); return null; }
  return activeTab();
}
// Chrome's "allow" box shows at the top of the window and is easy to miss or close. Then the panel asks with its own
// button: one press asks Chrome again, and once allowed the job that needed it carries on by itself.
function askAccess(retry) {
  document.querySelectorAll(".msg.access").forEach((x) => x.remove());
  const d = add("agentask access", `<p>🔓 CodeFix needs Chrome's OK to work on websites. Press the button below. Chrome then asks at the top of the window, <b>“Read and change all your data on all websites”</b>: press <b>Allow</b>. CodeFix only uses it when you ask it to do something, and you watch every step.</p><div class="row"><button data-grant="1">🔓 Let CodeFix work on websites</button></div>`);
  d.querySelector("button[data-grant]").onclick = () => {
    // Asked straight from the press (no waiting first), so Chrome shows its box.
    chrome.permissions.request(ALL_SITES).then((ok) => {
      if (!ok) { d.querySelector("p").insertAdjacentHTML("beforeend", "<br><span class=\"muted\">Chrome wasn't allowed yet. Press the button again and choose <b>Allow</b> in Chrome's box at the top.</span>"); return; }
      d.innerHTML = `<p class="muted">✓ CodeFix can work on websites now.</p>`;
      if (retry) retry();
    }).catch((e) => d.querySelector("p").insertAdjacentHTML("beforeend", `<br><span class="muted">Chrome said: ${esc(e.message)}</span>`));
  };
}
const pathOf = (url) => {
  const u = new URL(url);
  const name = (u.pathname.split("/").pop() || "index").replace(/\.(php|aspx?|jsp|cfm)$/i, "");
  return /\.html?$/i.test(name) ? name : `${name}.html`;
};
const modeTag = (mode) => (mode === "design" ? " · design" : mode === "teach" ? " · teach me" : "");
function startPage(tab, r, extra = {}) {
  if (!page || page.tabId !== tab.id || page.url !== r.url || extra.fresh) newChat();
  page = { tabId: tab.id, url: r.url, path: pathOf(r.url), ...extra };
  chatMode = $("mode").value;
}
const takeTyped = () => { const t = $("text").value.trim(); $("text").value = ""; return t; };
// Room left for the page's HTML within the plan's characters: the page notes (up to 2,000), the question and `extra`.
const room = (extra = 0) => Math.max(2000, charsMax - 3500 - extra);

$("read").onclick = () => readAndAsk();
async function readAndAsk(quiet = false) {
  if (busy) return false;
  if (!(await pageAccess())) { if (!quiet) askAccess(() => readAndAsk()); return false; }
  const tab = quiet ? (await chrome.tabs.query({ active: true, currentWindow: true }))[0] : await activeTab();
  if (!tab?.id || !/^https?:/.test(tab.url ?? "")) return false;
  let r; const t0 = Date.now();
  try { r = await inPage(tab.id, readThePage, [room()]); }
  catch (e) { if (!quiet) card("Read the page", { cmd: tab.url, since: t0 }).fail("Chrome didn't let CodeFix read this page: " + e.message); return false; }
  const u = new URL(r.url), mode = $("mode").value;
  startPage(tab, r);
  const typed = takeTyped();
  const question = (typed || (mode === "design" ? "Make this page look more professional." : "Read this page and find what is broken or could be better, then fix it."))
    + `\n(This is the live page open in the browser at ${r.url}. ${ADD_CSS})`;
  card("Read the page", { cmd: r.url, since: t0 }).done(`${Math.round(r.html.length / 1024)} KB of code${r.notes.includes("don't load") ? ", broken pictures found" : ""}${r.notes.includes("JavaScript errors") ? ", JavaScript errors found" : ""}`, r.notes);
  if (r.firstLook) add("muted", "CodeFix is now catching JavaScript errors on this page. If something breaks when you click, do it, then press 📄 again.");
  ask({ mode, files: [{ path: page.path, code: r.html }], error: r.notes, question: question.slice(0, 4000) }, `📄 ${u.host}${u.pathname}${modeTag(mode)}`, typed || `Read ${r.title || u.host}`);
  return true;
}

// 🎯 Point & fix: the customer clicks a part of the page, then says what to do with it (or just presses Send).
$("pick").onclick = async () => {
  const tab = await openSite(() => $("pick").click()); if (!tab) return;
  $("pick").disabled = true;
  const note = add("muted", "🎯 Now click the part of the page you want fixed (a button, picture, menu, any section). Press Esc on the page to cancel.");
  let r = null;
  try { r = await inPage(tab.id, pickOnPage, [], "ISOLATED"); }
  catch (e) { add("err", "Chrome didn't let CodeFix use this page: " + esc(e.message)); }
  finally { $("pick").disabled = busy; note.remove(); }
  if (!r) return add("muted", "Nothing picked.");
  const label = r.text ? `${r.tag} "${r.text.slice(0, 28)}"` : r.selector.split(" > ").pop();
  picked = { ...r, tabId: tab.id, label };
  chips();
  step(`Picked ${label} on the page (${r.size} px)`);
  add("muted", `🎯 Picked <b>${esc(label)}</b> (${esc(r.size)} px). Say what to do with it (like <i>fix it</i>, <i>make it bigger and gold</i>, <i>it doesn't work on phones</i>) and press Send, or just press Send.`);
  $("text").placeholder = "What should CodeFix do with this part? (or just press Send)";
  $("text").focus();
};
function askPicked(typed) {
  const p = picked, mode = $("mode").value;
  picked = null; chips(); $("text").value = ""; $("text").placeholder = "Paste code or the error, or say what's wrong (Enter to send, Shift+Enter for a new line)";
  startPage({ id: p.tabId }, { url: p.url }, { selector: p.selector });
  const question = (typed || (mode === "design" ? "Make this part look better and more professional." : "Fix this part of the page: find what is wrong with it and fix it."))
    + `\n(This is ONE part of the live page at ${p.url}, picked by the customer: picked-element.html is its HTML and its CSS selector is: ${p.selector}. Answer with a file named codefix.css holding the CSS to add, using that selector (or a more specific one), so it can be tried on the page. Only when the HTML itself must change, also give the whole fixed picked-element.html.)`;
  const error = `Picked: <${p.tag}> ${p.size}px on a ${p.screen} screen\nSelector: ${p.selector}\nInside: ${p.parent || "(the page body)"}\nIts current styles: ${p.styles}`.slice(0, 7900);
  const html = p.html.length > room(error.length) ? p.html.slice(0, room(error.length)) + "\n<!-- …cut here (too long) -->" : p.html;
  ask({ mode, files: [{ path: "picked-element.html", code: html }], error, question: question.slice(0, 4000) }, `🎯 ${p.label}${modeTag(mode)}`, typed || `Fix ${p.label}`);
}

// 📱 Phone view: the page opens in a phone-size window; CodeFix measures what doesn't fit and writes the CSS to fix it.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function loaded(tabId, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(400)) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) return false;
    if (t.status === "complete") return true;
  }
  return true; // still loading after 20 s: measure what's there
}
$("phone").onclick = async () => {
  const tab = await openSite(() => $("phone").click()); if (!tab) return;
  working(true, "Opening a phone screen");
  let win, phoneTab, r, notes, shot = "";
  const job = card("Open it on a phone screen", { cmd: tab.url + "  ·  400 × 860" });
  try {
    win = await chrome.windows.create({ url: tab.url, type: "popup", width: 400, height: 860, focused: true });
    phoneTab = win.tabs?.[0]?.id;
    if (!phoneTab) throw new Error("the phone window didn't open");
    await loaded(phoneTab); await wait(1200);
    job.done("Opened in a phone-size window");
    const measure = card("Measure what doesn't fit", { cmd: "every part of the page, at phone width" });
    notes = await inPage(phoneTab, phoneCheck).catch((e) => { measure.fail(e.message); throw e; });
    const found = (notes.match(/\n(?!Phone screen)/g) || []).length;
    if (/No layout problems/.test(notes)) measure.done("Everything fits the screen", notes);
    else measure.warn(`${found} thing${found === 1 ? "" : "s"} don't fit a phone`, notes);
    r = await inPage(phoneTab, readThePage, [room(notes.length + 1)]);
    shot = await chrome.tabs.captureVisibleTab(win.id, { format: "jpeg", quality: 70 }).catch(() => "");
  } catch (e) { job.fail(e.message); working(false); return add("err", "Couldn't open the phone view: " + esc(e.message)); }
  working(false);
  const u = new URL(r.url), mode = $("mode").value;
  const kept = [...log.querySelectorAll(".step, .run")];
  startPage(tab, r, { phoneTabId: phoneTab, fresh: true });
  for (const k of kept) log.appendChild(k);
  if (shot) add("muted", `📱 How it looks on a phone now (click to see it big):<img class="shot" src="${shot}" alt="The page on a phone-size screen">`);
  add("muted", "The phone window stays open: ▶ Try it on the page shows the fix there too. Close it when you're done.");
  const typed = takeTyped();
  const question = (typed || "Make this page work well on phones: fix everything listed that doesn't fit, is too small to read or too small to tap.")
    + `\n(The live page ${r.url} was opened on a phone-size screen and measured: the results are in the error section. Answer with a file named codefix.css holding the CSS to add, inside @media (max-width: 768px) where the computer view should stay as it is, so it can be tried on the page. Change the HTML only when CSS can't fix it, such as a missing viewport tag.)`;
  ask({ mode, files: [{ path: page.path, code: r.html }], error: (notes + "\n" + r.notes).slice(0, 7900), question: question.slice(0, 4000) }, `📱 ${u.host}${u.pathname} · phone${modeTag(mode)}`, typed || "Fix this page for phones");
};

// ⚡ Speed: how the page loaded (sizes, timings, heavy pictures, blocking scripts) + the page, so the fixes are real code.
$("speed").onclick = async () => {
  const tab = await openSite(() => $("speed").click()); if (!tab) return;
  let r, speed; const t0 = Date.now();
  try { speed = await inPage(tab.id, speedRead); r = await inPage(tab.id, readThePage, [room(speed.length + 8)]); }
  catch (e) { return card("Measure how the page loads", { cmd: tab.url, since: t0 }).fail("Chrome didn't let CodeFix read this page: " + e.message); }
  const u = new URL(r.url), mode = $("mode").value;
  startPage(tab, r, { fresh: true });
  const full = (speed.match(/fully loaded at (\d+) ms/) || [])[1];
  card("Measure how the page loads", { cmd: r.url, since: t0 }).done(full ? `Fully loaded in ${(Number(full) / 1000).toFixed(1)} s` : "Measured", speed);
  const typed = takeTyped();
  const question = (typed || "Make this page load faster.")
    + `\n(Speed measurements of the live page ${r.url}, from this visitor's browser, are in the error section. In PROBLEM name the biggest causes with their sizes and times, biggest first. Fix what can be fixed in the page: defer or async on scripts, loading="lazy" and width/height on pictures below the first screen, preload the main picture, remove what isn't used. In STEPS-style lines in FIX, say exactly what to do for the rest: which pictures to resize or compress and to what size (WebP), and turning on caching and compression on the server.)`;
  ask({ mode, files: [{ path: page.path, code: r.html }], error: ("SPEED:\n" + speed + "\n" + r.notes).slice(0, 7900), question: question.slice(0, 4000) }, `⚡ ${u.host}${u.pathname} · speed${modeTag(mode)}`, typed || "Why is this page slow? Fix it.");
};

// 🗂 Whole site: this page + other pages of the same website (as many as the plan sends files), broken links checked,
// all in one request so the answer is one report.
const SKIP = /\.(pdf|jpe?g|png|gif|webp|svg|ico|zip|rar|mp[34]|mov|avi|docx?|xlsx?|pptx?|apk|exe|css|js|xml|json|txt)(\?|$)|\/(wp-admin|wp-login|login|logout|signin|signup|register|cart|checkout|account|my-account|admin|feed)(\/|$|\?)|[?&](add-to-cart|replytocom|share)=/i;
function sameSiteLinks(links, origin, skip) {
  const seen = new Set(skip);
  const out = [];
  for (const l of links) {
    let u; try { u = new URL(l); } catch { continue; }
    if (u.origin !== origin) continue;
    u.hash = "";
    const s = u.href;
    if (seen.has(s) || SKIP.test(u.pathname + u.search)) continue;
    seen.add(s); out.push(s);
  }
  return out;
}
async function get(url, ms = 10_000, method = "GET") {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { method, signal: c.signal, redirect: "follow", credentials: "omit" }); }
  finally { clearTimeout(t); }
}
// HTML fetched from the server → the same trimming as readThePage, within `max` characters.
function tidy(html) {
  const d = new DOMParser().parseFromString(html, "text/html");
  d.querySelectorAll("script").forEach((s) => { if (s.textContent.length > 2000) s.textContent = s.textContent.slice(0, 2000) + "\n/* …the rest of this script was left out… */"; });
  d.querySelectorAll("svg").forEach((s) => { if (s.outerHTML.length > 1500) s.innerHTML = "<!-- icon -->"; });
  d.querySelectorAll("style").forEach((s) => { if (s.textContent.length > 4000) s.textContent = s.textContent.slice(0, 4000) + "\n/* …the rest was left out… */"; });
  const out = "<!DOCTYPE html>\n" + d.documentElement.outerHTML.replace(/data:[^"')\s]{200,}/g, "data:…");
  const notes = [];
  if (!d.title.trim()) notes.push("no <title>");
  if (!d.querySelector('meta[name="description"]')) notes.push("no meta description");
  const h1 = d.querySelectorAll("h1").length; if (h1 !== 1) notes.push(`${h1} <h1> headings`);
  const noAlt = d.querySelectorAll("img:not([alt])").length; if (noAlt) notes.push(`${noAlt} images without alt text`);
  if (!d.querySelector('meta[name="viewport"]')) notes.push("no viewport tag");
  return { html: out, notes, links: [...d.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")) };
}
async function eachLimit(items, n, f) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await f(items[k], k); } })); }
$("whole").onclick = async () => {
  const tab = await openSite(() => $("whole").click()); if (!tab) return;
  let first;
  try { first = await inPage(tab.id, readThePage, [room()]); } catch (e) { return card("Read the website", { cmd: tab.url }).fail("Chrome didn't let CodeFix read this page: " + e.message); }
  const origin = new URL(first.url).origin, host = new URL(first.url).host;
  const pagesMax = Math.max(2, Math.min(fileMax, 6));
  newChat();
  working(true, "Reading pages");
  const reading = card("Read the website", { cmd: `${host}, up to ${pagesMax} pages` });
  const readList = [`✓ ${first.url}`]; reading.out(readList.join("\n"));
  const pages = [{ url: first.url, ...tidy(first.html.replace(/\n<!-- …the page was cut here \(too long\) -->$/, "")), notes2: first.notes }];
  const queue = sameSiteLinks(first.links, origin, [first.url.split("#")[0]]);
  const failed = [];
  for (let k = 0; k < queue.length && pages.length < pagesMax; k++) {
    const url = queue[k];
    try {
      const res = await get(url);
      if (!res.ok) { failed.push(`${res.status} ${url}`); readList.push(`✗ ${res.status} ${url}`); reading.out(readList.join("\n")); continue; }
      if (!/html/i.test(res.headers.get("content-type") ?? "html")) continue;
      const finalUrl = res.url || url;
      if (new URL(finalUrl).origin !== origin || pages.some((p) => p.url === finalUrl)) continue;
      pages.push({ url: finalUrl, ...tidy(await res.text()) });
      readList.push(`✓ ${finalUrl}`); reading.out(readList.join("\n"));
    } catch { failed.push(`no answer ${url}`); readList.push(`✗ no answer ${url}`); reading.out(readList.join("\n")); }
  }
  reading.done(`Read ${pages.length} page${pages.length === 1 ? "" : "s"}`);
  // Broken links: every same-site link on the pages read (up to 40), 6 at a time.
  const all = sameSiteLinks(pages.flatMap((p) => p.links.map((l) => { try { return new URL(l, p.url).href; } catch { return ""; } }).concat(p === pages[0] ? first.links : [])), origin, pages.map((p) => p.url)).slice(0, 40);
  const broken = [...failed];
  const links = card("Check the links", { cmd: `${all.length} link${all.length === 1 ? "" : "s"} between these pages` });
  await eachLimit(all.filter((l) => !failed.some((f) => f.endsWith(" " + l))), 6, async (l) => {
    try { let res = await get(l, 8000, "HEAD"); if (res.status === 405 || res.status === 501) res = await get(l, 8000); if (res.status >= 400) broken.push(`${res.status} ${l}`); }
    catch { broken.push(`no answer ${l}`); }
  });
  if (broken.length) links.warn(`${broken.length} broken`, broken.join("\n")); else links.done(`All ${all.length} work`);
  working(false);
  const used = new Set();
  const files = pages.map((p) => {
    let name = new URL(p.url).pathname.replace(/^\/+/, "").replace(/\.(php|aspx?|jsp|cfm)$/i, "") || "index";
    if (name.endsWith("/")) name += "index";
    if (!/\.html?$/i.test(name)) name += ".html";
    for (let i = 2; used.has(name); i++) name = name.replace(/(-\d+)?\.html?$/i, `-${i}.html`);
    used.add(name); p.path = name;
    return { path: name, code: p.html };
  });
  const kept = [...log.querySelectorAll(".step, .run")];
  startPage(tab, first, { fresh: true });
  for (const k of kept) log.appendChild(k);
  page.path = files[0].path;
  let report = [`Pages read (${pages.length}): ` + pages.map((p) => `${p.path} = ${p.url}`).join("; "),
    broken.length ? `Broken links (${broken.length}):\n${broken.join("\n")}` : `All ${all.length} links checked between these pages work.`,
    ...pages.map((p) => (p.notes.length ? `${p.path}: ${p.notes.join(", ")}` : "")).filter(Boolean),
    first.notes ? `${files[0].path} in the browser:\n${first.notes}` : ""].filter(Boolean).join("\n").slice(0, Math.min(7900, Math.floor(charsMax / 4)));
  // What's left of the plan's characters is shared between the pages; small pages give their spare room to big ones.
  let left = charsMax - report.length - 1500;
  [...files].sort((a, b) => a.code.length - b.code.length).forEach((f, k, list) => {
    const share = Math.max(1000, Math.floor(left / (list.length - k)));
    if (f.code.length > share) { f.code = f.code.slice(0, share) + "\n<!-- …the page was cut here (too long) -->"; pages.find((p) => p.path === f.path).cut = true; }
    left -= f.code.length;
  });
  const cut = pages.filter((p) => p.cut).map((p) => p.path);
  if (cut.length) report = `Only partly shown (too long for one request): ${cut.join(", ")}\n` + report;
  const mode = $("mode").value, typed = takeTyped();
  const question = (typed || "Check every page of this website, list every problem in one report, and fix them.")
    + `\n(These are ${pages.length} pages of the live website ${host}, read from the browser: the HTML visitors get, not the server code. In PROBLEM give ONE report grouped by page, most serious first, including broken links and what is missing on every page (like a meta description). Return a fixed FILE section, with the same file name, for each page that needs changes. A page marked "cut here" is only partly shown: give its fixes as code in FIX instead of a whole file. Changes needed on every page (like a shared menu or footer) can go in one codefix.css.)`;
  ask({ mode, files, error: report.slice(0, 7900), question: question.slice(0, 4000) }, `🗂 ${host} · ${pages.length} pages${modeTag(mode)}`, typed || `Check ${pages.length} pages of ${host}`);
};

// "Try it on the page": CSS is added to the page; a whole page replaces what's shown; a fixed picked part replaces that part.
// Only in this browser (and the phone window when it's open); reload to undo.
async function tryOnPage(f, b) {
  if (!page) return;
  const tabs = [page.tabId, page.phoneTabId].filter(Boolean);
  let ok = 0, err = "";
  for (const tabId of tabs) {
    try {
      if (/\.css$/i.test(f.path)) await chrome.scripting.insertCSS({ target: { tabId }, css: f.code });
      else if (f.path === "picked-element.html" && page.selector) {
        const found = await inPage(tabId, (sel, html) => { const el = document.querySelector(sel); if (!el) return false; el.outerHTML = html; return true; }, [page.selector, f.code]);
        if (!found) throw new Error("that part of the page has changed — pick it again");
      } else await inPage(tabId, (html) => {
        const d = new DOMParser().parseFromString(html, "text/html");
        document.head.innerHTML = d.head.innerHTML; document.body.innerHTML = d.body.innerHTML;
        for (const a of d.body.attributes) document.body.setAttribute(a.name, a.value);
      }, [f.code]);
      ok++;
    } catch (e) { if (tabId === page.tabId) err = e.message; }
  }
  if (!ok) return add("err", "Couldn't put it on the page: " + esc(err));
  b.textContent = "✓ On the page — reload it to undo";
  add("muted", "This change is only in your browser, to see how it looks. To keep it, copy the fixed code into your website's files (or ask CodeFix how).");
}
$("signOut").onclick = async () => { if (!confirm("Sign out of CodeFix in Chrome?")) return; await chrome.storage.local.remove("key"); newChat(); showPage(null); showAuth("Signed out. To remove this computer completely, delete its key in My account → CodeFix → VS Code."); };
$("newChat").onclick = () => { showPage(null); newChat(); add("muted", "New chat. Paste your code, press + to add files, or use a button for the open page."); };

// ---------- header: sound, history, the ⋯ menu, and the settings page ----------
const LANGS = [...$("reply").options].map((o) => [o.value, o.textContent.replace(/^🗣\s*/, "")]);
function showPage(id) {
  for (const p of ["history", "settings", "feedback"]) $(p).hidden = p !== id;
  if (key) $("chat").hidden = !!id;
  closeMenu();
}
for (const b of document.querySelectorAll("[data-back]")) b.onclick = () => showPage(null);
function closeMenu() { $("menu").hidden = true; $("langMenu").hidden = true; $("appsMenu").hidden = true; $("moreBtn").setAttribute("aria-expanded", "false"); }
$("moreBtn").onclick = (e) => { e.stopPropagation(); const open = $("menu").hidden; closeMenu(); $("menu").hidden = !open; $("moreBtn").setAttribute("aria-expanded", String(open)); if (open) { $("menu").querySelector("button").focus(); loadAccount(); } };
document.addEventListener("click", (e) => { if (!e.target.closest("#menu")) closeMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeMenu(); } });
$("langMenu").innerHTML = LANGS.map(([v, t]) => `<button role="menuitemradio" data-lang="${esc(v)}">${esc(t)}</button>`).join("");
const markLang = () => { for (const b of $("langMenu").querySelectorAll("button")) b.setAttribute("aria-checked", String(b.dataset.lang === $("reply").value)); };
function setReply(v) { $("reply").value = v; $("setReply").value = v; chrome.storage.local.set({ reply: v }); markLang(); }
$("menu").onclick = (e) => {
  e.stopPropagation();
  const lang = e.target.closest("[data-lang]");
  if (lang) { setReply(lang.dataset.lang); return closeMenu(); }
  const app = e.target.closest("[data-app]");
  if (app) { closeMenu(); return chrome.tabs.create({ url: acct?.links.apps[app.dataset.app] ?? `${SERVER}/codefix` }); }
  const b = e.target.closest("[data-menu]"); if (!b) return;
  const m = b.dataset.menu;
  if (m === "language") { markLang(); $("langMenu").hidden = !$("langMenu").hidden; return; }
  if (m === "apps") { $("appsMenu").hidden = !$("appsMenu").hidden; return; }
  closeMenu();
  if (m === "settings") return openSettings();
  if (m === "chrome") { openSettings(); $("chromeGroup").scrollIntoView({ block: "start" }); $("chromeSearch").focus(); return; }
  if (m === "sound") return toggleSound();
  if (m === "usage" || m === "upgrade") return chrome.tabs.create({ url: `${SERVER}/account/codefix?tab=plans` });
  if (m === "help") return chrome.tabs.create({ url: acct?.links.help ?? `${SERVER}/codefix` });
  if (m === "feedback") { showPage("feedback"); return $("fbText").focus(); }
  if (m === "guest") return guestPass();
  if (m === "signout") return $("signOut").click();
};

// The account part of the ⋯ menu, the same as on the website, in VS Code and in the Windows app.
let acct = null;
const whenIs = (iso) => { const d = new Date(iso), days = Math.round((d - Date.now()) / 86400000); const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); return days <= 0 ? `today ${t}` : days === 1 ? `tomorrow ${t}` : d.toLocaleDateString([], { weekday: "short" }); };
async function loadAccount() {
  try { acct = await api("GET", "/api/codefix/v1/account"); } catch { return; }
  const u = acct.usage || {}, pct = u.daily ? Math.min(100, Math.round((u.used / u.daily) * 100)) : null;
  $("menuEmail").textContent = acct.email;
  $("menuPlan").textContent = acct.plan.name + (acct.plan.paidUntil ? ` · until ${new Date(acct.plan.paidUntil).toLocaleDateString()}` : "");
  $("menuUsage").textContent = pct == null ? "no daily limit" : `${pct}% · resets ${whenIs(u.resetsAt)}`;
  $("menuUpgrade").hidden = acct.plan.id === "pro" && !acct.plan.guest;
  $("menuGuest").textContent = acct.guestPasses.canShare ? `${acct.guestPasses.left} left` : "";
}
async function guestPass() {
  if (!acct?.guestPasses.canShare) return chrome.tabs.create({ url: `${SERVER}/account/codefix?tab=guests` });
  try {
    const p = await api("POST", "/api/codefix/v1/guest-passes");
    await navigator.clipboard.writeText(p.url).catch(() => {});
    add("ai", `🎟 Guest pass link copied: <code>${esc(p.url)}</code><br>Send it to a friend — they get CodeFix Pro free for ${p.days} days.`);
    loadAccount();
  } catch (x) { add("err", esc(x.message)); }
}
$("fbSend").onclick = async () => {
  const t = $("fbText").value.trim(); if (t.length < 3) return $("fbText").focus();
  $("fbSend").disabled = true; $("fbSend").textContent = "Sending…";
  try {
    await api("POST", "/api/codefix/v1/feedback", { message: t, kind: $("fbKind").value, source: "chrome", version: chrome.runtime.getManifest().version });
    $("fbText").value = ""; showPage(null); add("ai", "Thanks — your feedback was sent to the Royalman team.");
  } catch (x) { add("err", esc(x.message)); }
  finally { $("fbSend").disabled = false; $("fbSend").textContent = "Send"; }
};

// Sound: one press mutes every tab (press again to unmute). "Keep new tabs muted" is done by background.js.
async function allMuted() { const tabs = await chrome.tabs.query({}); return tabs.length > 0 && tabs.every((t) => t.mutedInfo?.muted); }
async function setAllMuted(muted) {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((t) => chrome.tabs.update(t.id, { muted }).catch(() => {})));
  await paintSound();
  return tabs.length;
}
async function toggleSound() {
  const muted = !(await allMuted());
  const n = await setAllMuted(muted);
  add("ai", esc(`${muted ? "🔇 Muted" : "🔊 Unmuted"} ${n} tab${n === 1 ? "" : "s"}.`));
}
async function paintSound() {
  const m = await allMuted();
  $("soundBtn").classList.toggle("muted", m);
  $("soundBtn").title = $("soundBtn").ariaLabel = m ? "Unmute all tabs" : "Mute all tabs";
  const item = $("menu").querySelector('[data-menu="sound"]'); if (item) item.textContent = m ? "Unmute all tabs" : "Mute all tabs";
}
$("soundBtn").onclick = toggleSound;
chrome.tabs.onUpdated.addListener((_id, info) => { if (info.mutedInfo) paintSound(); });
chrome.tabs.onCreated.addListener(() => setTimeout(paintSound, 300));
paintSound();

// History: recent conversations (website, VS Code and Chrome); opening one carries it on here.
const DOORS = { web: "Website", vscode: "VS Code", chrome: "Chrome", github: "GitHub" };
const ago = (d) => { const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(d).toLocaleDateString(); };
$("historyBtn").onclick = async () => {
  if ($("history").hidden === false) return showPage(null);
  showPage("history");
  $("historyList").innerHTML = `<p class="muted">Loading…</p>`;
  try {
    const { chats } = await api("GET", "/api/codefix/v1/chats");
    $("historyList").innerHTML = chats.length ? chats.map((c) => `<button class="item" data-chat="${esc(c.id)}"><span class="t">${esc(c.title)}</span><span class="muted">${esc(DOORS[c.source] ?? c.source)} · ${esc(ago(c.at))}</span></button>`).join("")
      : `<p class="muted">No chats yet. Your conversations here, on the website and in VS Code show up here.</p>`;
  } catch (x) { $("historyList").innerHTML = `<p class="err">${esc(x.message)}</p>`; }
};
$("historyList").onclick = async (e) => {
  const b = e.target.closest("[data-chat]"); if (!b || busy) return;
  try {
    const c = await api("GET", `/api/codefix/v1/chats/${b.dataset.chat}`);
    showPage(null); newChat();
    chatId = c.id; chatMode = c.mode; siteDomain = c.mode === "site" ? c.domain : null;
    if (["fix", "teach", "design"].includes(c.mode)) $("mode").value = c.mode;
    $("kind").hidden = $("mode").value !== "design";
    add("muted", `Carrying on: <b>${esc(c.title)}</b>`);
    c.messages.forEach((m, i) => {
      if (m.role === "user") add("me", (m.files.length ? `<span class="tag">${esc(m.files.join(", "))}</span>` : "") + esc(m.question || m.error || "Fix these files"));
      else render(m.answer, i, m.worked);
    });
  } catch (x) { add("err", esc(x.message)); }
};

// Settings
$("setReply").innerHTML = LANGS.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
$("setReply").onchange = () => setReply($("setReply").value);
$("setMode").onchange = () => { chrome.storage.local.set({ startMode: $("setMode").value }); $("mode").value = $("setMode").value; $("kind").hidden = $("mode").value !== "design"; };
chrome.storage.local.get(["startMode", "keepMuted"]).then(({ startMode, keepMuted }) => {
  if (startMode) { $("setMode").value = startMode; $("mode").value = startMode; $("kind").hidden = startMode !== "design"; }
  $("keepMuted").checked = !!keepMuted;
});
$("keepMuted").onchange = () => chrome.storage.local.set({ keepMuted: $("keepMuted").checked });
$("muteAllBtn").onclick = async () => { const n = await setAllMuted(true); $("muteAllBtn").textContent = `🔇 Muted ${n} tab${n === 1 ? "" : "s"}`; };
$("unmuteAllBtn").onclick = async () => { const n = await setAllMuted(false); $("unmuteAllBtn").textContent = `🔊 Unmuted ${n} tab${n === 1 ? "" : "s"}`; };
$("manageBtn").onclick = () => chrome.tabs.create({ url: `${SERVER}/account/codefix` });
$("shortcutLink").onclick = () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
$("privacyLink").onclick = () => chrome.tabs.create({ url: `${SERVER}/legal/codefix-privacy` });
$("version").textContent = `Royalman CodeFix ${chrome.runtime.getManifest().version}`;
async function paintAccess() {
  const on = await chrome.permissions.contains(ALL_SITES);
  $("accessNote").textContent = on ? "Allowed. CodeFix reads a page only when you press a page button or ask about the page."
    : "Not allowed yet. CodeFix asks the first time you press a page button (📄 Read page, 🎯 Point & fix…).";
  $("accessBtn").textContent = on ? "Remove access" : "Allow";
}
$("accessBtn").onclick = async () => {
  if (await chrome.permissions.contains(ALL_SITES)) await chrome.permissions.remove(ALL_SITES).catch(() => {});
  else await chrome.permissions.request(ALL_SITES).catch(() => {});
  paintAccess();
};
function paintChrome() {
  const q = $("chromeSearch").value.trim().toLowerCase();
  const list = chromePages.filter((p) => !q || `${p.label} ${p.tip}`.toLowerCase().includes(q));
  $("chromeList").innerHTML = list.length ? list.map((p) => `<button class="item" data-url="${esc(p.url)}"><span class="t">${esc(p.label)}</span><span class="muted">${esc(p.tip)}</span></button>`).join("")
    : `<p class="muted">Nothing called that. Try another word, or ask in the chat.</p>`;
}
$("chromeSearch").oninput = paintChrome;
$("chromeList").onclick = (e) => { const b = e.target.closest("[data-url]"); if (b) chrome.tabs.create({ url: b.dataset.url }); };
function openSettings() {
  showPage("settings");
  $("whoami").textContent = account ? `${account.name ? account.name + " · " : ""}${account.plan} · ${Math.max(0, account.daily - account.used)} of ${account.daily} repairs left today` : "Signed in";
  $("setReply").value = $("reply").value;
  paintAccess(); paintChrome(); paintAgentSites();
}

// Voice: Chrome's speech recognition when it's allowed here, otherwise the computer's own dictation.
const VOICE = { Yoruba: "yo-NG", Igbo: "ig-NG", Hausa: "ha-NG", French: "fr-FR" };
$("mic").onclick = () => {
  window.CodefixVoice?.stop();
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  $("text").focus();
  if (!SR) return add("muted", "🎤 Press <b>Windows + H</b> (Mac: <b>Fn</b> twice) and talk.");
  const r = new SR(); r.lang = VOICE[$("reply").value] ?? "en-NG"; r.interimResults = false;
  r.onresult = (e) => { $("text").value += ($("text").value ? " " : "") + e.results[0][0].transcript; };
  r.onerror = () => add("muted", "🎤 Chrome couldn't use the microphone here. Press <b>Windows + H</b> (Mac: <b>Fn</b> twice) and talk instead.");
  r.onstart = () => { $("mic").classList.add("rec"); };
  r.onend = () => { $("mic").classList.remove("rec"); };
  try { r.start(); } catch { r.onerror(); }
};

// Read answers aloud (🔊, saved) and talk mode (〰: speak, CodeFix sends it, answers out loud, then listens again).
// Both use only Chrome's own speech: nothing extra is sent anywhere and it costs nothing.
const spoken = new Map();
let readAloud = false, talking = false, hearing = null;
const pressed = (id, on) => $(id).setAttribute("aria-pressed", String(on));
chrome.storage.local.get("readAloud").then(({ readAloud: r }) => { readAloud = !!r; pressed("readAloud", readAloud); });
$("readAloud").onclick = () => {
  if (!window.CodefixVoice?.available()) return add("muted", "🔊 This computer has no voice for reading aloud.");
  readAloud = !readAloud; pressed("readAloud", readAloud); chrome.storage.local.set({ readAloud });
  if (!readAloud) CodefixVoice.stop();
  else CodefixVoice.say("I'll read my answers aloud.", { lang: $("reply").value });
};
function voiceAfter(answer) {
  if (!(readAloud || talking) || !window.CodefixVoice?.available()) return;
  const said = CodefixVoice.speakable(answer);
  CodefixVoice.say(said, { lang: $("reply").value, onend: () => { if (talking) setTimeout(listen, 300); } });
  if (!said && talking) setTimeout(listen, 300);
}
function stopTalk(why) {
  talking = false; pressed("talk", false); $("talk").classList.remove("listening");
  try { hearing?.abort(); } catch {}
  hearing = null; window.CodefixVoice?.stop();
  if (why) add("muted", why);
}
function listen() {
  if (!talking || busy) return;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return stopTalk("🎤 Talk mode needs Chrome's speech recognition, which isn't available here. Press <b>Windows + H</b> (Mac: <b>Fn</b> twice) to speak, and switch on 🔊 to hear the answers.");
  const r = new SR(); hearing = r;
  r.lang = VOICE[$("reply").value] ?? "en-NG"; r.interimResults = false; r.maxAlternatives = 1;
  let heard = "";
  r.onresult = (e) => { heard = e.results[0][0].transcript.trim(); };
  r.onerror = (e) => { if (e.error === "no-speech" || e.error === "aborted") return; stopTalk("🎤 Chrome couldn't use the microphone here, so talk mode is off. Allow the microphone for CodeFix, or press <b>Windows + H</b> to speak."); };
  r.onstart = () => $("talk").classList.add("listening");
  r.onend = () => {
    $("talk").classList.remove("listening");
    if (!talking || hearing !== r) return;
    if (!heard) return setTimeout(listen, 200); // silence: keep listening
    if (/^(stop|stop talking|that's all|thank you,? bye|bye)\.?$/i.test(heard)) return stopTalk("〰 Talk mode is off.");
    $("text").value = heard; sendTyped();
  };
  try { r.start(); } catch { stopTalk("🎤 Chrome couldn't start the microphone. Press <b>Windows + H</b> to speak instead."); }
}
$("talk").onclick = () => {
  if (talking) return stopTalk("〰 Talk mode is off.");
  talking = true; pressed("talk", true);
  add("muted", "〰 Talk mode is on: say what you need. CodeFix answers out loud, then listens again. Say <b>stop</b> or press 〰 to end.");
  window.CodefixVoice?.stop(); listen();
};

// A right-click on a page left a job for the panel.
let lastJob = 0;
async function runJob(job) {
  if (!job || job.at === lastJob || Date.now() - job.at > 120_000) return;
  lastJob = job.at;
  await chrome.storage.session.remove("job");
  if (!key) await showAuth();
  if (!key || busy) return;
  if (job.kind === "site") return checkSite(job.url);
  newChat(); chatMode = job.mode;
  let host = ""; try { host = new URL(job.from).hostname; } catch {}
  ask({ mode: job.mode, files: [{ path: "snippet", code: job.code.slice(0, MAX_FILE) }], question: "" }, `code from ${host || "the page"}${job.mode === "teach" ? " · teach me" : ""}`, job.code.length > 600 ? job.code.slice(0, 600) + "…" : job.code);
}

showAuth().then(async () => { const { job } = await chrome.storage.session.get("job"); runJob(job); });
