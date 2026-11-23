"use client";
import { useEffect, useRef, useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Rules, Tabs, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

// Customer chats from the portal's Help button. The AI assistant answers first; chats it (or the customer) hands over
// show as "Needs you" at the top. Replying takes the chat over; "Hand back" lets the assistant continue.
type Chat = { id: string; status: "ai" | "waiting" | "human" | "closed"; handover_reason: string | null; staff_name: string | null; updated_at: string; customer_name: string; customer_email: string; visitor?: boolean; last_message: string | null; last_role: string | null };
type Msg = { id: number; role: "customer" | "ai" | "staff" | "system"; body: string; author: string | null; created_at: string };
type List = { assistant: { configured: boolean; model: string | null }; waiting: number; chats: Chat[] };

const STATUS: Record<string, [string, string]> = {
  waiting: ["Needs you", C.warn], human: ["With the team", C.ok], ai: ["Assistant", C.gold], closed: ["Closed", C.dim],
};
const WHO: Record<string, string> = { customer: "Customer", ai: "Assistant" };

function Transcript({ id, onChange }: { id: string; onChange: () => void }) {
  const can = useCan();
  const { run } = useActions();
  const [conv, setConv] = useState<any>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const last = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    last.current = 0; setMsgs([]); setConv(null); setErr(null);
    let stop = false;
    const pull = async () => {
      try {
        const r = await api<{ conversation: any; messages: Msg[] }>("GET", `/api/support/chats/${id}?after=${last.current}`);
        if (stop) return;
        setConv(r.conversation);
        if (r.messages.length) {
          last.current = r.messages.at(-1)!.id;
          setMsgs((m) => [...m, ...r.messages.filter((x) => x.id > (m.at(-1)?.id ?? 0))]);
        }
      } catch (e: any) { if (!stop) setErr(e.message); }
    };
    pull();
    const t = setInterval(pull, 3000);
    return () => { stop = true; clearInterval(t); };
  }, [id]);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [msgs]);

  async function act(path: string, body: unknown, done: string) {
    setBusy(true);
    const r = await run(() => api("POST", `/api/support/chats/${id}/${path}`, body), done);
    setBusy(false);
    if (r) { setConv((c: any) => (c ? { ...c, status: path === "close" ? "closed" : path === "reply" ? "human" : "ai" } : c)); onChange(); }
    return r;
  }
  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    if (await act("reply", { body }, "Sent")) setText("");
  }

  if (!conv) return <Loading error={err} />;
  const [label, color] = STATUS[conv.status] ?? [conv.status, C.dim];
  const open = conv.status !== "closed";
  const mayReply = can("support.reply");
  return (
    <Card flush title={<span>{conv.customer_name} <span className="note" style={{ display: "inline" }}>· {conv.customer_email}{conv.customer_phone ? ` · ${conv.customer_phone}` : ""}</span></span>}
      action={<span className="small" style={{ color, fontWeight: 600 }}>{label}</span>}>
      {conv.status === "waiting" && conv.handover_reason && <div className="small" style={{ padding: "10px 16px", background: "rgba(245,165,36,.08)", color: C.warn }}>Why: {conv.handover_reason}</div>}
      <div ref={box} style={{ height: "min(56vh, 520px)", overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
        {msgs.map((m) => m.role === "system"
          ? <div key={m.id} className="note" style={{ textAlign: "center" }}>{m.body}</div>
          : (
            <div key={m.id} style={{
              alignSelf: m.role === "customer" ? "flex-start" : "flex-end", maxWidth: "80%", padding: "8px 12px", borderRadius: 12, fontSize: 13, lineHeight: 1.45,
              whiteSpace: "pre-wrap", overflowWrap: "anywhere",
              background: m.role === "customer" ? "rgba(255,255,255,.06)" : m.role === "staff" ? "rgba(61,220,151,.12)" : "rgba(233,185,73,.12)",
            }}>
              <div className="note" style={{ marginTop: 0, marginBottom: 2, fontWeight: 600 }}>{m.role === "staff" ? m.author ?? "Team" : WHO[m.role]} · {ago(m.created_at)}</div>
              {m.body}
            </div>
          ))}
      </div>
      {open && mayReply && (
        <form onSubmit={send} style={{ display: "flex", gap: 8, padding: 12, borderTop: "1px solid var(--line)", alignItems: "flex-end" }}>
          <textarea className="input" rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply to the customer — this takes the chat over from the assistant"
            style={{ height: "auto", minHeight: 44, padding: "8px 12px", resize: "vertical", fontFamily: "inherit" }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); (e.currentTarget.form as HTMLFormElement).requestSubmit(); } }} />
          <button className="btn sm primary" disabled={busy || !text.trim()}>Send</button>
        </form>
      )}
      {open && mayReply && (
        <div style={{ display: "flex", gap: 8, padding: "0 12px 12px", flexWrap: "wrap" }}>
          {(conv.status === "waiting" || conv.status === "human") && <button className="btn sm" disabled={busy} onClick={() => act("hand-back", {}, "The assistant has the chat again")}>Hand back to assistant</button>}
          <button className="btn sm" disabled={busy} onClick={() => act("close", {}, "Chat closed")}>Close chat</button>
        </div>
      )}
      {open && !mayReply && <div className="empty">Your role can read chats but not reply.</div>}
    </Card>
  );
}

export default function LiveChatPage() {
  const [tab, setTab] = useState("open");
  const { data, error, reload } = useApi<List>(`/api/support/chats${tab === "closed" ? "?status=closed" : ""}`, { interval: 5000 });
  const [picked, setPicked] = useState("");
  if (!data) return <Loading error={error} />;
  const chats = data.chats;
  const shown = chats.some((c) => c.id === picked) ? picked : "";

  return (
    <div className="screen" style={{ gap: 14 }}>
      {!data.assistant.configured && (
        <div className="card small" style={{ color: C.warn, lineHeight: 1.5 }}>
          The AI assistant is off (no GROQ_API_KEY or ANTHROPIC_API_KEY on the server), so every chat comes straight to you. Customers can still chat — you'll get a Telegram alert for each one.
        </div>
      )}
      <Tabs tabs={[["open", `Open${data.waiting && tab === "open" ? ` · ${data.waiting} need you` : ""}`], ["closed", "Closed"]]} value={tab} onChange={(t) => { setTab(t); setPicked(""); }} />
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", alignItems: "start" }}>
        <Card flush title={tab === "open" ? "Open chats" : "Closed chats"} note={tab === "open" ? "Needing you first, then newest" : "Last 100"}>
          {chats.length === 0 && <div className="empty">{tab === "open" ? "No open chats. Customers start one with the Help button in My account." : "No closed chats yet."}</div>}
          {chats.map((c) => {
            const [label, color] = STATUS[c.status] ?? [c.status, C.dim];
            return (
              <button key={c.id} className="trow" onClick={() => setPicked(c.id)}
                style={{ gridTemplateColumns: "minmax(0,1fr) auto", width: "100%", textAlign: "left", background: shown === c.id ? "rgba(255,255,255,.04)" : "transparent", border: 0, borderBottom: "1px solid var(--line)", cursor: "pointer", color: "inherit", font: "inherit" }}>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", fontWeight: 600 }}>{c.customer_name}{c.visitor && <span className="note" style={{ display: "inline", marginLeft: 6 }}>· website visitor</span>}</span>
                  <span className="note" style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {c.last_role === "customer" ? "" : c.last_role === "staff" ? "You: " : "Assistant: "}{c.last_message ?? "—"}
                  </span>
                </span>
                <span style={{ textAlign: "right" }}>
                  <span className="small" style={{ display: "block", color, fontWeight: 600 }}>{label}</span>
                  <span className="note">{ago(c.updated_at)}</span>
                </span>
              </button>
            );
          })}
        </Card>
        {shown ? <Transcript key={shown} id={shown} onChange={reload} /> : <Card><div className="small" style={{ color: C.dim }}>Pick a chat to read it and reply.</div></Card>}
      </div>
      <Rules title="How Live chat works" items={[
        "Customers open Help in My account. The AI assistant answers from their own orders, domains and invoices and your price list; it can't change anything or promise refunds.",
        "When a customer asks for a person, is upset, needs a refund or the assistant can't help, the chat moves to “Needs you” and Telegram tells you.",
        "Your first reply takes the chat over — the assistant stays quiet until you press Hand back.",
        "Close a chat when it's done; the customer's next message starts a new one.",
      ]} />
    </div>
  );
}
