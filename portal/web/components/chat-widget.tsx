"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { getMe } from "@/lib/api";

// The "Ask us" chat bubble on every public page. The AI assistant answers at once; visitors can ask for a person
// (leaving a WhatsApp number or email). Signed-in customers use their account chat, so the team sees who they are.
// Hidden in My account (which has its own Help chat) and on checkout pages.
type Msg = { id: number; role: "customer" | "ai" | "staff" | "system"; body: string; author: string | null; created_at: string };
type View = { assistant: boolean; conversation: { id: string; status: string } | null; messages: Msg[] };

const TOKEN_KEY = "rc_chat_token";
function token() {
  try {
    let t = localStorage.getItem(TOKEN_KEY);
    if (!t) { const a = new Uint8Array(24); crypto.getRandomValues(a); t = Array.from(a, (b) => b.toString(16).padStart(2, "0")).join(""); localStorage.setItem(TOKEN_KEY, t); }
    return t;
  } catch { return ""; }
}

export function ChatWidget() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [human, setHuman] = useState<{ name: string; contact: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const hidden = path.startsWith("/account") || path.startsWith("/checkout") || path.startsWith("/status/");

  useEffect(() => { getMe().then((m) => setSignedIn(!!m)).catch(() => {}); }, []);
  const base = signedIn ? "/api/account/chat" : "/api/public/chat";
  const call = useCallback(async (method: string, url: string, body?: unknown) => {
    const res = await fetch(url, { method, credentials: "include", headers: { "content-type": "application/json", ...(signedIn ? {} : { "x-chat-token": token() }) }, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || "Something went wrong — try again, or WhatsApp us.");
    return j;
  }, [signedIn]);
  const load = useCallback(async () => { try { setView(await call("GET", base)); } catch { /* offline: keep what we have */ } }, [call, base]);

  useEffect(() => { if (!open) return; load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [open, load]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [view?.messages.length, busy, open]);

  if (hidden) return null;
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true); setErr(""); setText("");
    setView((v) => ({ assistant: v?.assistant ?? true, conversation: v?.conversation ?? null, messages: [...(v?.messages ?? []), { id: -Date.now(), role: "customer", body, author: null, created_at: new Date().toISOString() }] }));
    try { setView(await call("POST", `${base}/messages`, { body, ...(signedIn ? {} : { page: path }) })); }
    catch (x: any) { setErr(x.message); setText(body); }
    finally { setBusy(false); }
  };
  const askHuman = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErr("");
    try { setView(await call("POST", `${base}/human`, signedIn ? {} : human)); setHuman(null); }
    catch (x: any) { setErr(x.message); }
  };
  const status = view?.conversation?.status;
  const msgs = view?.messages ?? [];

  return (
    <>
      {!open && (
        <button className="chat-fab" onClick={() => setOpen(true)} aria-label="Ask us a question">
          <span aria-hidden="true">💬</span><span className="chat-fab-label">Ask us</span>
        </button>
      )}
      {open && (
        <div className="chat-panel" role="dialog" aria-label="Chat with Royalman Cloud">
          <div className="chat-head">
            <div><b>Royalman Cloud</b><div className="xs">{status === "human" ? "You’re chatting with our team" : status === "waiting" ? "A person from our team will reply here soon" : "Ada, our virtual assistant, replies instantly"}</div></div>
            <button className="chat-x" onClick={() => setOpen(false)} aria-label="Close chat">×</button>
          </div>
          <div className="chat-body" aria-live="polite">
            {!msgs.length && <div className="chat-msg ai"><b className="xs">Ada from Royalman</b>Hi, I’m Ada from Royalman 👋 Ask me anything — domains, hosting, websites, prices. I reply in seconds.</div>}
            {msgs.map((m) => <div key={m.id} className={`chat-msg ${m.role}`}>{(m.role === "staff" || m.role === "ai") && <b className="xs">{m.author || (m.role === "ai" ? "Ada from Royalman" : "Royalman team")}</b>}{m.body.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#+\s*/gm, "")}</div>)}
            {busy && status !== "human" && status !== "waiting" && <div className="chat-msg ai typing">Typing…</div>}
            <div ref={end} />
          </div>
          {human ? (
            <form className="chat-human" onSubmit={askHuman}>
              <div className="xs">So our team can reply, tell us:</div>
              <input className="input" required minLength={2} maxLength={80} placeholder="Your name" value={human.name} onChange={(e) => setHuman({ ...human, name: e.target.value })} />
              <input className="input" required minLength={5} maxLength={120} placeholder="WhatsApp number or email" value={human.contact} onChange={(e) => setHuman({ ...human, contact: e.target.value })} />
              <div className="row" style={{ gap: 6 }}><button className="btn sm primary">Send to the team</button><button type="button" className="btn sm ghost" onClick={() => setHuman(null)}>Back</button></div>
            </form>
          ) : (
            <>
              {err && <div className="chat-err" role="alert">{err}</div>}
              <form className="chat-input" onSubmit={send}>
                <input className="input" value={text} maxLength={2000} placeholder="Type your question…" onChange={(e) => setText(e.target.value)} aria-label="Your message" autoFocus />
                <button className="btn primary sm" disabled={busy || !text.trim()}>Send</button>
              </form>
              {status !== "waiting" && status !== "human" && (
                <button className="chat-person" onClick={() => (signedIn ? askHuman() : setHuman({ name: "", contact: "" }))}>Talk to a person</button>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
