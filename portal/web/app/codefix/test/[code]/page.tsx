"use client";
// A usability test (royalmancloud.com/codefix/test/<code>), for testers with no account: an optional 5-second test on
// a screenshot, then each task in turn — open the website, try it (timed), say if it worked, how easy it was and what
// got in the way — then one overall rating. The answers go to the business that made the test.
import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";

type Test = { title: string; intro: string | null; siteUrl: string | null; tasks: string[]; picture: boolean; pictureQuestion: string | null; open: boolean };
type TaskAnswer = { done: "yes" | "no" | "skipped"; ease: number | null; seconds: number; comment: string };
type Step = { kind: "intro" } | { kind: "five" } | { kind: "task"; i: number } | { kind: "end" } | { kind: "sent" };

const EASE = ["Very hard", "Hard", "OK", "Easy", "Very easy"];
const device = () => (typeof navigator === "undefined" ? undefined : /iPad|Tablet/i.test(navigator.userAgent) ? "tablet" : /Mobi|Android/i.test(navigator.userAgent) ? "phone" : "computer") as "phone" | "tablet" | "computer" | undefined;

function Scale({ value, onChange, label }: { value: number | null; onChange: (n: number) => void; label: string }) {
  return (
    <div className="row" style={{ gap: 6, flexWrap: "wrap" }} role="group" aria-label={label}>
      {EASE.map((t, k) => <button key={t} type="button" className={`btn sm ${value === k + 1 ? "primary" : "ghost"}`} aria-pressed={value === k + 1} onClick={() => onChange(k + 1)}>{k + 1} · {t}</button>)}
    </div>
  );
}

function FiveSeconds({ code, question, onDone }: { code: string; question: string; onDone: (answer: string) => void }) {
  const [phase, setPhase] = useState<"ready" | "show" | "ask">("ready");
  const [left, setLeft] = useState(5);
  const [answer, setAnswer] = useState("");
  useEffect(() => {
    if (phase !== "show") return;
    const t = setInterval(() => setLeft((n) => { if (n <= 1) { clearInterval(t); setPhase("ask"); return 0; } return n - 1; }), 1000);
    return () => clearInterval(t);
  }, [phase]);
  if (phase === "ready") return (
    <div className="card stack" style={{ gap: 10 }}>
      <b>First: a 5-second look</b>
      <p className="small" style={{ margin: 0 }}>A picture of a page will show for 5 seconds, then disappear. Just look at it naturally; afterwards you&apos;ll say what you remember.</p>
      <button className="btn primary" style={{ alignSelf: "flex-start" }} onClick={() => setPhase("show")}>Show the picture</button>
    </div>
  );
  if (phase === "show") return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="small"><b>{left}</b> second{left === 1 ? "" : "s"}…</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/public/codefix-test/${encodeURIComponent(code)}/picture`} alt="The page to look at for 5 seconds" style={{ width: "100%", maxHeight: "75vh", objectFit: "contain", border: "1px solid var(--border)", borderRadius: 8 }} />
    </div>
  );
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <b>{question}</b>
      <textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={3} maxLength={500} placeholder="Write what you remember, in your own words" autoFocus />
      <button className="btn primary" style={{ alignSelf: "flex-start" }} onClick={() => onDone(answer.trim())}>Next</button>
    </div>
  );
}

function TaskStep({ n, total, text, siteUrl, onDone }: { n: number; total: number; text: string; siteUrl: string | null; onDone: (a: TaskAnswer) => void }) {
  const started = useRef<number | null>(null);
  const [going, setGoing] = useState(false);
  const [a, setA] = useState<TaskAnswer | null>(null);
  const start = () => { started.current = Date.now(); setGoing(true); if (siteUrl) window.open(siteUrl, "_blank", "noopener"); };
  const finish = (done: TaskAnswer["done"]) => setA({ done, ease: null, comment: "", seconds: started.current ? Math.min(7200, Math.round((Date.now() - started.current) / 1000)) : 0 });
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <span className="xs muted">Task {n} of {total}</span>
      <b style={{ fontSize: 18 }}>{text}</b>
      {!going && !a && <>
        <p className="small" style={{ margin: 0 }}>{siteUrl ? "Press the button: the website opens in a new tab. Try the task there the way you normally would, then come back to this tab." : "Try the task the way you normally would, then come back here."}</p>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className="btn primary" onClick={start}>{siteUrl ? "Open the website and start" : "Start"}</button>
          <button className="btn ghost" onClick={() => onDone({ done: "skipped", ease: null, seconds: 0, comment: "" })}>Skip this task</button>
        </div>
      </>}
      {going && !a && <>
        <p className="small" style={{ margin: 0 }}>Take your time. When you&apos;re done (or stuck), tell us how it went:</p>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className="btn primary" onClick={() => finish("yes")}>✅ I did it</button>
          <button className="btn ghost" onClick={() => finish("no")}>❌ I couldn&apos;t do it</button>
          {siteUrl && <button className="btn ghost" onClick={() => window.open(siteUrl, "_blank", "noopener")}>Open the website again</button>}
        </div>
      </>}
      {a && <>
        <span className="small"><b>How easy was it?</b></span>
        <Scale value={a.ease} onChange={(ease) => setA({ ...a, ease })} label="How easy was it" />
        <label className="stack" style={{ gap: 4 }}><span className="small">{a.done === "yes" ? "Anything confusing or slow? (optional)" : "What got in the way? (optional)"}</span>
          <textarea value={a.comment} onChange={(e) => setA({ ...a, comment: e.target.value })} rows={3} maxLength={1000} placeholder="e.g. I couldn't find the pay button" /></label>
        <button className="btn primary" style={{ alignSelf: "flex-start" }} disabled={a.ease == null} onClick={() => onDone(a)}>{n === total ? "Next" : "Next task"}</button>
      </>}
    </div>
  );
}

export default function TesterPage() {
  const { code } = useParams<{ code: string }>();
  const [t, setT] = useState<Test | null | undefined>(undefined);
  const [err, setErr] = useState("");
  const [step, setStep] = useState<Step>({ kind: "intro" });
  const [name, setName] = useState("");
  const [five, setFive] = useState("");
  const [answers, setAnswers] = useState<TaskAnswer[]>([]);
  const [overall, setOverall] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Test>("GET", `/api/public/codefix-test/${encodeURIComponent(code)}`).then(setT).catch((x) => { setErr(x.message); setT(null); }); }, [code]);
  const firstTask = (): Step => (t!.tasks.length ? { kind: "task", i: 0 } : { kind: "end" });
  const send = async () => {
    setBusy(true); setErr("");
    try {
      await api("POST", `/api/public/codefix-test/${encodeURIComponent(code)}`, { tester: name.trim(), device: device(), five, tasks: answers, overall, comment: comment.trim() });
      setStep({ kind: "sent" });
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <main className="wrap section" style={{ maxWidth: 680 }}>
      <div className="stack" style={{ gap: 14 }}>
        <span className="xs muted">Usability test · Royalman CodeFix</span>
        {t === undefined && <p className="muted">Loading…</p>}
        {t === null && <div className="banner warn">{err || "This test link doesn't work — ask for a new one."}</div>}
        {t && !t.open && step.kind !== "sent" && <div className="card"><b>{t.title}</b><p className="small">This test is closed. Thank you for wanting to help!</p></div>}
        {t && t.open && step.kind === "intro" && (
          <div className="card stack" style={{ gap: 10 }}>
            <h1 style={{ fontSize: 26, margin: 0 }}>Help test: {t.title}</h1>
            {t.intro && <p className="small" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{t.intro}</p>}
            <p className="small" style={{ margin: 0 }}>It takes about 5 minutes. {t.tasks.length ? `You'll try ${t.tasks.length} thing${t.tasks.length > 1 ? "s" : ""} on the website and say how it went.` : ""} There are no wrong answers: we&apos;re testing the website, not you. Please be honest — what&apos;s hard for you is what needs fixing.</p>
            <label className="stack" style={{ gap: 4 }}><span className="small">Your first name (optional)</span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="given-name" style={{ maxWidth: 260 }} /></label>
            <button className="btn primary" style={{ alignSelf: "flex-start" }} onClick={() => setStep(t.picture ? { kind: "five" } : firstTask())}>Start</button>
            <span className="xs muted">Your answers go to the business that made this test. Don&apos;t type passwords or card details anywhere in it.</span>
          </div>
        )}
        {t && t.open && step.kind === "five" && <FiveSeconds code={code} question={t.pictureQuestion || "What do you remember? What is this page for, and who is it for?"} onDone={(a) => { setFive(a); setStep(firstTask()); }} />}
        {t && t.open && step.kind === "task" && (
          <TaskStep key={step.i} n={step.i + 1} total={t.tasks.length} text={t.tasks[step.i]} siteUrl={t.siteUrl}
            onDone={(a) => { const next = [...answers.slice(0, step.i), a]; setAnswers(next); setStep(step.i + 1 < t.tasks.length ? { kind: "task", i: step.i + 1 } : { kind: "end" }); }} />
        )}
        {t && t.open && step.kind === "end" && (
          <div className="card stack" style={{ gap: 10 }}>
            <b>Last thing: overall, how easy was the website to use?</b>
            <Scale value={overall} onChange={setOverall} label="Overall, how easy was it" />
            <label className="stack" style={{ gap: 4 }}><span className="small">Anything else you want them to know? (optional)</span>
              <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} maxLength={1500} /></label>
            {err && <div className="banner warn small">{err}</div>}
            <button className="btn primary" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={send}>{busy ? "Sending…" : "Send my answers"}</button>
          </div>
        )}
        {step.kind === "sent" && (
          <div className="card stack" style={{ gap: 8 }}>
            <b style={{ fontSize: 20 }}>Thank you{name.trim() ? `, ${name.trim()}` : ""}! 🙏</b>
            <p className="small" style={{ margin: 0 }}>Your answers were sent. They help make the website easier for everyone.</p>
            <span className="xs muted">Made with <a href="/codefix">Royalman CodeFix</a>, the AI coding assistant.</span>
          </div>
        )}
      </div>
    </main>
  );
}
