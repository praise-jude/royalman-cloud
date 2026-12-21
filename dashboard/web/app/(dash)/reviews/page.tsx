"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Tabs, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

// Reviews: from customers' accounts, from review links sent by email or WhatsApp, or added here by hand.
// Nothing shows on the website until it is approved; the owner can edit or delete any review.
type Review = {
  id: string; rating: number; body: string; display_name: string; business: string | null; status: "pending" | "approved" | "hidden";
  source: "account" | "invite" | "admin"; customer_email: string | null; customer_name: string | null; invite_name: string | null; invite_email: string | null; invite_phone: string | null;
  edited_by: string | null; edited_at: string | null; updated_at: string;
};
type Invite = { id: string; name: string; email: string | null; phone: string | null; channel: "email" | "whatsapp" | "link"; sentBy: string; createdAt: string; openedAt: string | null; usedAt: string | null; expiresAt: string; link: string; rating: number | null; reviewStatus: string | null };
type Customer = { id: string; email: string; name: string };
const LOOK = { pending: ["Waiting for you", C.warn], approved: ["On the website", C.ok], hidden: ["Hidden", C.dim] } as const;
const FROM = { account: "Written in their account", invite: "Written from a review link", admin: "Added by hand" } as const;
const Stars = ({ n, pick }: { n: number; pick?: (n: number) => void }) => (
  <span style={{ color: C.gold, fontSize: pick ? 22 : 15, cursor: pick ? "pointer" : undefined, letterSpacing: 2 }}>
    {[1, 2, 3, 4, 5].map((i) => <span key={i} onClick={() => pick?.(i)} style={{ opacity: i <= n ? 1 : 0.25 }}>★</span>)}
  </span>
);

export default function Reviews() {
  const can = useCan();
  const manage = can("billing.manage");
  const [tab, setTab] = useState("reviews");
  return (
    <div className="screen" style={{ gap: 14 }}>
      <Tabs tabs={[["reviews", "Reviews"], ["ask", "Ask for a review"], ["add", "Add a review"]]} value={tab} onChange={setTab} />
      {tab === "reviews" && <List manage={manage} />}
      {tab === "ask" && <Ask manage={manage} />}
      {tab === "add" && <Add manage={manage} done={() => setTab("reviews")} />}
    </div>
  );
}

function List({ manage }: { manage: boolean }) {
  const { run, setModal, modalEl } = useActions();
  const { data, error, reload } = useApi<Review[]>("/api/reviews", { interval: 30000 });
  const [edit, setEdit] = useState<{ id: string; rating: number; body: string; displayName: string; business: string } | null>(null);
  if (!data) return <Loading error={error} />;
  const set = async (r: Review, status: Review["status"]) => {
    if (await run(() => api("POST", `/api/reviews/${r.id}/status`, { status }), status === "approved" ? "Approved: it's on the website" : "Hidden")) reload();
  };
  const save = async () => {
    if (!edit) return;
    if (await run(() => api("PATCH", `/api/reviews/${edit.id}`, { rating: edit.rating, body: edit.body, displayName: edit.displayName, business: edit.business || null }), "Saved")) { setEdit(null); reload(); }
  };
  const del = (r: Review) => setModal({
    title: "Delete this review?", body: `${r.display_name}'s ${r.rating}-star review will be removed for good, from here and from the website.`, cta: "Delete", danger: true,
    run: async () => { if (await run(() => api("DELETE", `/api/reviews/${r.id}`), "Deleted")) reload(); },
  });
  const live = data.filter((r) => r.status === "approved").length;
  return (
    <Card title={`Reviews (${live} on the website)`} note="Approved reviews show on the home page. When a customer changes theirs it comes back here to approve again. Your edits keep the review live.">
      {modalEl}
      {data.length === 0 && <div className="small" style={{ color: C.dim }}>No reviews yet. Use "Ask for a review" to send happy customers a link, or "Add a review" for one you got on WhatsApp.</div>}
      <div style={{ display: "grid", gap: 12 }}>
        {data.map((r) => edit?.id === r.id ? (
          <div key={r.id} className="card" style={{ display: "grid", gap: 8 }}>
            <Stars n={edit.rating} pick={(n) => setEdit({ ...edit, rating: n })} />
            <textarea className="input" rows={4} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} style={{ padding: 8 }} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input className="input" placeholder="Name shown" value={edit.displayName} onChange={(e) => setEdit({ ...edit, displayName: e.target.value })} style={{ width: 200, height: 32 }} />
              <input className="input" placeholder="Business and city (optional)" value={edit.business} onChange={(e) => setEdit({ ...edit, business: e.target.value })} style={{ width: 260, height: 32 }} />
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn sm primary" onClick={save}>Save</button>
              <button className="btn sm" onClick={() => setEdit(null)}>Cancel</button>
            </div>
          </div>
        ) : (
          <div key={r.id} className="card" style={{ display: "grid", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <Stars n={r.rating} />
              <span style={{ color: LOOK[r.status][1], fontSize: 12 }}>{LOOK[r.status][0]} · {ago(r.updated_at)}</span>
            </div>
            <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.5 }}>“{r.body}”</div>
            <div className="small" style={{ color: C.dim }}>
              Shown as <b>{r.display_name}</b>{r.business ? ` · ${r.business}` : ""} · {FROM[r.source] ?? r.source}
              {r.customer_email ? ` by ${r.customer_name || ""} <${r.customer_email}>` : r.invite_name || r.invite_email || r.invite_phone ? ` sent to ${r.invite_name || r.invite_email || r.invite_phone}` : ""}
              {r.edited_by && r.source !== "admin" ? ` · edited by ${r.edited_by} ${ago(r.edited_at)}` : r.source === "admin" && r.edited_by ? ` · by ${r.edited_by}` : ""}
            </div>
            {manage && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {r.status !== "approved" && <button className="btn sm primary" onClick={() => set(r, "approved")}>Approve</button>}
                {r.status !== "hidden" && <button className="btn sm" onClick={() => set(r, "hidden")}>Hide</button>}
                <button className="btn sm" onClick={() => setEdit({ id: r.id, rating: r.rating, body: r.body, displayName: r.display_name, business: r.business ?? "" })}>Edit</button>
                <button className="btn sm" style={{ color: C.bad }} onClick={() => del(r)}>Delete</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

function Ask({ manage }: { manage: boolean }) {
  const { run, toast, setModal, modalEl } = useActions();
  const { data, error, reload } = useApi<Invite[]>("/api/review-invites", { interval: 30000 });
  const [q, setQ] = useState("");
  const { data: found } = useApi<Customer[]>(q.trim().length >= 2 ? `/api/billing/customers?q=${encodeURIComponent(q.trim())}` : null);
  const [who, setWho] = useState<Customer | null>(null);
  const [f, setF] = useState({ name: "", email: "", phone: "" });
  const [last, setLast] = useState<{ link: string; text: string; whatsapp: string | null } | null>(null);
  const copy = async (s: string) => { try { await navigator.clipboard.writeText(s); toast("Copied"); } catch { toast("Couldn't copy. Select the text and copy it.", true); } };
  const send = async (channel: "email" | "whatsapp" | "link") => {
    const body = who ? { customerId: who.id, channel, ...(f.phone ? { phone: f.phone } : {}) } : { name: f.name, channel, ...(f.email ? { email: f.email } : {}), ...(f.phone ? { phone: f.phone } : {}) };
    const done = channel === "email" ? "Email sent" : channel === "whatsapp" ? "Opening WhatsApp with the message ready" : "Link made";
    const r = await run(() => api("POST", "/api/review-invites", body), done);
    if (!r?.link) return;
    setLast(r);
    if (channel === "whatsapp" && r.whatsapp) window.open(r.whatsapp, "_blank", "noopener");
    reload();
  };
  const askAll = async () => {
    const p = await run(() => api("POST", "/api/review-invites/all", { preview: true }), "Counted");
    if (!p) return;
    if (!p.count) return toast("Everyone has already been asked or has reviewed");
    setModal({
      title: `Email ${p.count} customer${p.count === 1 ? "" : "s"}?`, cta: "Send emails",
      body: `Each customer account gets one email with their own review link. Skipped: accounts that are closed or suspended, people who turned off our emails, anyone who already wrote a review, and anyone asked in the last 60 days.`,
      run: async () => { const r = await run(() => api("POST", "/api/review-invites/all", {}), "Sending"); if (r) { toast(`Sent to ${r.count} customer${r.count === 1 ? "" : "s"}`); reload(); } },
    });
  };
  const status = (i: Invite) => i.reviewStatus === "approved" ? ["Reviewed · on the website", C.ok] : i.usedAt ? ["Reviewed · waiting for you", C.warn]
    : new Date(i.expiresAt) < new Date() ? ["Link expired", C.dim] : i.openedAt ? [`Opened ${ago(i.openedAt)}`, C.gold] : ["Not opened yet", C.dim];
  return (
    <>
      {modalEl}
      {manage && (
        <Card title="Ask for a review" note="Each person gets their own link (works for 60 days, no sign-in needed). Email is sent for you. WhatsApp opens your own WhatsApp with the message ready, so it comes from your number. What they write waits here for your approval.">
          <div style={{ display: "grid", gap: 10, maxWidth: 560 }}>
            {who ? (
              <div className="small">To customer <b>{who.name || who.email}</b> &lt;{who.email}&gt; <button className="btn sm" onClick={() => setWho(null)}>Change</button></div>
            ) : (
              <>
                <input className="input" placeholder="Find a customer by name or email…" value={q} onChange={(e) => setQ(e.target.value)} style={{ height: 32 }} />
                {found && q.trim().length >= 2 && (
                  <div style={{ display: "grid", gap: 4 }}>
                    {found.slice(0, 6).map((c) => <button key={c.id} className="btn sm" style={{ justifyContent: "flex-start" }} onClick={() => { setWho(c); setQ(""); }}>{c.name || "—"} · {c.email}</button>)}
                    {found.length === 0 && <div className="small" style={{ color: C.dim }}>No customer found. Type their details below instead.</div>}
                  </div>
                )}
                <div className="small" style={{ color: C.dim }}>…or someone without an account:</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input className="input" placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} style={{ width: 170, height: 32 }} />
                  <input className="input" placeholder="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} style={{ width: 200, height: 32 }} />
                </div>
              </>
            )}
            <input className="input" placeholder="WhatsApp number, e.g. 0803 123 4567" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} style={{ width: 260, height: 32 }} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="btn sm primary" onClick={() => send("email")}>Send by email</button>
              <button className="btn sm primary" onClick={() => send("whatsapp")}>Send on WhatsApp</button>
              <button className="btn sm" onClick={() => send("link")}>Just make a link</button>
            </div>
            <div className="small" style={{ color: C.dim }}>…or <button className="btn sm" onClick={askAll}>Email every customer</button> (shows how many first)</div>
            {last && (
              <div className="card" style={{ display: "grid", gap: 6 }}>
                <div className="small" style={{ whiteSpace: "pre-wrap" }}>{last.text}</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn sm" onClick={() => copy(last.text)}>Copy message</button>
                  <button className="btn sm" onClick={() => copy(last.link)}>Copy link</button>
                  {last.whatsapp && <a className="btn sm" href={last.whatsapp} target="_blank" rel="noopener noreferrer">Open WhatsApp again</a>}
                </div>
              </div>
            )}
          </div>
        </Card>
      )}
      <Card title="Requests sent">
        {!data ? <Loading error={error} /> : data.length === 0 ? <div className="small" style={{ color: C.dim }}>None yet.</div> : (
          <div style={{ display: "grid", gap: 8 }}>
            {data.map((i) => {
              const [label, color] = status(i);
              return (
                <div key={i.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", borderBottom: "1px solid rgba(255,255,255,.06)", paddingBottom: 6 }}>
                  <span className="small"><b>{i.name || i.email || i.phone}</b> · {i.channel === "whatsapp" ? "WhatsApp" : i.channel === "email" ? "email" : "link"} · {ago(i.createdAt)} by {i.sentBy}</span>
                  <span className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    {i.rating ? <Stars n={i.rating} /> : null}<span style={{ color }}>{label}</span>
                    {!i.usedAt && <button className="btn sm" onClick={() => copy(i.link)}>Copy link</button>}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </>
  );
}

function Add({ manage, done }: { manage: boolean; done: () => void }) {
  const { run } = useActions();
  const [f, setF] = useState({ rating: 5, body: "", displayName: "", business: "", publish: true });
  if (!manage) return <Card title="Add a review"><div className="small" style={{ color: C.dim }}>You need billing permission to add reviews.</div></Card>;
  const save = async () => {
    if (await run(() => api("POST", "/api/reviews", { ...f, business: f.business || null }), f.publish ? "Added: it's on the website" : "Added (not on the website yet)")) done();
  };
  return (
    <Card title="Add a review" note="For a review a customer sent you on WhatsApp, by email or said on the phone. Use their real words and the name they're happy to show.">
      <div style={{ display: "grid", gap: 10, maxWidth: 560 }}>
        <Stars n={f.rating} pick={(n) => setF({ ...f, rating: n })} />
        <textarea className="input" rows={4} placeholder="What they said" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} style={{ padding: 8 }} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input className="input" placeholder="Name shown, e.g. Mrs. Bello" value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} style={{ width: 220, height: 32 }} />
          <input className="input" placeholder="Business and city (optional)" value={f.business} onChange={(e) => setF({ ...f, business: e.target.value })} style={{ width: 260, height: 32 }} />
        </div>
        <label className="small" style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={f.publish} onChange={(e) => setF({ ...f, publish: e.target.checked })} /> Show it on the website now
        </label>
        <div><button className="btn sm primary" onClick={save}>Add review</button></div>
      </div>
    </Card>
  );
}
