"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, date, ngn, useApi } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useToast } from "@/components/site";
import UsabilityTab from "./studies";
import { AccountMenu, GuestPasses, replyLang } from "./account-menu";

type Row = { t: " " | "-" | "+" | "…"; s: string };
type FixedFile = { path: string; code: string; isNew?: boolean; diff?: Row[] };
type Answer = { problem: string; fix: string; files: FixedFile[]; test: string; confidence: "high" | "medium" | "low" | null; why: string; lesson: string; steps: string; remember?: string[]; missing?: string[]; searched?: { q: string; n: number }[]; sources?: { title: string; url: string }[];
  tasks?: { done: boolean; text: string }[]; edited?: { path: string; changes: number }[]; next?: string; recommend?: string[];
  plan?: { path: string; what: string }[]; question?: { text: string; options: string[] } | null; look?: { op: string; arg: string }[] };
type Msg = { role: "user"; at: string; pictures?: number; question?: string; error?: string; files?: { path: string; code: string }[]; site?: { domain: string } }
  | { role: "assistant"; at: string; answer: Answer; by?: string; pr?: { url: string; number: number }; published?: Published; worked?: boolean };
type Published = { repo: string; url: string; pages: string; pagesOn: boolean };
type Chat = { id: string; title: string; mode: Mode; source: "web" | "vscode" | "github" | "chrome"; github: { repo: string; branch: string; build?: { name: string; brief: string } } | null; messages: Msg[] };
type Mode = "fix" | "teach" | "site" | "design";
type Product = { id: string; name: string; description: string; monthly: number; annual: number; limits: { daily: number; chars: number; files: number; tokens?: number }; onSale: boolean };
// AI tokens, like Claude Code's usage limit: the day's allowance (null = no limit), plus what's left of the sign-up gift.
// session: active minutes in the current window (like Claude Code's usage windows); week: tokens this week (Monday to Sunday).
type Session = { minutes: number; used: number; left: number; open: boolean; resetsAt: string | null; windowHours: number };
type Tokens = { daily: number | null; used: number; bonus: number; left: number | null; resetsAt: string; session?: Session | null; week?: { limit: number; used: number; resetsAt: string } | null; weekFull?: boolean };
const tk = (n: number) => n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
const resetTime = (iso: string) => new Date(iso).toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" });
function Bar({ pct, label }: { pct: number; label: string }) {
  const color = pct >= 100 ? "#d9534f" : pct >= 80 ? "#e8a33c" : "#2e9e5b";
  return (
    <div style={{ height: 6, borderRadius: 3, background: "rgba(128,128,128,.25)", overflow: "hidden" }} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div style={{ width: `${pct}%`, height: "100%", background: color }} />
    </div>
  );
}
// This session's minutes and this week's tokens, under today's tokens.
function Limits({ t }: { t: Tokens }) {
  const s = t.session, w = t.week;
  if (!s && !w) return null;
  const sp = s ? Math.min(100, Math.round((s.used / Math.max(1, s.minutes)) * 100)) : 0;
  const wp = w ? Math.min(100, Math.round((w.used / Math.max(1, w.limit)) * 100)) : 0;
  return (
    <div className="stack" style={{ gap: 6, maxWidth: 520, marginTop: 6 }}>
      {s && <div className="stack" style={{ gap: 3 }}><Bar pct={sp} label="Session minutes used" />
        <span className="xs">{!s.open ? <>Session: <b>{s.minutes} minutes</b> ready. It starts with your next message and comes back {s.windowHours} hours after it starts.</>
          : sp >= 100 ? <>Session: <b>all {s.minutes} minutes used</b> · CodeFix comes back at <b>{resetTime(s.resetsAt!)}</b></>
          : <>Session: <b>{s.used} of {s.minutes} minutes</b> used · {s.left} left · new session at {resetTime(s.resetsAt!)}</>}</span></div>}
      {w && <div className="stack" style={{ gap: 3 }}><Bar pct={wp} label="AI tokens used this week" />
        <span className="xs">This week: <b>{wp}%</b> of your AI tokens used ({tk(w.used)} of {tk(w.limit)}) · resets Monday at midnight{wp >= 100 && t.bonus > 0 ? <> · using your gift tokens</> : null}</span></div>}
    </div>
  );
}
function TokenBar({ t }: { t: Tokens }) {
  return <><DayBar t={t} /><Limits t={t} /></>;
}
function DayBar({ t }: { t: Tokens }) {
  if (t.daily == null) return <p className="xs muted" style={{ margin: 0 }}>AI tokens: no limit on your plan · {tk(t.used)} used today</p>;
  const pct = Math.min(100, Math.round((t.used / Math.max(1, t.daily)) * 100));
  const color = pct >= 100 ? (t.bonus > 0 ? "#e8a33c" : "#d9534f") : pct >= 80 ? "#e8a33c" : "#2e9e5b";
  return (
    <div className="stack" style={{ gap: 3, maxWidth: 520 }}>
      <div style={{ height: 6, borderRadius: 3, background: "rgba(128,128,128,.25)", overflow: "hidden" }} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="AI tokens used today">
        <div style={{ width: `${pct}%`, height: "100%", background: color }} />
      </div>
      <span className="xs">
        <b>{pct}%</b> of today&apos;s AI tokens used ({tk(t.used)} of {tk(t.daily)}) · resets {resetTime(t.resetsAt)}
        {t.bonus > 0 ? <> · <b>{tk(t.bonus)}</b> gift tokens left</> : null}
        {pct >= 100 && !t.bonus ? <> · <b>used up</b> — upgrade in Plans for more</> : pct >= 80 ? <> · running low</> : null}
      </span>
    </div>
  );
}
type Data = { onSale: boolean; ready: boolean; emailVerified: boolean; languages: string[]; designKinds?: { id: string; label: string }[];
  plan: { current: "free" | "hosting" | "student" | "pro"; name: string; paidUntil: string | null; daily: number; files: number; chars: number }; used: number; usage?: Tokens;
  chats: { id: string; title: string; mode: Mode; source: string; at: string }[]; sites: { id: string; domain: string }[];
  github: { login: string } | null; tokens: { id: string; name: string; last4: string; createdAt: string; lastUsedAt: string | null }[]; products: Product[];
  memory: { id: string; note: string; project?: string | null; at: string }[]; share?: boolean };
type Tab = "fix" | "teach" | "design" | "site" | "github" | "vscode" | "people" | "memory" | "plans" | "guests";
const TABS: Tab[] = ["fix", "teach", "design", "site", "github", "vscode", "people", "memory", "plans", "guests"];
type Pasted = { path: string; code: string };

const MAX_UPLOAD = 200_000;
const copyText = (t: string) => navigator.clipboard?.writeText(t).catch(() => {});
// Out of tokens, repairs or session minutes (the server answers 402 with limit + upgrade): say so and offer the plans,
// instead of a message that disappears. Other errors stay a toast.
const failed = (x: any, toast: (m: string) => void) => {
  if (x?.body?.limit && x.body.upgrade && window.confirm(`${x.message}.\n\nSee the Student and Pro plans now?`)) window.location.href = "/account/codefix?tab=plans";
  else toast(x.message);
};
const download = (name: string, code: string) => {
  const url = URL.createObjectURL(new Blob([code], { type: /\.svg$/i.test(name) ? "image/svg+xml" : "text/plain" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name.split("/").pop() || "fixed.txt" });
  a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
// What each design kind is good for, shown under the picker so a customer knows what they'll get.
const KIND_HINT: Record<string, string> = {
  website: "e.g. A website for my salon in Wuse with prices, a gallery and WhatsApp booking",
  landing: "e.g. A page for my new skincare product with a big Order on WhatsApp button",
  logo: "e.g. A logo for Ada's Kitchen, a Nigerian food business — warm colours, simple and modern",
  flyer: "e.g. A flyer for our Easter sale: 20% off all shoes, 18–21 April, 12 Aminu Kano Crescent",
  card: "e.g. A business card for Tunde Bello, plumber, 0803 000 0000, tundeplumbing.ng",
  social: "e.g. An Instagram post: Jollof Friday, buy 2 plates get a free drink",
  banner: "e.g. A Facebook cover for Royal Tailors — bespoke native wear, Abuja",
  app: "e.g. Screens for a savings app: welcome, my savings, add money",
  email: "e.g. An email telling customers our new branch in Lekki is open",
  dashboard: "e.g. A sales dashboard for my supermarket: today's sales, top products, stock running low",
  invoice: "e.g. An invoice from Bright Prints to Mr Okafor: 500 flyers ₦45,000, delivery ₦3,000",
  certificate: "e.g. A certificate of completion for our 6-week coding class",
  menu: "e.g. The menu for Mama Put Kitchen: rice, soups and swallow, drinks, open 8am–9pm",
};
const SOURCE: Record<string, string> = { web: "Website", vscode: "VS Code", github: "GitHub", chrome: "Chrome" };
const MODE: Record<Mode, string> = { fix: "Fix", teach: "Teach me", site: "My website", design: "Design" };

// Account → CodeFix: paste or upload code (or pick files on GitHub), get the problem, the fixed code as a before/after,
// how to test it, and with "Teach me" the lesson behind it. Fixes are suggestions; nothing is changed for the customer.
export default function CodeFix() {
  const { data, error, reload } = useApi<Data>("/api/account/codefix");
  const [tab, setTab] = useState<Tab>("fix");
  const [chat, setChat] = useState<Chat | null>(null);
  // ?tab=plans (links from the apps' menus) opens that tab; the guest-pass card can ask for Plans too.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab") as Tab | null;
    if (t && TABS.includes(t)) setTab(t);
    const on = (e: Event) => { setTab((e as CustomEvent).detail); setChat(null); };
    document.addEventListener("cfx-tab", on); return () => document.removeEventListener("cfx-tab", on);
  }, []);
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  const left = Math.max(0, data.plan.daily - data.used);
  const openChat = async (id: string) => {
    const c = await api<Chat>("GET", `/api/account/codefix/chats/${id}`);
    setChat(c); setTab(c.source === "github" ? "github" : c.mode);
    setTimeout(() => document.getElementById("cf-chat")?.scrollIntoView({ behavior: "smooth" }), 50);
  };
  const tabBtn = (id: Tab, label: string) => <button type="button" className={`btn sm ${tab === id ? "primary" : "ghost"}`} onClick={() => { setTab(id); if (id !== tab) setChat(null); }}>{label}</button>;

  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <h1 style={{ fontSize: 30, margin: 0 }}>CodeFix</h1>
          <AccountMenu go={(t) => { setTab(t); setChat(null); }} />
        </div>
        <p className="soft small cfx-intro">Paste your code and the error. CodeFix finds the problem, gives you the corrected code with every change shown, and tells you how to test it. <b>Teach me</b> also explains why, so you learn as you fix. <b>Design</b> builds or improves how a page looks. CodeFix knows every programming language and remembers your project as it works. Works here, in VS Code, in Chrome and on GitHub. Passwords and keys in your code are hidden before the AI sees it.</p>
        {!data.onSale ? <p className="muted small" style={{ margin: 0 }}>CodeFix opens soon.</p>
          : <><p className="small" style={{ margin: 0 }}><b>{left}</b> of {data.plan.daily} repairs left today · {data.plan.name} · up to {data.plan.files} files and {data.plan.chars.toLocaleString("en")} characters at a time.</p>{data.usage && <TokenBar t={data.usage} />}</>}
        {data.onSale && !data.emailVerified && <div className="banner warn small">Confirm your account email first (check your inbox), then come back.</div>}
        {data.onSale && !data.ready && <div className="banner warn small">CodeFix is resting right now. Please try again later.</div>}
      </div>
      {data.onSale && (
        <>
          <div className="row cfx-tabs" style={{ gap: 6, flexWrap: "wrap" }}>
            {tabBtn("fix", "Fix my code")}{tabBtn("teach", "Teach me")}{tabBtn("design", "Design")}{tabBtn("site", "My website")}{tabBtn("github", data.github ? "GitHub ✓" : "GitHub")}{tabBtn("vscode", "VS Code")}{tabBtn("people", "Test with people")}{tabBtn("memory", `Memory${data.memory.length ? ` (${data.memory.length})` : ""}`)}{tabBtn("plans", "Plans")}{tabBtn("guests", "Guest passes")}
          </div>
          {(tab === "fix" || tab === "teach" || tab === "design") && !chat && <AskForm mode={tab} data={data} onDone={(c) => { setChat(c); reload(); }} />}
          {tab === "site" && !chat && <SiteForm data={data} onDone={(c) => { setChat(c); reload(); }} />}
          {tab === "github" && !chat && <GithubTab data={data} reload={reload} onDone={(c) => { setChat(c); reload(); }} />}
          {tab === "vscode" && <VsCodeTab data={data} reload={reload} />}
          {tab === "people" && <UsabilityTab />}
          {tab === "plans" && <Plans data={data} />}
          {tab === "memory" && <MemoryTab data={data} reload={reload} />}
          {tab === "guests" && <GuestPasses />}
          {chat && tab !== "vscode" && tab !== "plans" && tab !== "memory" && tab !== "people" && tab !== "guests" && <ChatView chat={chat} data={data} onNew={() => setChat(null)} onUpdate={(c) => { setChat(c); reload(); }} />}
          {data.chats.length > 0 && tab !== "vscode" && tab !== "plans" && tab !== "memory" && tab !== "people" && tab !== "guests" && (
            <div className="card stack" style={{ gap: 6 }}>
              <b>Your recent repairs</b>
              {data.chats.map((c) => (
                <div key={c.id} className="row between" style={{ gap: 8 }}>
                  <a href="#" onClick={(e) => { e.preventDefault(); openChat(c.id).catch(() => {}); }} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.title}</a>
                  <span className="xs muted" style={{ whiteSpace: "nowrap" }}>{MODE[c.mode]} · {SOURCE[c.source] ?? c.source} · {date(c.at)}
                    <button className="btn sm ghost" style={{ marginLeft: 6 }} onClick={async () => { if (!confirm("Delete this conversation?")) return; await api("DELETE", `/api/account/codefix/chats/${c.id}`); if (chat?.id === c.id) setChat(null); reload(); }}>Delete</button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

// Pictures (screenshots, designs, photos of an error): made smaller in the browser first (longest side 1568 px,
// JPEG), so they upload fast and cost fewer tokens. At most 3 a message.
type Picture = { name: string; type: "image/jpeg"; data: string; url: string };
const MAX_PICTURES = 3;
function shrinkPicture(file: File): Promise<Picture> {
  return new Promise((resolve, reject) => {
    const src = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1568 / Math.max(img.width, img.height)), w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(src);
      let url = c.toDataURL("image/jpeg", 0.85);
      if (url.length > 2_700_000) url = c.toDataURL("image/jpeg", 0.6);
      resolve({ name: (file.name || "screenshot").slice(0, 100), type: "image/jpeg", data: url.slice(url.indexOf(",") + 1), url });
    };
    img.onerror = () => { URL.revokeObjectURL(src); reject(new Error(`${file.name || "That picture"} couldn't be opened (use PNG, JPG, WebP or GIF)`)); };
    img.src = src;
  });
}
const isPicture = (f: File) => f.type.startsWith("image/") && !/svg/.test(f.type);

function PicturesRow({ pictures, setPictures }: { pictures: Picture[]; setPictures: (p: Picture[]) => void }) {
  if (!pictures.length) return null;
  return (
    <div className="row" style={{ gap: 8, flexWrap: "wrap" }} aria-label="Pictures going with this message">
      {pictures.map((p, i) => (
        <span key={i} className="row" style={{ gap: 6, alignItems: "center", border: "1px solid var(--border, #ccc)", borderRadius: 8, padding: "2px 6px 2px 2px" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.url} alt="" width={36} height={36} style={{ objectFit: "cover", borderRadius: 6 }} />
          <span className="xs">{p.name}</span>
          <button type="button" className="btn sm ghost" aria-label={`Remove ${p.name}`} onClick={() => setPictures(pictures.filter((_, k) => k !== i))}>×</button>
        </span>
      ))}
    </div>
  );
}

// Paste boxes plus file upload. Each file keeps its name so the fix comes back for the same file.
function FilesInput({ files, setFiles, max, onPictures }: { files: Pasted[]; setFiles: (f: Pasted[]) => void; max: number; onPictures?: (f: File[]) => void }) {
  const toast = useToast();
  const upload = async (list: FileList | null) => {
    if (!list) return;
    const add: Pasted[] = [];
    const pics = Array.from(list).filter(isPicture);
    if (pics.length && onPictures) onPictures(pics);
    for (const f of Array.from(list)) {
      if (onPictures && isPicture(f)) continue;
      if (f.size > MAX_UPLOAD) { toast(`${f.name} is too big (over 200 KB)`); continue; }
      add.push({ path: f.name, code: await f.text() });
    }
    const all = [...files.filter((x) => x.code.trim() || x.path !== "snippet"), ...add];
    if (all.length > max) toast(`Your plan takes ${max} files at a time — the first ${max} were kept`);
    setFiles(all.slice(0, max));
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      {files.map((f, i) => (
        <div key={i} className="stack" style={{ gap: 4 }}>
          <div className="row" style={{ gap: 6 }}>
            <input value={f.path} onChange={(e) => setFiles(files.map((x, k) => (k === i ? { ...x, path: e.target.value } : x)))} placeholder="File name, like index.php" style={{ maxWidth: 280 }} aria-label="File name" />
            {files.length > 1 && <button type="button" className="btn sm ghost" onClick={() => setFiles(files.filter((_, k) => k !== i))}>Remove</button>}
          </div>
          <textarea value={f.code} onChange={(e) => setFiles(files.map((x, k) => (k === i ? { ...x, code: e.target.value } : x)))} rows={10} spellCheck={false}
            placeholder="Paste your code here" style={{ fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontSize: 13 }} aria-label={`Code of ${f.path}`} />
        </div>
      ))}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <label className="btn sm ghost" style={{ cursor: "pointer" }}>📎 Add files<input type="file" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ""; }} /></label>
        {onPictures && <label className="btn sm ghost" style={{ cursor: "pointer" }} title="A screenshot, a design to copy, or a photo of the error">🖼 Add a picture<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={(e) => { onPictures(Array.from(e.target.files ?? [])); e.target.value = ""; }} /></label>}
        {files.length < max && <button type="button" className="btn sm ghost" onClick={() => setFiles([...files, { path: files.length ? `file${files.length + 1}` : "snippet", code: "" }])}>+ Paste code as a file</button>}
        <span className="xs muted">Up to {max} files.</span>
      </div>
    </div>
  );
}

// Plan first (like VS Code 0.8.0): a big job comes back as a plan with "Yes, build it". On unless they switch it off.
const PLAN_KEY = "cfx-plan-first";
const planFirstOn = () => { try { return localStorage.getItem(PLAN_KEY) !== "0"; } catch { return true; } };
// What this website can do with an answer: CodeFix looks around only in a GitHub repository (the website has no folder).
const feats = (github: boolean) => ["tasks", "recommend", "question", ...(planFirstOn() ? ["planFirst"] : []), ...(github ? ["look"] : [])];
const LOOKED = "(CodeFix looked: ";
// CodeFix asked to look around the GitHub repository (search, read, list): do it and ask again, 4 times in a row at most.
async function lookLoop(chat: Chat): Promise<Chat> {
  let looked = "";
  for (let round = 0; round < 4 && chat.github && !chat.github.build; round++) {
    const last = chat.messages[chat.messages.length - 1];
    if (!last || last.role !== "assistant" || !last.answer.look?.length || last.answer.files.length) break;
    const r = await api<{ text: string; steps: { what: string }[] }>("POST", `/api/account/codefix/chats/${chat.id}/look`, { look: last.answer.look.slice(0, 6) });
    looked = ((looked ? looked + "\n\n" : "") + r.text).slice(-70_000);
    await api("POST", "/api/account/codefix", { mode: chat.mode === "site" ? "fix" : chat.mode, chatId: chat.id, question: (LOOKED + r.steps.map((x) => x.what).join(" · ") + ")").slice(0, 4000), looked, reply: replyLang(), features: feats(true) });
    chat = await api<Chat>("GET", `/api/account/codefix/chats/${chat.id}`);
  }
  return chat;
}
function PlanFirstToggle() {
  const [on, setOn] = useState(true);
  useEffect(() => setOn(planFirstOn()), []);
  return (
    <label className="xs row" style={{ gap: 6, alignItems: "center", cursor: "pointer" }} title="For a job that writes several files, CodeFix shows the files, steps and commands first and waits for Yes, build it">
      <input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); try { localStorage.setItem(PLAN_KEY, e.target.checked ? "1" : "0"); } catch {} }} /> Show me the plan first for big jobs
    </label>
  );
}

function AskForm({ mode, data, onDone, chatId, github = false }: { mode: "fix" | "teach" | "design"; data: Data; onDone: (c: Chat) => void; chatId?: string; github?: boolean }) {
  // One box, like a chat: say what you need in your own words (an error, an idea, a question) or paste code. CodeFix
  // works out the language itself and, for something new, picks how to build it and says why.
  const toast = useToast();
  const [files, setFiles] = useState<Pasted[]>([]);
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState("");
  const addPictures = async (list: File[]) => {
    const room = MAX_PICTURES - pictures.length;
    if (list.length > room) toast(`Up to ${MAX_PICTURES} pictures a message`);
    const add: Picture[] = [];
    for (const f of list.slice(0, Math.max(0, room))) { try { add.push(await shrinkPicture(f)); } catch (x: any) { toast(x.message); } }
    if (add.length) setPictures((p) => [...p, ...add].slice(0, MAX_PICTURES));
  };
  const send = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const t = text.trim();
    const sendFiles = files.filter((f) => f.code.trim()).map((f) => ({ path: f.path.trim() || "snippet", code: f.code }));
    if (!t && !sendFiles.length && !pictures.length) return toast("Say what you need, paste your code, or add a picture");
    // Pasted code goes as a file (so it comes back fixed); a very long message goes as a file too.
    let question = t;
    if (!sendFiles.length && looksLikeCode(t)) { sendFiles.push({ path: "snippet", code: t }); question = ""; }
    else if (t.length > 4000) { sendFiles.push({ path: "message.txt", code: t }); question = "My full request is in message.txt."; }
    setBusy(true);
    try {
      const r = await api<{ chatId: string; continued?: boolean }>("POST", "/api/account/codefix", { mode, chatId, question, reply: replyLang(), files: sendFiles, features: feats(github), ...(kind ? { kind } : {}), ...(pictures.length ? { images: pictures.map(({ name, type, data }) => ({ name, type, data })) } : {}) });
      if (r.continued) toast("That conversation was full, so CodeFix carried on in a new one");
      onDone(await lookLoop(await api<Chat>("GET", `/api/account/codefix/chats/${r.chatId}`)));
      setFiles([]); setText(""); setPictures([]);
    } catch (x: any) { failed(x, toast); } finally { setBusy(false); }
  };
  const examples = mode === "design" && KIND_HINT[kind] ? KIND_HINT[kind] : mode === "design" ? "e.g. Build a website for my restaurant in Karu with a menu and WhatsApp orders — or paste your page and say: make it look professional on phones"
    : mode === "teach" ? "e.g. Paste your code and the error, and ask why it happens"
    : "Say what you need in your own words: paste an error or your code, describe a bug, or an idea like “build a booking app for my salon”. CodeFix works out the language and the best way to build it.";
  return (
    <form onSubmit={send} className="card stack" style={{ gap: 10 }}>
      {!chatId && <b>{mode === "teach" ? "Fix it and teach me why" : mode === "design" ? "Design or build a page or website" : "What do you need?"}</b>}
      {chatId && <b>Carry on: say what happened or what to do next</b>}
      {mode === "design" && !chatId && !!data.designKinds?.length && (
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }} role="group" aria-label="What to design">
          {[{ id: "", label: "Anything" }, ...data.designKinds].map((k) => (
            <button key={k.id} type="button" className={`btn sm ${kind === k.id ? "primary" : "ghost"}`} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>{k.label}</button>
          ))}
        </div>
      )}
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={chatId ? 4 : 7} placeholder={examples} aria-label="What you need"
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send(); }}
        onPaste={(e) => { const pics = Array.from(e.clipboardData.files).filter(isPicture); if (pics.length) { e.preventDefault(); addPictures(pics); } }}
        onDrop={(e) => { const pics = Array.from(e.dataTransfer.files).filter(isPicture); if (pics.length) { e.preventDefault(); addPictures(pics); } }}
        style={{ fontSize: 15, fontWeight: 600, border: "2px solid var(--accent, #2563eb)", borderRadius: 10, padding: "10px 12px" }} />
      <PicturesRow pictures={pictures} setPictures={setPictures} />
      <FilesInput files={files} setFiles={setFiles} max={data.plan.files} onPictures={addPictures} />
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button className="btn primary" disabled={busy || !data.ready || !data.emailVerified}>{busy ? "CodeFix is working… (up to a minute)" : chatId ? "Send" : mode === "teach" ? "Fix and explain" : mode === "design" ? "Design it" : "Send"}</button>
        <span className="xs muted">Ctrl+Enter sends. Any programming language — found automatically. Paste a screenshot (Ctrl+V) and CodeFix looks at it.</span>
        <PlanFirstToggle />
      </div>
    </form>
  );
}
const looksLikeCode = (t: string) => t.split("\n").length >= 3 && /[;{}<>()=$]/.test(t) && /(function|=>|<\?php|<\/?\w+|def |class |import |const |let |var |\$\w+|#include|SELECT |public )/i.test(t);

function SiteForm({ data, onDone, chatId, domain }: { data: Data; onDone: (c: Chat) => void; chatId?: string; domain?: string }) {
  const toast = useToast();
  const [siteId, setSiteId] = useState(data.sites[0]?.id ?? "");
  const [other, setOther] = useState(domain ?? "");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const where = chatId ? { domain } : siteId ? { siteId } : { domain: other };
      const r = await api<{ chatId: string }>("POST", "/api/account/codefix", { mode: "site", chatId, question, reply: replyLang(), ...where });
      onDone(await api<Chat>("GET", `/api/account/codefix/chats/${r.chatId}`));
      setQuestion("");
    } catch (x: any) { failed(x, toast); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={send} className="card stack" style={{ gap: 10 }}>
      {!chatId && (
        <>
          <b>Something wrong with my website</b>
          <span className="small soft">CodeFix checks your website first (or uses what the Website Doctor already knows), then tells you what&apos;s wrong and the exact steps to fix it on your hosting or WordPress.</span>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {data.sites.length > 0 && (
              <select value={siteId} onChange={(e) => setSiteId(e.target.value)} aria-label="Website" style={{ maxWidth: 280 }}>
                {data.sites.map((s) => <option key={s.id} value={s.id}>{s.domain}</option>)}
                <option value="">Another website…</option>
              </select>
            )}
            {!siteId && <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="mybusiness.com.ng" style={{ maxWidth: 280 }} aria-label="Website address" />}
          </div>
        </>
      )}
      <label className="stack" style={{ gap: 4 }}><span className="small">{chatId ? "Ask more about it" : "What's wrong?"}</span>
        <textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={3} placeholder="e.g. My site shows 'Error establishing a database connection' since yesterday" /></label>
      <div><button className="btn primary" disabled={busy || !question.trim() || !data.ready || !data.emailVerified}>{busy ? "Checking your website… (up to 2 minutes)" : chatId ? "Send" : "Check and tell me how to fix it"}</button></div>
    </form>
  );
}

function Diff({ rows }: { rows: Row[] }) {
  const bg = { "+": "rgba(34,160,90,.14)", "-": "rgba(210,60,60,.14)", " ": "transparent", "…": "rgba(127,127,127,.10)" } as const;
  return (
    <pre style={{ margin: 0, maxHeight: 520, overflow: "auto", fontSize: 12.5, lineHeight: 1.5, border: "1px solid var(--border)", borderRadius: 8, padding: 0 }}>
      {rows.map((r, i) => (
        <div key={i} style={{ background: bg[r.t], padding: "0 10px", whiteSpace: "pre", fontStyle: r.t === "…" ? "italic" : undefined, opacity: r.t === "…" ? 0.7 : 1 }}>
          <span aria-hidden style={{ display: "inline-block", width: 16, userSelect: "none", fontWeight: 700 }}>{r.t === "…" ? "" : r.t}</span>
          {r.t === "-" && <span className="sr-only">removed: </span>}{r.t === "+" && <span className="sr-only">added: </span>}{r.s || " "}
        </div>
      ))}
    </pre>
  );
}

// Designs (HTML pages and SVG logos) are shown as they look, in a sandboxed frame with no access to the account,
// and fixed-size designs (flyer, post, card…) can be saved as a PNG picture.
const isVisual = (p: string) => /\.(html?|svg)$/i.test(p);
function designSize(f: FixedFile): { w: number; h: number; fixed: boolean } {
  const m = /<meta[^>]+name=["']codefix-size["'][^>]+content=["'](\d{2,4})\s*[x×]\s*(\d{2,4})/i.exec(f.code) || /<meta[^>]+content=["'](\d{2,4})\s*[x×]\s*(\d{2,4})["'][^>]+name=["']codefix-size/i.exec(f.code);
  if (m) return { w: Math.min(+m[1], 4000), h: Math.min(+m[2], 4000), fixed: true };
  if (/\.svg$/i.test(f.path)) {
    const v = /viewBox=["'][\d.\s-]*?\s([\d.]+)\s+([\d.]+)["']/.exec(f.code);
    if (v) return { w: Math.round(+v[1]), h: Math.round(+v[2]), fixed: true };
    return { w: 512, h: 512, fixed: true };
  }
  return { w: 1280, h: 800, fixed: false };
}
// A website's own CSS and JS files are put inside the preview, so a multi-file site shows with its styles.
function inlineAssets(html: string, all: FixedFile[]): string {
  const find = (href: string) => { const n = href.replace(/^\.?\//, "").split(/[?#]/)[0]; return all.find((x) => x.path.replace(/^\.?\//, "") === n || x.path.endsWith("/" + n)); };
  return html
    .replace(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi, (tag) => { const h = /href=["']([^"']+)["']/i.exec(tag); const f = h && find(h[1]); return f ? `<style>${f.code.replace(/<\/style/gi, "<\\/style")}</style>` : tag; })
    .replace(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)><\/script>/gi, (tag, _a, src) => { const f = find(src); return f ? `<script>${f.code.replace(/<\/script/gi, "<\\/script")}</script>` : tag; });
}
async function toPng(f: FixedFile, w: number, h: number): Promise<string> {
  let src: string, scale = 1;
  if (/\.svg$/i.test(f.path)) { src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(f.code); scale = Math.max(1, Math.min(4, 1024 / Math.max(w, h))); }
  else {
    const doc = new DOMParser().parseFromString(f.code, "text/html");
    doc.querySelectorAll("script").forEach((s) => s.remove());
    const xhtml = new XMLSerializer().serializeToString(doc.documentElement);
    src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="100%" height="100%">${xhtml}</foreignObject></svg>`);
  }
  const img = new Image(); img.src = src; await img.decode();
  const c = document.createElement("canvas"); c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  const g = c.getContext("2d")!; g.scale(scale, scale); g.drawImage(img, 0, 0, w, h);
  return c.toDataURL("image/png");
}
function DesignPreview({ file, all }: { file: FixedFile; all: FixedFile[] }) {
  const toast = useToast();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const { w, h, fixed } = designSize(file);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth)); ro.observe(el); setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const scale = Math.min(1, width / w, fixed ? 640 / h : 1);
  const viewH = fixed ? h : 800;
  const svg = /\.svg$/i.test(file.path);
  const doc = svg ? `<!doctype html><html><body style="margin:0;display:grid;place-items:center;height:100vh;background:repeating-conic-gradient(#eee 0 25%,#fff 0 50%) 0 0/20px 20px">${file.code}</body></html>` : inlineAssets(file.code, all);
  const png = async () => {
    try {
      const url = await toPng(file, w, h);
      const a = Object.assign(document.createElement("a"), { href: url, download: (file.path.split("/").pop() || "design").replace(/\.\w+$/, "") + ".png" });
      a.click();
    } catch { toast("Couldn't make the picture in this browser. Download the file and open it in Chrome instead."); }
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div ref={box} style={{ width: "100%", border: "1px solid var(--border)", borderRadius: 8, background: "#f3f4f6", display: "flex", justifyContent: "center" }}>
        <div style={{ width: w * scale, height: viewH * scale, overflow: "hidden" }}>
          <iframe title={`Preview of ${file.path}`} srcDoc={doc} sandbox={fixed ? "" : "allow-scripts"} loading="lazy"
            style={{ width: w, height: viewH, border: 0, transform: `scale(${scale})`, transformOrigin: "0 0", background: "#fff", display: "block" }} />
        </div>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        {fixed && <button className="btn sm primary" onClick={png}>Download picture (PNG)</button>}
        <span className="xs muted">{fixed ? `${w} × ${h} px` : "Preview — the page as it looks on a computer. Download the files to put it online."}</span>
      </div>
    </div>
  );
}

// A big job's checklist, like Claude Code's: what's done (✓) and what's still to do, with how far the job has come.
function Tasks({ tasks }: { tasks: { done: boolean; text: string }[] }) {
  const done = tasks.filter((t) => t.done).length;
  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: 10, padding: "8px 12px" }}>
      <div className="row between" style={{ gap: 8 }}><b className="small">Tasks</b><span className="xs muted">{done} of {tasks.length} done</span></div>
      <div style={{ height: 4, borderRadius: 4, background: "var(--border)", margin: "6px 0 8px", overflow: "hidden" }}><div style={{ width: `${Math.round((done / tasks.length) * 100)}%`, height: "100%", background: "var(--accent, #2e9e5b)" }} /></div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }} className="small">
        {tasks.map((t, i) => <li key={i} style={{ display: "flex", gap: 8, padding: "2px 0", color: t.done ? "var(--muted)" : undefined }}>
          <span aria-hidden="true" style={{ color: t.done ? "#2e9e5b" : "var(--muted)", width: 14 }}>{t.done ? "✓" : "○"}</span>
          <span style={{ textDecoration: t.done ? "line-through" : undefined }}>{t.text}</span><span className="sr-only">{t.done ? " (done)" : " (to do)"}</span></li>)}
      </ul>
    </div>
  );
}

// CodeFix writes **bold**, `code` and ``` blocks (like the VS Code and Chrome apps show them); shown safely, never as HTML.
function Rich({ text }: { text: string }) {
  const inline = (t: string, k: string) => t.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((p, i) =>
    p.startsWith("`") && p.endsWith("`") && p.length > 2 ? <code key={k + i}>{p.slice(1, -1)}</code>
      : p.startsWith("**") && p.endsWith("**") && p.length > 4 ? <b key={k + i}>{p.slice(2, -2)}</b> : p);
  return <>{text.split(/```[\w+-]*\n?([\s\S]*?)```/g).map((part, i) => i % 2
    ? <pre key={i} style={{ margin: "6px 0", fontSize: 12.5, border: "1px solid var(--border)", borderRadius: 8, padding: 8, overflow: "auto" }}>{part.replace(/\n$/, "")}</pre>
    : <span key={i}>{inline(part, i + "-")}</span>)}</>;
}

function AnswerView({ a, onAsk }: { a: Answer; onAsk?: (text: string) => void }) {
  const toast = useToast();
  const [full, setFull] = useState<Record<string, boolean>>({});
  // How sure CodeFix is about the change it made (shown only when it changed code, so it never reads like a question).
  const conf = !a.files.length ? null : a.confidence === "high" ? ["ok", "✓ I'm confident in this fix"] : a.confidence === "medium" ? ["", "Fairly confident — give it a quick test"] : a.confidence === "low" ? ["warn", "Not fully sure — test it carefully"] : null;
  return (
    <div className="stack" style={{ gap: 10 }}>
      {!!a.searched?.length && <span className="xs muted">{a.searched.map((q) => `🔎 Searched Google: ${q.q}${q.n ? "" : " (nothing found)"}`).join(" · ")}</span>}
      {a.problem && <div>{(a.fix || a.files.length || a.steps || a.test) ? <b>The problem</b> : null}<p className="small" style={{ whiteSpace: "pre-wrap", margin: "4px 0 0" }}><Rich text={a.problem} /></p></div>}
      {!!a.tasks?.length && <Tasks tasks={a.tasks} />}
      {!!a.plan?.length && <div style={{ borderLeft: "3px solid var(--accent, #2563eb)", paddingLeft: 10 }}>
        <b className="small">The plan</b>
        <ol className="small" style={{ margin: "4px 0 0", paddingLeft: 18 }}>{a.plan.map((p) => <li key={p.path + p.what} style={{ margin: "2px 0" }}><code>{p.path}</code>{p.what ? <span className="soft"> — {p.what}</span> : null}</li>)}</ol>
      </div>}
      {a.fix && <div><b>The fix</b><p className="small" style={{ whiteSpace: "pre-wrap", margin: "4px 0 0" }}><Rich text={a.fix} /></p></div>}
      {a.steps && <div><b>Steps</b><p className="small" style={{ whiteSpace: "pre-wrap", margin: "4px 0 0" }}><Rich text={a.steps} /></p></div>}
      {a.files.map((f) => (
        <div key={f.path} className="stack" style={{ gap: 6 }}>
          <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className="small"><b>{f.path}</b>{f.isNew ? <span className="tag" style={{ marginLeft: 6 }}>new file</span> : null}{(() => { const e = a.edited?.find((x) => x.path === f.path); return e ? <span className="xs muted" style={{ marginLeft: 6 }}>edited in {e.changes} place{e.changes === 1 ? "" : "s"}</span> : null; })()}</span>
            <span className="row" style={{ gap: 6 }}>
              {isVisual(f.path) && <button className="btn sm ghost" onClick={() => setFull({ ...full, ["code:" + f.path]: !full["code:" + f.path] })}>{full["code:" + f.path] ? "Show design" : "Show code"}</button>}
              {f.diff && !f.isNew && (!isVisual(f.path) || full["code:" + f.path]) && <button className="btn sm ghost" onClick={() => setFull({ ...full, [f.path]: !full[f.path] })}>{full[f.path] ? "Show changes" : "Show whole file"}</button>}
              <button className="btn sm ghost" onClick={() => { copyText(f.code); toast("Copied"); }}>Copy</button>
              <button className="btn sm ghost" onClick={() => download(f.path, f.code)} title={/\.svg$/i.test(f.path) ? "Drag it into Figma, or open it in Adobe XD, Illustrator or Canva: every shape and text is editable" : undefined}>{/\.svg$/i.test(f.path) ? "Download for Figma / XD" : "Download"}</button>
            </span>
          </div>
          {isVisual(f.path) && !full["code:" + f.path] ? <DesignPreview file={f} all={a.files} />
            : f.diff && !f.isNew && !full[f.path] ? <Diff rows={f.diff} />
            : <pre style={{ margin: 0, maxHeight: 520, overflow: "auto", fontSize: 12.5, border: "1px solid var(--border)", borderRadius: 8, padding: 10 }}>{f.code}</pre>}
        </div>
      ))}
      {!!a.missing?.length && <span className="small"><span className="tag warn">Not written yet</span> {a.missing.join(", ")} <span className="soft">— say “continue” and CodeFix writes them.</span></span>}
      {!!a.recommend?.length && <div style={{ borderLeft: "3px solid #d97757", paddingLeft: 10 }}>
        <b className="small">CodeFix recommends</b>
        <ul className="small" style={{ margin: "4px 0 0", paddingLeft: 18 }}>{a.recommend.map((x) => <li key={x} style={{ margin: "2px 0" }}>{x}{onAsk && <> <button className="btn sm ghost" style={{ marginLeft: 4 }} onClick={() => onAsk(`Please do this: ${x}`)}>Do this</button></>}</li>)}</ul>
      </div>}
      {a.question && <div className="card stack" style={{ gap: 6, margin: 0, background: "var(--surface-2)" }}>
        <b className="small">{a.question.text}</b>
        {!!a.question.options.length && <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>{a.question.options.map((o, k) => <button key={o} type="button" className={`btn sm ${k === 0 ? "primary" : "ghost"}`} disabled={!onAsk} onClick={() => onAsk?.(o)}>{o}</button>)}</div>}
        {!onAsk && <span className="xs muted">Answer in the box below.</span>}
      </div>}
      {a.test && <div><b>How to test it</b><p className="small" style={{ whiteSpace: "pre-wrap", margin: "4px 0 0" }}><Rich text={a.test} /></p></div>}
      {a.lesson && <div className="banner" style={{ margin: 0 }}><b>Lesson</b><p className="small" style={{ whiteSpace: "pre-wrap", margin: "4px 0 0" }}><Rich text={a.lesson} /></p></div>}
      {!!a.sources?.length && <div><b>Sources</b><ul className="small" style={{ margin: "4px 0 0", paddingLeft: 18 }}>{a.sources.filter((x) => /^https?:\/\//.test(x.url)).map((x) => <li key={x.url}><a href={x.url} target="_blank" rel="noopener noreferrer nofollow">{x.title}</a> <span className="xs muted">{new URL(x.url).hostname}</span></li>)}</ul></div>}
      {!!a.remember?.length && <span className="xs muted">🧠 Remembered for next time: {a.remember.join(" · ")}</span>}
      {conf && <span className="small"><span className={`tag ${conf[0]}`}>{conf[1]}</span>{a.why ? <span className="soft"> {a.why}</span> : null}</span>}
      <span className="xs muted">Check the fix before you use it, and keep a copy of your old file.</span>
    </div>
  );
}

function ChatView({ chat, data, onNew, onUpdate }: { chat: Chat; data: Data; onNew: () => void; onUpdate: (c: Chat) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const lastFixed = [...chat.messages].reverse().find((m) => m.role === "assistant" && m.answer.files.length) as Extract<Msg, { role: "assistant" }> | undefined;
  const pr = async () => {
    setBusy(true);
    try { const r = await api<{ url: string }>("POST", `/api/account/codefix/chats/${chat.id}/pull-request`); onUpdate(await api<Chat>("GET", `/api/account/codefix/chats/${chat.id}`)); window.open(r.url, "_blank", "noopener"); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  // A design made as a web page can also come as an SVG that Figma and Adobe XD open as editable layers.
  const lastDesign = [...chat.messages].reverse().find((m) => m.role === "assistant") as Extract<Msg, { role: "assistant" }> | undefined;
  const canFigma = chat.mode === "design" && chat.source !== "github" && !!lastDesign?.answer.files.some((f) => /\.html?$/i.test(f.path)) && !lastDesign.answer.files.some((f) => /\.svg$/i.test(f.path));
  const figma = async () => {
    setBusy(true);
    try { await api("POST", "/api/account/codefix", { mode: "design", chatId: chat.id, question: "Make this design as an editable SVG file for Figma and Adobe XD (design.svg), the same size, layout, colours and text." }); onUpdate(await api<Chat>("GET", `/api/account/codefix/chats/${chat.id}`)); }
    catch (x: any) { failed(x, toast); } finally { setBusy(false); }
  };
  // "Do this" on one of CodeFix's recommendations asks for it in this chat.
  const doThis = async (question: string) => {
    if (busy) return;
    setBusy(true);
    try { await api("POST", "/api/account/codefix", { mode: chat.mode, chatId: chat.id, question, reply: replyLang(), features: feats(!!chat.github && !chat.github.build) }); onUpdate(await lookLoop(await api<Chat>("GET", `/api/account/codefix/chats/${chat.id}`))); }
    catch (x: any) { failed(x, toast); } finally { setBusy(false); }
  };
  const lastAt = chat.messages.length - 1;
  const siteDomain = chat.messages.find((m) => m.role === "user" && m.site)?.role === "user" ? (chat.messages.find((m) => m.role === "user" && m.site) as any).site.domain : undefined;
  return (
    <div id="cf-chat" className="stack" style={{ gap: 12 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <b>{chat.title}</b>
        <span className="row" style={{ gap: 6 }}>
          <span className="xs muted">{MODE[chat.mode]} · {SOURCE[chat.source]}{chat.github ? ` · ${chat.github.repo} (${chat.github.branch})` : ""}</span>
          <button className="btn sm ghost" onClick={onNew}>New repair</button>
        </span>
      </div>
      {chat.messages.map((m, i) => m.role === "user" ? (
        <div key={i} className="card stack" style={{ gap: 4, background: "var(--surface-2)" }}>
          <span className="xs muted">You · {date(m.at)}</span>
          {m.site && <span className="small">Website: <b>{m.site.domain}</b></span>}
          {m.question && (m.question.startsWith(LOOKED) ? <span className="xs muted">🔎 CodeFix looked around your repository: {m.question.slice(LOOKED.length, -1)}</span> : <span className="small" style={{ whiteSpace: "pre-wrap" }}>{m.question}</span>)}
          {m.error && <pre style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap" }}>{m.error}</pre>}
          {!!m.files?.length && <span className="xs muted">Files: {m.files.map((f) => f.path).join(", ")}</span>}
          {!!m.pictures && <span className="xs muted">🖼 {m.pictures} picture{m.pictures > 1 ? "s" : ""}</span>}
        </div>
      ) : (
        <div key={i} className="card stack" style={{ gap: 8 }}>
          <span className="xs muted">CodeFix · {date(m.at)}</span>
          <AnswerView a={m.answer} onAsk={i === lastAt && !chat.github?.build && chat.mode !== "site" && !busy ? doThis : undefined} />
          {m.published && <PublishedView p={m.published} />}
          <WorkedButton chatId={chat.id} at={i} worked={!!m.worked} share={data.share !== false} onDone={async () => onUpdate(await api<Chat>("GET", `/api/account/codefix/chats/${chat.id}`))} />
          {m.pr && <span className="small">Pull request opened: <a href={m.pr.url} target="_blank" rel="noopener noreferrer">#{m.pr.number}</a> — review it on GitHub, then merge it if it works.</span>}
        </div>
      ))}
      {canFigma && (
        <div className="card row between" style={{ gap: 8, flexWrap: "wrap" }}>
          <span className="small">Want to edit this in <b>Figma</b> or <b>Adobe XD</b>? CodeFix makes it as an SVG file that opens there with every shape and text editable.</span>
          <button className="btn ghost" disabled={busy} onClick={figma}>{busy ? "Making it…" : "Make a Figma / XD file"}</button>
        </div>
      )}
      {chat.github?.build && lastFixed && !lastFixed.published && (
        <div className="card row between" style={{ gap: 8, flexWrap: "wrap" }}>
          <span className="small">Put this website on GitHub as <b>{chat.github.build.name}</b> and switch on GitHub Pages.</span>
          <button className="btn primary" disabled={busy} onClick={async () => { setBusy(true); try { await api("POST", `/api/account/codefix/chats/${chat.id}/publish`); onUpdate(await api<Chat>("GET", `/api/account/codefix/chats/${chat.id}`)); } catch (x: any) { toast(x.message); } finally { setBusy(false); } }}>{busy ? "Publishing…" : "Publish to GitHub"}</button>
        </div>
      )}
      {chat.github && !chat.github.build && lastFixed && !lastFixed.pr && (
        <div className="card row between" style={{ gap: 8, flexWrap: "wrap" }}>
          <span className="small">Send this fix to <b>{chat.github.repo}</b> as a pull request. It goes on a new branch; your {chat.github.branch} branch isn&apos;t changed until you merge it.</span>
          <button className="btn primary" disabled={busy} onClick={pr}>{busy ? "Opening…" : "Open pull request"}</button>
        </div>
      )}
      {(chat.mode === "site"
        ? <SiteForm data={data} chatId={chat.id} domain={siteDomain} onDone={onUpdate} />
        : !chat.github?.build ? <AskForm mode={chat.mode} data={data} chatId={chat.id} github={!!chat.github} onDone={onUpdate} /> : null)}
    </div>
  );
}

function GithubTab({ data, reload, onDone }: { data: Data; reload: () => void; onDone: (c: Chat) => void }) {
  const toast = useToast();
  const [token, setToken] = useState("");
  const [repos, setRepos] = useState<{ name: string; private: boolean; branch: string }[] | null>(null);
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("");
  const [files, setFiles] = useState<{ path: string; size: number }[] | null>(null);
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [f, setF] = useState({ error: "", question: "", mode: "fix" as "fix" | "teach" | "design" });
  const [busy, setBusy] = useState("");
  const [site, setSite] = useState({ name: "", brief: "" });
  useEffect(() => {
    if (!data.github) return;
    api<{ repos: { name: string; private: boolean; branch: string }[] }>("GET", "/api/account/codefix/github/repos").then((r) => setRepos(r.repos)).catch((x) => toast(x.message));
  }, [data.github?.login]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (files ?? []).filter((x) => !filter || x.path.toLowerCase().includes(filter.toLowerCase())).slice(0, 200), [files, filter]);
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); try { await fn(); } catch (x: any) { toast(x.message); } finally { setBusy(""); } };

  if (!data.github) return (
    <form className="card stack" style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); run("connect", async () => { await api("PUT", "/api/account/codefix/github", { token }); setToken(""); toast("GitHub connected"); reload(); }); }}>
      <b>Connect GitHub</b>
      <span className="small soft">CodeFix reads the files you pick and sends the fix as a <b>pull request</b> on a new branch, so you review it before anything changes. It never pushes to your main branch.</span>
      <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
        <li>On GitHub open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">Settings → Developer settings → Fine-grained tokens → Generate new token</a>.</li>
        <li>Under <b>Repository access</b> choose only the repositories CodeFix may work on.</li>
        <li>Under <b>Permissions → Repository</b> set <b>Contents</b> and <b>Pull requests</b> to <b>Read and write</b>. To let CodeFix <b>build new websites</b> on your GitHub, choose <b>All repositories</b> above and also set <b>Administration</b> and <b>Pages</b> to <b>Read and write</b>.</li>
        <li>Generate the token and paste it below. We store it locked (encrypted); remove it here any time.</li>
      </ol>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" autoComplete="off" style={{ maxWidth: 360 }} aria-label="GitHub token" />
        <button className="btn primary" disabled={!token.trim() || busy === "connect"}>{busy === "connect" ? "Checking…" : "Connect"}</button>
      </div>
    </form>
  );

  const build = () => run("build", async () => {
    try {
      const r = await api<{ chatId: string }>("POST", "/api/account/codefix/github/build", site);
      onDone(await api<Chat>("GET", `/api/account/codefix/chats/${r.chatId}`)); setSite({ name: "", brief: "" });
    } catch (x: any) {
      const id = (x as { body?: { chatId?: string } }).body?.chatId; // the design was made but GitHub said no: open it
      if (id) onDone(await api<Chat>("GET", `/api/account/codefix/chats/${id}`));
      throw x;
    }
  });
  const fix = () => run("fix", async () => {
    const r = await api<{ chatId: string }>("POST", "/api/account/codefix/github/fix", { repo, branch, paths: picked, ...f, reply: replyLang(), features: feats(true) });
    onDone(await lookLoop(await api<Chat>("GET", `/api/account/codefix/chats/${r.chatId}`)));
  });
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <span className="small">Connected as <b>{data.github.login}</b></span>
        <button className="btn sm ghost" onClick={() => run("off", async () => { if (!confirm("Disconnect GitHub? The saved token is deleted.")) return; await api("DELETE", "/api/account/codefix/github"); reload(); })}>Disconnect</button>
      </div>
      <div className="stack" style={{ gap: 8, border: "1px solid var(--border)", borderRadius: 10, padding: 12 }}>
        <b>Build a new website and put it online</b>
        <span className="xs muted">CodeFix designs the whole website, creates a new public repository on your GitHub with it, and switches on GitHub Pages (free hosting at {data.github.login}.github.io/name). Uses one repair. Your other repositories aren&apos;t touched.</span>
        <input value={site.name} onChange={(e) => setSite({ ...site, name: e.target.value.replace(/[^A-Za-z0-9_.-]/g, "-") })} placeholder="Repository name, e.g. mama-put-kitchen" aria-label="Repository name" style={{ maxWidth: 360 }} />
        <textarea value={site.brief} onChange={(e) => setSite({ ...site, brief: e.target.value })} rows={4} aria-label="Describe the website"
          placeholder="e.g. A website for Mama Put Kitchen, a restaurant in Karu, Nasarawa. Pages: home, menu with naira prices, about, contact. WhatsApp 0800 000 0000 for orders. Warm orange and green colours." />
        <span><button className="btn primary" disabled={site.name.length < 1 || site.brief.trim().length < 10 || busy === "build" || !data.ready || !data.emailVerified} onClick={build}>{busy === "build" ? "Building and publishing… (1–2 minutes)" : "Build and publish"}</button></span>
      </div>
      <b className="small">Fix files in a repository</b>
      {repos === null ? <span className="muted small">Loading your repositories…</span> : !repos.length ? <span className="small">The token can&apos;t see any repository yet. On GitHub, give it access to the repositories you want fixed.</span> : (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <select value={repo} aria-label="Repository" style={{ maxWidth: 320 }} onChange={(e) => { const r = repos.find((x) => x.name === e.target.value); setRepo(e.target.value); setBranch(r?.branch ?? ""); setFiles(null); setPicked([]); }}>
            <option value="">Choose a repository</option>
            {repos.map((r) => <option key={r.name} value={r.name}>{r.name}{r.private ? " (private)" : ""}</option>)}
          </select>
          {repo && <input value={branch} onChange={(e) => { setBranch(e.target.value); setFiles(null); setPicked([]); }} placeholder="branch" style={{ maxWidth: 160 }} aria-label="Branch" />}
          {repo && <button className="btn sm ghost" disabled={!branch || busy === "files"} onClick={() => run("files", async () => { setFiles((await api<{ files: { path: string; size: number }[] }>("GET", `/api/account/codefix/github/files?repo=${encodeURIComponent(repo)}&branch=${encodeURIComponent(branch)}`)).files); })}>{busy === "files" ? "Loading…" : "Show files"}</button>}
        </div>
      )}
      {files && (
        <>
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Search ${files.length} files`} aria-label="Search files" />
          <div style={{ maxHeight: 260, overflow: "auto", border: "1px solid var(--border)", borderRadius: 8, padding: 8 }} className="stack">
            {shown.map((x) => (
              <label key={x.path} className="row small" style={{ gap: 6 }}>
                <input type="checkbox" checked={picked.includes(x.path)} onChange={(e) => {
                  if (e.target.checked && picked.length >= data.plan.files) { toast(`Your plan fixes ${data.plan.files} files at a time`); return; }
                  setPicked(e.target.checked ? [...picked, x.path] : picked.filter((p) => p !== x.path));
                }} />
                <span style={{ fontFamily: "ui-monospace, Menlo, Consolas, monospace" }}>{x.path}</span><span className="xs muted">{(x.size / 1024).toFixed(1)} KB</span>
              </label>
            ))}
            {files.length > shown.length && <span className="xs muted">Search to see more files.</span>}
          </div>
          <span className="xs muted">{picked.length} of up to {data.plan.files} files chosen.</span>
          <textarea value={f.error} onChange={(e) => setF({ ...f, error: e.target.value })} rows={3} placeholder="The error message (copy it exactly)" style={{ fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontSize: 13 }} aria-label="Error message" />
          <input value={f.question} onChange={(e) => setF({ ...f, question: e.target.value })} placeholder="What should happen, or what's wrong" aria-label="What's wrong" />
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as "fix" | "teach" | "design" })} aria-label="Mode" style={{ maxWidth: 200 }}>
              <option value="fix">Fix it</option><option value="teach">Fix it and teach me why</option><option value="design">Improve the design</option>
            </select>
            <button className="btn primary" disabled={!picked.length || busy === "fix" || !data.ready || !data.emailVerified} onClick={fix}>{busy === "fix" ? "CodeFix is working… (up to a minute)" : "Fix these files"}</button>
          </div>
        </>
      )}
    </div>
  );
}

function VsCodeTab({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const [name, setName] = useState("My laptop");
  const [shown, setShown] = useState("");
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <b>CodeFix in VS Code</b>
      <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
        <li>Install the <a href="https://marketplace.visualstudio.com/items?itemName=royalmancloud.royalman-codefix" target="_blank" rel="noopener noreferrer"><b>Royalman CodeFix</b> extension</a>, or in VS Code open Extensions (Ctrl+Shift+X), search <b>Royalman CodeFix</b> and press Install.</li>
        <li>Click the <b>CodeFix</b> icon (<code>&lt;/&gt;</code>) on the left side of VS Code and press <b>Sign in with Royalman Cloud</b>. Your browser opens: press <b>Connect VS Code</b>, then allow it to open VS Code.</li>
        <li>Open the file with the problem, type what&apos;s wrong in the CodeFix chat (or just press <b>Send</b>) and press <b>Apply fix</b> on the answer. Ctrl+Z undoes it.</li>
      </ol>
      <span className="xs muted">Each connected VS Code or Chrome shows below as a key. A key can only ask for repairs: it can&apos;t open your account, pay or change anything. Remove one to disconnect that computer. Repairs from VS Code count in the same daily allowance. You can also make a key here and paste it in VS Code (CodeFix: Paste a key instead of signing in).</span>
      {shown && (
        <div className="banner stack" style={{ gap: 6, margin: 0 }}>
          <span className="small"><b>Your new key — copy it now.</b> For your safety it won&apos;t be shown again.</span>
          <code style={{ wordBreak: "break-all" }}>{shown}</code>
          <div><button className="btn sm" onClick={() => { copyText(shown); toast("Copied"); }}>Copy</button> <button className="btn sm ghost" onClick={() => setShown("")}>I&apos;ve saved it</button></div>
        </div>
      )}
      {data.tokens.map((t) => (
        <div key={t.id} className="row between small" style={{ gap: 8 }}>
          <span><b>{t.name}</b> · cfx_…{t.last4} · made {date(t.createdAt)}{t.lastUsedAt ? ` · last used ${date(t.lastUsedAt)}` : " · not used yet"}</span>
          <button className="btn sm ghost" onClick={async () => { if (!confirm(`Remove the key "${t.name}"? VS Code using it stops working.`)) return; await api("DELETE", `/api/account/codefix/tokens/${t.id}`); reload(); }}>Remove</button>
        </div>
      ))}
      <form className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={async (e) => { e.preventDefault(); try { const r = await api<{ token: string }>("POST", "/api/account/codefix/tokens", { name }); setShown(r.token); reload(); } catch (x: any) { toast(x.message); } }}>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Key name, like My laptop" style={{ maxWidth: 240 }} aria-label="Key name" />
        <button className="btn primary" disabled={!name.trim()}>Make a key</button>
      </form>
    </div>
  );
}

function Plans({ data }: { data: Data }) {
  const toast = useToast();
  const [cycle, setCycle] = useState<"monthly" | "annual">("monthly");
  const buy = (x: Product) => {
    cart.add({ kind: "dev_plan", productId: x.id, cycle, price: cycle === "annual" ? x.annual : x.monthly, label: `${x.name} · ${cycle === "annual" ? "1 year" : "1 month"}` });
    toast("Added to cart — pay to switch it on");
    window.location.href = "/cart";
  };
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <span><b>Your plan: {data.plan.name}</b>{data.plan.paidUntil ? <span className="xs muted"> · until {date(data.plan.paidUntil)}</span> : null}</span>
        <span className="small">{data.plan.daily} repairs a day{data.usage?.daily != null ? ` · ${tk(data.usage.daily)} AI tokens a day` : data.usage ? " · no token limit" : ""} · {data.plan.files} files · {data.plan.chars.toLocaleString("en")} characters at a time</span>
      </div>
      {data.plan.current !== "pro" && (
        <>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className={`btn sm ${cycle === "monthly" ? "primary" : "ghost"}`} onClick={() => setCycle("monthly")}>Monthly</button>
            <button type="button" className={`btn sm ${cycle === "annual" ? "primary" : "ghost"}`} onClick={() => setCycle("annual")}>Yearly (2 months free)</button>
          </div>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
            {data.products.filter((x) => x.onSale && !(data.plan.current === "student" && x.id === "codefix_student")).map((x) => (
              <div key={x.id} className="card stack" style={{ gap: 6 }}>
                <b>{x.name}</b>
                <span style={{ fontSize: 22 }}>{ngn(cycle === "annual" ? x.annual : x.monthly)}<span className="small muted">/{cycle === "annual" ? "year" : "month"}</span></span>
                <span className="small soft">{x.description}</span>
                <span className="small">{x.limits.daily} repairs a day{x.limits.tokens ? ` · ${tk(x.limits.tokens)} AI tokens a day` : ""} · {x.limits.files} files · {x.limits.chars.toLocaleString("en")} characters at a time</span>
                <button className="btn primary" onClick={() => buy(x)}>Choose {x.name.replace(/^CodeFix\s*/i, "")}</button>
              </div>
            ))}
          </div>
        </>
      )}
      {data.usage && <TokenBar t={data.usage} />}
      <span className="xs muted">Every account gets free repairs and AI tokens each day, plus a one-time gift of extra tokens; customers with active hosting get more. A token is about 4 letters of code or text, in and out. Use resets at midnight (Lagos time).</span>
    </div>
  );
}

// "It worked": CodeFix remembers what fixed it (for this customer) and, unless sharing is off, learns a short lesson
// in general words that helps the next person with the same problem.
function WorkedButton({ chatId, at, worked, share, onDone }: { chatId: string; at: number; worked: boolean; share: boolean; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (worked) return <span className="xs muted">✓ You said this worked — thank you{share ? ", CodeFix learned from it" : ""}.</span>;
  const press = async () => {
    setBusy(true);
    try {
      const r = await api<{ shared?: boolean; remembered?: string[] }>("POST", `/api/account/codefix/chats/${chatId}/worked`, { at });
      toast(r.shared ? "Thanks! CodeFix learned from this fix." : r.remembered?.length ? "Thanks! CodeFix will remember this fix for you." : "Thanks for letting us know!");
      onDone();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <span className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <button className="btn sm ghost" disabled={busy} onClick={press}>{busy ? "Saving…" : "👍 It worked"}</button>
      <span className="xs muted">Helps CodeFix get better{share ? " for everyone" : ""}.</span>
    </span>
  );
}

function MemoryTab({ data, reload }: { data: Data; reload: () => void }) {
  const toast = useToast();
  const forget = async (id?: string) => {
    if (!id && !confirm("Forget everything CodeFix remembers about your projects?")) return;
    try { await api("DELETE", id ? `/api/account/codefix/memory/${id}` : "/api/account/codefix/memory"); reload(); } catch (x: any) { toast(x.message); }
  };
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <b>What CodeFix remembers</b>
      <span className="small soft">As it works, CodeFix keeps short notes about you (your coding style) and about each project on its own (its folders, how it starts, its framework, what you&apos;re building) and uses them next time, here, in VS Code and in Chrome. It never keeps passwords, keys, emails, phone numbers or your code.</span>
      {!data.memory.length ? <span className="small muted">Nothing yet. Notes appear here after your next repairs.</span> : data.memory.map((m) => (
        <div key={m.id} className="row between" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 6 }}>
          <span className="small">{m.project ? <span className="tag" style={{ marginRight: 6 }}>{m.project}</span> : null}{m.note} <span className="xs muted">· {date(m.at)}</span></span>
          <button className="btn sm ghost" onClick={() => forget(m.id)}>Forget</button>
        </div>
      ))}
      {data.memory.length > 1 && <span><button className="btn sm ghost" onClick={() => forget()}>Forget everything</button></span>}
      <div className="stack" style={{ gap: 6, borderTop: "1px solid var(--border)", paddingTop: 10, marginTop: 4 }}>
        <b>Help CodeFix learn</b>
        <span className="small soft">When you press <b>It worked</b> on an answer, CodeFix writes a short lesson in general words, like &quot;Next.js build fails with &apos;window is not defined&apos;: load the library only in the browser&quot;, and uses it as a hint when someone else has the same problem. It never shares your code, file names, project name, name, email, phone number or keys, and nobody can see who a lesson came from. Lessons from others still help you if you switch this off.</span>
        <label className="row" style={{ gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={data.share !== false} onChange={async (e) => {
            const on = e.target.checked;
            if (!on && !confirm("Stop sharing? The lessons you have shared are deleted too.")) return;
            try { const r = await api<{ removed: number }>("PUT", "/api/account/codefix/sharing", { share: on }); toast(on ? "Sharing is on — thank you" : `Sharing is off${r.removed ? ` and your ${r.removed} lesson${r.removed > 1 ? "s were" : " was"} deleted` : ""}`); reload(); } catch (x: any) { toast(x.message); }
          }} />
          <span className="small">Share lessons from my fixes that worked</span>
        </label>
      </div>
    </div>
  );
}

function PublishedView({ p }: { p: Published }) {
  return (
    <div className="banner" style={{ margin: 0 }}>
      <b>Your website is on GitHub</b>
      <p className="small" style={{ margin: "4px 0 0" }}>Repository: <a href={p.url} target="_blank" rel="noopener noreferrer">{p.repo}</a></p>
      {p.pagesOn
        ? <p className="small" style={{ margin: "4px 0 0" }}>Live at <a href={p.pages} target="_blank" rel="noopener noreferrer">{p.pages}</a> — the first time it can take a minute or two to appear.</p>
        : <p className="small" style={{ margin: "4px 0 0" }}>To put it online: on GitHub open the repository → <b>Settings → Pages</b>, choose <b>Deploy from a branch</b>, branch <b>main</b>, folder <b>/ (root)</b>, and Save. It then appears at {p.pages}</p>}
      <p className="xs muted" style={{ margin: "4px 0 0" }}>Want your own domain (like mybusiness.com.ng)? Host it with Royalman: connect this repository in Hosting and every change you push goes live.</p>
    </div>
  );
}
