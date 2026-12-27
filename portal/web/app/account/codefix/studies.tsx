"use client";
// Account → CodeFix → Test with people: usability tests with real people. The owner writes tasks for their website or
// app (and, if they like, a 5-second test on a screenshot), shares the link, and sees how each task went: how many
// managed, how easy it was, how long it took and what testers said. CodeFix's AI sums up what to fix first.
import { useState } from "react";
import { api, date, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Study = { id: string; code: string; link: string; title: string; siteUrl: string | null; intro: string | null; tasks: string[]; picture: boolean; pictureQuestion: string | null; open: boolean; at: string; answers: number };
type TaskStat = { text: string; answers: number; done: number; failed: number; skipped: number; success: number | null; ease: number | null; seconds: number | null };
type Answer = { id: string; at: string; tester: string | null; device: string | null; five: string | null; tasks: { done: "yes" | "no" | "skipped"; ease: number | null; seconds: number; comment: string }[]; overall: number | null; comment: string | null };
type Summary = { summary: string; worked: string; problems: string; fixFirst: string; nextTest: string };
type Detail = { study: Study; stats: { answers: number; overall: number | null; tasks: TaskStat[] }; summary: Summary | null; summaryAnswers: number; answers: Answer[] };

const secs = (s: number | null) => (s == null ? "—" : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);
const DONE = { yes: "✅ Managed", no: "❌ Didn't manage", skipped: "⏭ Skipped" } as const;

// A screenshot for the 5-second test, made smaller in the browser (longest side 1568 px, JPEG).
function shrink(file: File): Promise<{ type: "image/jpeg"; data: string; url: string }> {
  return new Promise((resolve, reject) => {
    const src = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1568 / Math.max(img.width, img.height)), w = Math.round(img.width * k), h = Math.round(img.height * k);
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(src);
      const url = c.toDataURL("image/jpeg", 0.85);
      resolve({ type: "image/jpeg", data: url.slice(url.indexOf(",") + 1), url });
    };
    img.onerror = () => { URL.revokeObjectURL(src); reject(new Error("That picture couldn't be opened (use PNG, JPG or WebP)")); };
    img.src = src;
  });
}

function NewStudy({ onMade }: { onMade: (s: Study) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ title: "", siteUrl: "", intro: "", pictureQuestion: "What do you remember? What is this page for, and who is it for?" });
  const [tasks, setTasks] = useState<string[]>(["", ""]);
  const [pic, setPic] = useState<{ type: "image/jpeg"; data: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const make = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ study: Study }>("POST", "/api/account/codefix/studies", { title: f.title, siteUrl: f.siteUrl.trim() && !/^https?:\/\//i.test(f.siteUrl.trim()) ? `https://${f.siteUrl.trim()}` : f.siteUrl.trim(), intro: f.intro,
        tasks: tasks.map((t) => t.trim()).filter(Boolean), ...(pic ? { picture: { type: pic.type, data: pic.data }, pictureQuestion: f.pictureQuestion } : {}) });
      onMade(r.study);
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={make} className="card stack" style={{ gap: 10 }}>
      <b>New test</b>
      <label className="stack" style={{ gap: 4 }}><span className="small">Name of the test</span>
        <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Mama Put ordering, March" maxLength={120} required /></label>
      <label className="stack" style={{ gap: 4 }}><span className="small">Your website or app address (testers open it)</span>
        <input value={f.siteUrl} onChange={(e) => setF({ ...f, siteUrl: e.target.value })} placeholder="https://mybusiness.com.ng" maxLength={500} inputMode="url" /></label>
      <label className="stack" style={{ gap: 4 }}><span className="small">A word to your testers (optional)</span>
        <textarea value={f.intro} onChange={(e) => setF({ ...f, intro: e.target.value })} rows={2} maxLength={1000} placeholder="e.g. Imagine you are hungry at work and want lunch delivered." /></label>
      <div className="stack" style={{ gap: 6 }}>
        <span className="small"><b>Tasks</b> — things a real customer would want to do. Say the goal, not where to click (“Find the price of jollof rice”, not “Click Menu”).</span>
        {tasks.map((t, i) => (
          <div key={i} className="row" style={{ gap: 6 }}>
            <span className="small" style={{ width: 22 }}>{i + 1}.</span>
            <input value={t} onChange={(e) => setTasks(tasks.map((x, k) => (k === i ? e.target.value : x)))} maxLength={300} placeholder={i === 0 ? "Find the price of jollof rice" : i === 1 ? "Order one plate and get to the payment page" : "Another task"} aria-label={`Task ${i + 1}`} />
            {tasks.length > 1 && <button type="button" className="btn sm ghost" onClick={() => setTasks(tasks.filter((_, k) => k !== i))} aria-label={`Remove task ${i + 1}`}>×</button>}
          </div>
        ))}
        {tasks.length < 8 && <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => setTasks([...tasks, ""])}>+ Add a task</button>}
      </div>
      <div className="stack" style={{ gap: 6 }}>
        <span className="small"><b>5-second test</b> (optional): testers see a screenshot for 5 seconds, then say what they remember. It shows if your page says clearly what you do.</span>
        {pic ? (
          <div className="row" style={{ gap: 8, alignItems: "center" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={pic.url} alt="The screenshot for the 5-second test" style={{ width: 120, borderRadius: 6, border: "1px solid var(--border)" }} />
            <button type="button" className="btn sm ghost" onClick={() => setPic(null)}>Remove</button>
          </div>
        ) : <label className="btn sm ghost" style={{ cursor: "pointer", alignSelf: "flex-start" }}>🖼 Add a screenshot<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={async (e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) try { setPic(await shrink(file)); } catch (x: any) { toast(x.message); } }} /></label>}
        {pic && <label className="stack" style={{ gap: 4 }}><span className="small">Question after the 5 seconds</span>
          <input value={f.pictureQuestion} onChange={(e) => setF({ ...f, pictureQuestion: e.target.value })} maxLength={300} /></label>}
      </div>
      <button className="btn primary" disabled={busy} style={{ alignSelf: "flex-start" }}>{busy ? "Making it…" : "Make the test and get the link"}</button>
    </form>
  );
}

function Results({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
  const toast = useToast();
  const { data, reload } = useApi<Detail>(`/api/account/codefix/studies/${id}`);
  const [busy, setBusy] = useState("");
  if (!data) return <p className="muted">Loading…</p>;
  const s = data.study;
  const share = `Please help me test my website — it takes about 5 minutes and you don't need an account: ${s.link}`;
  const run = async (what: string, fn: () => Promise<unknown>) => { setBusy(what); try { await fn(); reload(); onChanged(); } catch (x: any) { toast(x.message); } finally { setBusy(""); } };
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <b>{s.title}</b>
        <span className="row" style={{ gap: 6 }}>
          <button className="btn sm ghost" disabled={!!busy} onClick={() => run("open", () => api("PATCH", `/api/account/codefix/studies/${s.id}`, { open: !s.open }))}>{s.open ? "Close the test" : "Open it again"}</button>
          <button className="btn sm ghost" onClick={onBack}>All tests</button>
        </span>
      </div>
      <div className="card stack" style={{ gap: 6 }}>
        <span className="small">{s.open ? "Share this link with 5 or more people who are like your customers (friends of customers, not your staff). Each person takes about 5 minutes." : "This test is closed: the link shows a thank-you message."}</span>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <input readOnly value={s.link} aria-label="Test link" style={{ maxWidth: 420 }} onFocus={(e) => e.target.select()} />
          <button className="btn sm ghost" onClick={() => { navigator.clipboard?.writeText(s.link); toast("Link copied"); }}>Copy link</button>
          <a className="btn sm ghost" href={`https://wa.me/?text=${encodeURIComponent(share)}`} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
        </div>
      </div>
      <div className="card stack" style={{ gap: 8 }}>
        <b>Results · {data.stats.answers} tester{data.stats.answers === 1 ? "" : "s"}{data.stats.overall != null ? ` · overall ${data.stats.overall} / 5` : ""}</b>
        {!data.stats.answers && <span className="small muted">No one has taken the test yet. Results show here as soon as someone does.</span>}
        {data.stats.answers > 0 && data.stats.answers < 5 && <span className="xs muted">With fewer than 5 testers, treat these as early signs.</span>}
        {data.stats.answers > 0 && data.stats.tasks.map((t, i) => (
          <div key={i} className="stack" style={{ gap: 3 }}>
            <span className="small"><b>{i + 1}. {t.text}</b></span>
            <div style={{ height: 8, borderRadius: 4, background: "rgba(128,128,128,.2)", overflow: "hidden", maxWidth: 420 }} role="img" aria-label={`${t.success ?? 0}% managed`}>
              <div style={{ width: `${t.success ?? 0}%`, height: "100%", background: (t.success ?? 0) >= 80 ? "#2e9e5b" : (t.success ?? 0) >= 50 ? "#e8a33c" : "#d9534f" }} />
            </div>
            <span className="xs">{t.success != null ? `${t.success}% managed` : "no one tried it"} ({t.done} managed, {t.failed} didn&apos;t, {t.skipped} skipped) · ease {t.ease ?? "—"} / 5 · usual time {secs(t.seconds)}</span>
          </div>
        ))}
      </div>
      {data.stats.answers > 0 && (
        <div className="card stack" style={{ gap: 8 }}>
          <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
            <b>What CodeFix found</b>
            <button className="btn sm primary" disabled={!!busy} onClick={() => run("sum", () => api("POST", `/api/account/codefix/studies/${s.id}/summary`))}>
              {busy === "sum" ? "Reading the answers…" : data.summary ? (data.summaryAnswers < data.stats.answers ? `Update with ${data.stats.answers - data.summaryAnswers} new answer${data.stats.answers - data.summaryAnswers > 1 ? "s" : ""}` : "Sum it up again") : "Sum it up with AI"}
            </button>
          </div>
          {!data.summary && <span className="small muted">CodeFix reads every answer and tells you what worked, what went wrong (most serious first) and what to fix first. Uses AI tokens like a repair.</span>}
          {data.summary && <>
            <span className="xs muted">From {data.summaryAnswers} tester{data.summaryAnswers === 1 ? "" : "s"}.</span>
            {([["summary", ""], ["worked", "What worked"], ["problems", "Problems"], ["fixFirst", "Fix first"], ["nextTest", "Next test"]] as const).map(([k, label]) => data.summary![k] && (
              <div key={k}>{label && <b>{label}</b>}<p className="small" style={{ whiteSpace: "pre-wrap", margin: "4px 0 0" }}>{data.summary![k]}</p></div>
            ))}
            <span className="xs muted">To fix something, copy it into CodeFix (Fix or Design) with your page.</span>
          </>}
        </div>
      )}
      {data.answers.length > 0 && (
        <div className="card stack" style={{ gap: 8 }}>
          <b>Every answer</b>
          {data.answers.map((a) => (
            <details key={a.id}>
              <summary className="small">{a.tester || "A tester"}{a.device ? ` · ${a.device}` : ""}{a.overall ? ` · ${a.overall} / 5` : ""} · {date(a.at)}</summary>
              <div className="stack" style={{ gap: 4, margin: "6px 0 6px 14px" }}>
                {a.five && <span className="small">5-second test: “{a.five}”</span>}
                {a.tasks.map((t, i) => <span key={i} className="small">{i + 1}. {DONE[t.done]}{t.ease ? ` · ease ${t.ease}/5` : ""}{t.seconds ? ` · ${secs(t.seconds)}` : ""}{t.comment ? ` — “${t.comment}”` : ""}</span>)}
                {a.comment && <span className="small">Overall: “{a.comment}”</span>}
              </div>
            </details>
          ))}
        </div>
      )}
      <button className="btn sm ghost" style={{ alignSelf: "flex-start" }} disabled={!!busy} onClick={async () => { if (!confirm("Delete this test and all its answers?")) return; await run("del", () => api("DELETE", `/api/account/codefix/studies/${s.id}`)); onBack(); }}>Delete this test</button>
    </div>
  );
}

export default function UsabilityTab() {
  const { data, reload } = useApi<{ studies: Study[] }>("/api/account/codefix/studies");
  const [open, setOpen] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  if (open) return <Results id={open} onBack={() => { setOpen(null); reload(); }} onChanged={reload} />;
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="card stack" style={{ gap: 6 }}>
        <b>Test with real people</b>
        <span className="small">Watch real customers try your website or app. Write a few tasks, share the link, and see who managed each one, how easy it was and how long it took, in their own words. CodeFix then tells you what to fix first. Testers don&apos;t need an account.</span>
      </div>
      {making ? <NewStudy onMade={(s) => { setMaking(false); reload(); setOpen(s.id); }} />
        : <button className="btn primary" style={{ alignSelf: "flex-start" }} onClick={() => setMaking(true)}>+ New test</button>}
      {!!data?.studies.length && (
        <div className="card stack" style={{ gap: 6 }}>
          <b>Your tests</b>
          {data.studies.map((s) => (
            <div key={s.id} className="row between" style={{ gap: 8 }}>
              <a href="#" onClick={(e) => { e.preventDefault(); setOpen(s.id); }}>{s.title}</a>
              <span className="xs muted" style={{ whiteSpace: "nowrap" }}>{s.answers} tester{s.answers === 1 ? "" : "s"} · {s.open ? "open" : "closed"} · {date(s.at)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
