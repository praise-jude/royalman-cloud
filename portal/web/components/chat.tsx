"use client";
// Help chat in My account: the AI assistant answers first; "Talk to a person" hands the chat to the Royalman team,
// who reply here from the admin dashboard's Live chat.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { COMPANY } from "@/lib/company";

type Msg = { id: number; role: "customer" | "ai" | "staff" | "system"; body: string; author: string | null; created_at: string };
type Chat = { assistant: boolean; conversation: { id: string; status: "ai" | "waiting" | "human" } | null; messages: Msg[] };

const WHO: Record<string, string> = { ai: "Ada from Royalman", staff: "Royalman team" };

export function HelpChat() {
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState<Omit<Chat, "messages"> | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const last = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  const take = useCallback((c: Chat, reset = false) => {
    setChat({ assistant: c.assistant, conversation: c.conversation });
    // Message ids only grow, so anything above the newest one shown is new. A chat the team closed stays on screen.
    if (reset) setMsgs(c.messages);
    else if (c.messages.length) setMsgs((m) => { const top = Math.max(0, ...m.map((x) => x.id)); return [...m, ...c.messages.filter((x) => x.id > top)]; });
    const top = c.messages.at(-1)?.id;
    if (reset) last.current = top ?? 0;
    else if (top) last.current = Math.max(last.current, top);
  }, []);

  const poll = useCallback(async () => {
    try { take(await api<Chat>("GET", `/api/account/chat?after=${last.current}`)); setErr(null); }
    catch (e: any) { setErr(e.message); }
  }, [take]);

  useEffect(() => {
    if (!open) return;
    api<Chat>("GET", "/api/account/chat").then((c) => take(c, true)).catch((e) => setErr(e.message));
    const t = setInterval(poll, 3000);
    return () => clearInterval(t);
  }, [open, poll, take]);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [msgs, sending]);

  // The customer's own message shows at once (id -1) and is swapped for the stored one when the reply arrives.
  const unsent = (m: Msg[]) => m.filter((x) => x.id !== -1);
  async function send(path: string, body?: unknown) {
    setSending(true); setErr(null);
    try { const c = await api<Chat>("POST", `${path}?after=${last.current}`, body); setMsgs(unsent); take(c); }
    catch (e: any) { setMsgs(unsent); setErr(e.message); }
    finally { setSending(false); }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setText("");
    setMsgs((m) => [...m, { id: -1, role: "customer", body, author: null, created_at: new Date().toISOString() }]);
    await send("/api/account/chat/messages", { body });
  }
  async function endChat() {
    await api("POST", "/api/account/chat/close").catch(() => {});
    setMsgs([]); setChat((c) => (c ? { ...c, conversation: null } : c)); last.current = 0;
  }

  const status = chat?.conversation?.status;
  const withAi = !status || status === "ai";
  const header = !chat ? "Help" : status === "human" ? "Chatting with the Royalman team"
    : status === "waiting" ? "Waiting for a team member…" : chat.assistant ? "Royalman assistant" : "Message our team";

  return (
    <>
      {open && (
        <section className="chat" aria-label="Help chat">
          <header className="chat-head">
            <div>
              <strong>{header}</strong>
              <span className="muted">{withAi && chat?.assistant ? "AI answers instantly · a person is one tap away" : "We usually reply within a few hours"}</span>
            </div>
            <button className="btn sm ghost" onClick={() => setOpen(false)} aria-label="Close chat">✕</button>
          </header>
          <div className="chat-body" ref={box} aria-live="polite">
            {msgs.length === 0 && (
              <p className="chat-hint">
                Hi! Ask about your domains, orders, payments or prices{chat?.assistant ? " — our assistant can look up your account" : ""}.
                For anything urgent, WhatsApp <a href={COMPANY.whatsappHref} target="_blank" rel="noreferrer">{COMPANY.whatsapp}</a>.
              </p>
            )}
            {msgs.map((m) => m.role === "system"
              ? <p key={m.id} className="chat-note">{m.body}</p>
              : (
                <div key={m.id} className={`bubble ${m.role === "customer" ? "me" : m.role}`}>
                  {m.role !== "customer" && <span className="who">{m.role === "staff" && m.author ? `${m.author} · Royalman team` : WHO[m.role]}</span>}
                  {m.body.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#+\s*/gm, "")}
                </div>
              ))}
            {sending && withAi && chat?.assistant && <div className="bubble ai typing" aria-label="Assistant is typing"><span /><span /><span /></div>}
          </div>
          {err && <p className="chat-err">{err}</p>}
          <form className="chat-input" onSubmit={submit}>
            <textarea className="input" rows={2} maxLength={2000} placeholder="Type your message…" value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); (e.currentTarget.form as HTMLFormElement).requestSubmit(); } }} />
            <button className="btn primary sm" disabled={sending || !text.trim()}>Send</button>
          </form>
          <footer className="chat-foot">
            {withAi && chat?.assistant && <button className="linkish" disabled={sending} onClick={() => send("/api/account/chat/human")}>Talk to a person</button>}
            {chat?.conversation && <button className="linkish" onClick={endChat}>End chat</button>}
          </footer>
        </section>
      )}
      <button className="chat-fab btn primary" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? "Close" : "💬 Help"}</button>
    </>
  );
}
