"use client";
import Link from "next/link";
import { cart } from "@/lib/cart";
import { useEffect, useState } from "react";
import { api, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Product = { name: string; priceNaira: number | string; note: string };
type Faq = { q: string; a: string };
type Doc = { title: string; text: string };
type Chatbot = { pro: boolean; paidUntil: string | null; websiteMonthly: number; websiteUsed: number; badge: boolean };
type Lead = { id: string; name: string; phone: string | null; email: string | null; need: string; chatId: string | null; at: string };
type Chat = { id: string; place: string; turns: number; first: string; at: string };
type Stats = { chats: number; websiteChats: number; messages: number; leads: number; orders: number; sales: number };
type Data = { chatbot?: Chatbot; onSale: boolean; paymentsOn: boolean; emailVerified: boolean; dailyCap: number;
  bots?: { id: string; name: string; slug: string; active: boolean }[]; maxBots?: number; stats?: Stats | null; leads?: Lead[]; chats?: Chat[];
  assistant: { id: string; name: string; slug: string; url: string; about: string; whatsapp: string; active: boolean; used: number; products: Product[]; faqs?: Faq[]; docs?: Doc[]; collectLeads?: boolean } | null;
  orders: { name: string; phone: string | null; order: string | null; amount: number; at: string }[] };
type Form = { name: string; about: string; whatsapp: string; active: boolean; products: Product[]; faqs: Faq[]; docs: Doc[]; collectLeads: boolean };

const NEW: Product = { name: "", priceNaira: "", note: "" };
const DOCS_MAX = 20000;
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });
const EMPTY: Form = { name: "", about: "", whatsapp: "", active: true, products: [NEW], faqs: [], docs: [], collectLeads: true };

// Account → Shop assistant: a chat page that answers buyers and takes payment.
export default function Shop() {
  const toast = useToast();
  const [sel, setSel] = useState<string | null>(null); // a chatbot's id; null = the first
  const [creating, setCreating] = useState(false);
  const { data, error, reload } = useApi<Data>(`/api/account/shop${sel ? `?id=${sel}` : ""}`);
  const [f, setF] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<{ id: string; messages: { role: string; text: string; at?: string }[] } | null>(null);
  const formKey = creating ? "new" : data?.assistant?.id ?? (data ? "none" : null);
  useEffect(() => {
    if (!data || !formKey) return;
    const s = data.assistant;
    setF(creating || !s ? EMPTY : { name: s.name, about: s.about, whatsapp: s.whatsapp, active: s.active, products: s.products.length ? s.products : [NEW], faqs: s.faqs ?? [], docs: s.docs ?? [], collectLeads: s.collectLeads !== false });
    setOpen(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formKey]);
  if (error && !data) return <div className="banner warn">{error}</div>;
  if (!data || !f) return <p className="muted">Loading…</p>;
  const a = creating ? null : data.assistant;
  const bots = data.bots ?? [], maxBots = data.maxBots ?? 1;
  const docChars = f.docs.reduce((n, d) => n + d.text.length, 0);
  const faq = (i: number, patch: Partial<Faq>) => setF({ ...f, faqs: f.faqs.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const doc = (i: number, patch: Partial<Doc>) => setF({ ...f, docs: f.docs.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const upload = async (files: FileList | null) => {
    for (const file of Array.from(files ?? []).slice(0, 10 - f.docs.length)) {
      if (!/\.(txt|md|csv)$/i.test(file.name) && !file.type.startsWith("text/")) { toast(`${file.name}: only text files (.txt, .md, .csv) — paste the text of a PDF or Word file instead`); continue; }
      const text = (await file.text()).slice(0, DOCS_MAX);
      setF((cur) => (cur ? { ...cur, docs: [...cur.docs, { title: file.name.replace(/\.[a-z]+$/i, "").slice(0, 100), text }] } : cur));
    }
  };
  const readChat = async (id: string) => {
    try { setOpen(await api("GET", `/api/account/shop/chats/${id}`)); } catch (x: any) { toast(x.message); }
  };
  const remove = async () => {
    if (!a || !confirm(`Delete the chatbot "${a.name}"? Its page, saved chats and leads go with it. Paid orders stay under Payment links.`)) return;
    try { await api("DELETE", `/api/account/shop/${a.id}`); toast("Deleted"); setSel(null); setCreating(false); reload(); } catch (x: any) { toast(x.message); }
  };
  const product = (i: number, patch: Partial<Product>) => setF({ ...f, products: f.products.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api<{ id: string }>("PUT", "/api/account/shop", { id: a?.id, create: creating, name: f.name, about: f.about, whatsapp: f.whatsapp, active: f.active, collectLeads: f.collectLeads,
        faqs: f.faqs.filter((x) => x.q.trim() || x.a.trim()), docs: f.docs.filter((x) => x.text.trim()).map((x) => ({ title: x.title.trim() || "Document", text: x.text })),
        products: f.products.filter((p) => p.name.trim()).map((p) => ({ name: p.name, priceNaira: Number(p.priceNaira), note: p.note })) });
      toast("Saved");
      if (creating) { setCreating(false); setSel(r.id); } else reload();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="stack" style={{ gap: 6 }}>
        <h1 style={{ fontSize: 30 }}>Shop assistant</h1>
        <p className="soft small">Your own chat page. Share the link on WhatsApp or your status: the assistant answers buyers&apos; questions from what you write here, works out their order from your prices, and takes payment into your wallet. Free; you pay only the payment link fee on sales.</p>
        {!data.onSale && <p className="muted small" style={{ margin: 0 }}>The shop assistant opens soon.</p>}
        {data.onSale && !data.paymentsOn && <p className="muted small" style={{ margin: 0 }}>Online payment is off for now; buyers can still ask questions.</p>}
      </div>
      {data.onSale && bots.length > 0 && (
        <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {bots.map((b) => <button key={b.id} className={`btn sm${!creating && data.assistant?.id === b.id ? " primary" : ""}`} onClick={() => { setCreating(false); setSel(b.id); }}>{b.name}{!b.active ? " (off)" : ""}</button>)}
          {creating && <button className="btn sm primary">New chatbot</button>}
          {!creating && (bots.length < maxBots
            ? <button className="btn sm ghost" onClick={() => setCreating(true)}>+ New chatbot</button>
            : <span className="muted xs">{maxBots === 1 ? "More chatbots (one per branch or brand, up to 5) come with Chatbot Pro." : `${bots.length} of ${maxBots} chatbots.`}</span>)}
        </div>
      )}
      {a && data.stats && (
        <div className="card stack" style={{ gap: 8 }}>
          <b>Last 30 days</b>
          <div className="row" style={{ gap: 18, flexWrap: "wrap" }}>
            {([["Conversations", data.stats.chats], ["On your website", data.stats.websiteChats], ["Replies", data.stats.messages], ["Leads", data.stats.leads], ["Paid orders", data.stats.orders], ["Sales", ngn(data.stats.sales)]] as const).map(([k, v]) => (
              <div key={k} className="stack" style={{ gap: 0 }}><span style={{ fontSize: 22, fontWeight: 700 }}>{v}</span><span className="muted xs">{k}</span></div>
            ))}
          </div>
          <span className="muted xs">Conversations count from when saving chats started.</span>
        </div>
      )}
      {a && data.onSale && (
        <div className="card stack" style={{ gap: 8 }}>
          <b>Your page</b>
          <a href={a.url} target="_blank" rel="noreferrer">{a.url.replace(/^https?:\/\//, "")}</a>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <button className="btn sm" onClick={async () => { await navigator.clipboard?.writeText(a.url).catch(() => {}); toast("Link copied"); }}>Copy link</button>
            <a className="btn sm ghost" href={`https://wa.me/?text=${encodeURIComponent(`Chat and order from ${a.name}: ${a.url}`)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>
          </div>
          <span className="muted xs">{a.used} of {data.dailyCap} assistant replies used today.</span>
        </div>
      )}
      {a && data.onSale && (() => {
        // The same assistant as a chat bubble on the customer's own website: one line to paste before </body>.
        const origin = new URL(a.url).origin;
        const snippet = `<script src="${origin}/chat.js" data-shop="${a.slug}" async></script>`;
        return (
          <div className="card stack" style={{ gap: 8 }}>
            <b>Put it on your website</b>
            <span className="soft small">Add a chat bubble to your own website: visitors ask questions and order, answered by this same assistant. Paste this line just before <code>&lt;/body&gt;</code> on your website (WordPress: Appearance → Theme File Editor → footer.php, or a &quot;header and footer scripts&quot; plugin; Wix and others: &quot;Custom code&quot;).</span>
            <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", margin: 0, padding: 10, borderRadius: 8, border: "1px solid var(--border)", fontSize: 13 }}>{snippet}</pre>
            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              <button className="btn sm" onClick={async () => { await navigator.clipboard?.writeText(snippet).catch(() => {}); toast("Code copied"); }}>Copy code</button>
              <a className="btn sm ghost" href={`${origin}/embed/chat.html#shop=${encodeURIComponent(a.slug)}`} target="_blank" rel="noreferrer">Preview the chat window</a>
            </div>
            <span className="muted xs">Optional: add data-color=&quot;#0a7d32&quot; for your colour, data-label=&quot;Ask us&quot;, or data-position=&quot;left&quot;. Nothing on your website is read or changed; the chat opens from Royalman Cloud.</span>
            {data.chatbot && (data.chatbot.pro ? (
              <span className="small"><span className="tag ok">Chatbot Pro</span> No monthly limit and no &quot;Powered by&quot; line, until {new Date(data.chatbot.paidUntil!).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. {data.chatbot.websiteUsed} website messages this month.</span>
            ) : (
              <div className="stack" style={{ gap: 6, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
                <span className="small"><b>Free plan:</b> {Math.min(data.chatbot.websiteUsed, data.chatbot.websiteMonthly)} of {data.chatbot.websiteMonthly} website messages used this month{data.chatbot.websiteUsed >= data.chatbot.websiteMonthly ? ": the chatbot now sends visitors to your WhatsApp until next month." : "."} The chat window shows &quot;Powered by Royalman Cloud&quot;.</span>
                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <button className="btn sm primary" onClick={() => { cart.add({ kind: "dev_plan", productId: "chatbot_pro", cycle: "monthly", price: 500000, label: "Chatbot Pro · 1 month" }); toast("Added to cart"); }}>Chatbot Pro: ₦5,000/month</button>
                  <button className="btn sm" onClick={() => { cart.add({ kind: "dev_plan", productId: "chatbot_pro", cycle: "annual", price: 5000000, label: "Chatbot Pro · 1 year" }); toast("Added to cart"); }}>₦50,000/year (2 months free)</button>
                  <Link className="btn sm ghost" href="/cart">Go to cart</Link>
                </div>
                <span className="muted xs">Chatbot Pro: unlimited website chats (fair use), up to 1,000 replies a day, no &quot;Powered by&quot; line.</span>
              </div>
            ))}
          </div>
        );
      })()}
      {data.onSale && (
        <form onSubmit={save} className="card stack" style={{ gap: 10 }}>
          <label className="field">Shop name<input className="input" required minLength={2} maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="field">What should buyers know?<textarea className="input" rows={5} maxLength={3000} value={f.about} onChange={(e) => setF({ ...f, about: e.target.value })} placeholder="Where you are, delivery areas and cost, opening hours, how long orders take, returns…" /></label>
          <label className="field">Your WhatsApp number (for what the assistant can&apos;t answer)<input className="input" inputMode="tel" maxLength={20} value={f.whatsapp} onChange={(e) => setF({ ...f, whatsapp: e.target.value.replace(/[^0-9+ ]/g, "") })} /></label>
          <b className="small">Products and prices</b>
          {f.products.map((p, i) => (
            <div key={i} className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              <input className="input" style={{ flex: "2 1 160px" }} maxLength={80} placeholder="Product or service" value={p.name} onChange={(e) => product(i, { name: e.target.value })} />
              <input className="input" style={{ width: 120 }} inputMode="numeric" placeholder="Price ₦" required={!!p.name.trim()} value={p.priceNaira} onChange={(e) => product(i, { priceNaira: e.target.value.replace(/\D/g, "") })} />
              <input className="input" style={{ flex: "1 1 130px" }} maxLength={120} placeholder="Note (size, colour…)" value={p.note} onChange={(e) => product(i, { note: e.target.value })} />
              <button type="button" className="btn sm ghost" aria-label="Remove product" onClick={() => setF({ ...f, products: f.products.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start" }} disabled={f.products.length >= 100} onClick={() => setF({ ...f, products: [...f.products, NEW] })}>+ Add product</button>
          <b className="small">Questions and answers</b>
          <span className="muted xs">The questions people always ask. The assistant gives your answer, word for word where it can.</span>
          {f.faqs.map((x, i) => (
            <div key={i} className="stack" style={{ gap: 4, borderTop: "1px solid var(--border)", paddingTop: 6 }}>
              <div className="row" style={{ gap: 6 }}>
                <input className="input" style={{ flex: 1 }} maxLength={200} placeholder="Question, e.g. Do you deliver to Ibadan?" value={x.q} onChange={(e) => faq(i, { q: e.target.value })} />
                <button type="button" className="btn sm ghost" aria-label="Remove question" onClick={() => setF({ ...f, faqs: f.faqs.filter((_, j) => j !== i) })}>×</button>
              </div>
              <textarea className="input" rows={2} maxLength={1000} placeholder="Your answer" required={!!x.q.trim()} value={x.a} onChange={(e) => faq(i, { a: e.target.value })} />
            </div>
          ))}
          <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start" }} disabled={f.faqs.length >= 50} onClick={() => setF({ ...f, faqs: [...f.faqs, { q: "", a: "" }] })}>+ Add a question</button>
          <b className="small">Documents</b>
          <span className="muted xs">Price guides, policies, menus, service details: upload text files or paste the text (from a PDF or Word file, copy and paste). {docChars.toLocaleString("en")} of {DOCS_MAX.toLocaleString("en")} characters used.</span>
          {f.docs.map((x, i) => (
            <div key={i} className="stack" style={{ gap: 4, borderTop: "1px solid var(--border)", paddingTop: 6 }}>
              <div className="row" style={{ gap: 6 }}>
                <input className="input" style={{ flex: 1 }} maxLength={100} placeholder="Title, e.g. Delivery policy" value={x.title} onChange={(e) => doc(i, { title: e.target.value })} />
                <button type="button" className="btn sm ghost" aria-label="Remove document" onClick={() => setF({ ...f, docs: f.docs.filter((_, j) => j !== i) })}>×</button>
              </div>
              <textarea className="input" rows={4} maxLength={DOCS_MAX} placeholder="Paste the text here" value={x.text} onChange={(e) => doc(i, { text: e.target.value })} />
            </div>
          ))}
          {docChars > DOCS_MAX && <span className="small" style={{ color: "var(--danger, #b42318)" }}>Too long: shorten the documents to {DOCS_MAX.toLocaleString("en")} characters in all.</span>}
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <button type="button" className="btn sm ghost" disabled={f.docs.length >= 10} onClick={() => setF({ ...f, docs: [...f.docs, { title: "", text: "" }] })}>+ Paste a document</button>
            <label className="btn sm ghost" style={{ cursor: "pointer" }}>Upload text files<input type="file" accept=".txt,.md,.csv,text/plain" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ""; }} /></label>
          </div>
          <label className="small"><input type="checkbox" checked={f.collectLeads} onChange={(e) => setF({ ...f, collectLeads: e.target.checked })} /> Take enquiries: when someone wants a quote or a call back, the assistant asks for their name and phone or email and we email them to you</label>
          <label className="small"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> My page is open to buyers</label>
          {!data.emailVerified && <span className="small muted">Confirm your email first.</span>}
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <button className="btn primary" disabled={busy || docChars > DOCS_MAX}>{a ? "Save" : creating ? "Create this chatbot" : "Create my shop page"}</button>
            {creating && <button type="button" className="btn ghost" onClick={() => setCreating(false)}>Cancel</button>}
            {a && bots.length > 1 && <button type="button" className="btn ghost" onClick={remove}>Delete this chatbot</button>}
          </div>
        </form>
      )}
      {a && (data.leads?.length ?? 0) > 0 && (
        <div className="card stack" style={{ gap: 6 }}>
          <b>Enquiries (leads)</b>
          {data.leads!.map((l) => (
            <div key={l.id} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 6 }}>
              <span><b>{l.name}</b> · {[l.phone && <a key="p" href={`tel:${l.phone.replace(/\s/g, "")}`}>{l.phone}</a>, l.email && <a key="e" href={`mailto:${l.email}`}>{l.email}</a>].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && " · "}{x}</span>)}
                <div className="muted xs">{l.need || "—"} · {when(l.at)}</div></span>
              {l.chatId && <button className="btn sm ghost" onClick={() => readChat(l.chatId!)}>Read the chat</button>}
            </div>
          ))}
        </div>
      )}
      {a && (
        <div className="card stack" style={{ gap: 6 }}>
          <b>Conversations</b>
          {(data.chats?.length ?? 0) === 0 ? <span className="muted small">No conversations yet. Chats are kept for 180 days.</span> : data.chats!.map((c) => (
            <div key={c.id} className="stack" style={{ gap: 4, borderTop: "1px solid var(--border)", paddingTop: 6 }}>
              <div className="row between small" style={{ gap: 8 }}>
                <span>“{c.first}”<div className="muted xs">{c.place === "website" ? "On your website" : "Your shop page"} · {c.turns} {c.turns === 1 ? "reply" : "replies"} · {when(c.at)}</div></span>
                <button className="btn sm ghost" onClick={() => (open?.id === c.id ? setOpen(null) : readChat(c.id))}>{open?.id === c.id ? "Close" : "Read"}</button>
              </div>
              {open?.id === c.id && (
                <div className="stack" style={{ gap: 6, padding: 8, border: "1px solid var(--border)", borderRadius: 8 }}>
                  {open.messages.map((m, i) => <div key={i} className="small" style={{ whiteSpace: "pre-wrap", fontWeight: m.role === "user" ? 600 : 400 }}>{m.role === "user" ? "Visitor: " : "Assistant: "}{m.text}</div>)}
                </div>
              )}
            </div>
          ))}
          {open && !data.chats?.some((c) => c.id === open.id) && (
            <div className="stack" style={{ gap: 6, padding: 8, border: "1px solid var(--border)", borderRadius: 8 }}>
              {open.messages.map((m, i) => <div key={i} className="small" style={{ whiteSpace: "pre-wrap", fontWeight: m.role === "user" ? 600 : 400 }}>{m.role === "user" ? "Visitor: " : "Assistant: "}{m.text}</div>)}
            </div>
          )}
        </div>
      )}
      {data.orders.length > 0 && !creating && (
        <div className="card stack" style={{ gap: 6 }}>
          <b>Paid orders</b>
          {data.orders.map((o, i) => (
            <div key={i} className="row between small" style={{ gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 6 }}>
              <span><b>{o.order}</b><div className="muted xs">{o.name} · {o.phone} · {new Date(o.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })}</div></span>
              <b>{ngn(o.amount)}</b>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
