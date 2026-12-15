"use client";
// Marketing: your cards, posted to Facebook and LinkedIn by themselves, and ready to send to WhatsApp and TikTok with one tap.
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Tag, Toggle, useActions } from "@/components/ui";

type Next = { id: string; brand: string; title: string; caption: string; posted: number } | null;
type Cfg = { enabled: boolean; times: string[]; brands: string[] };
type Data = {
  settings: { facebook: Cfg; linkedin: Cfg; x: Cfg };
  accounts: Record<string, { name: string; id: string; expiresAt: string | null } | undefined>;
  next: Record<"facebook" | "linkedin" | "x" | "whatsapp" | "tiktok", Next>;
  nextAt: { facebook: string | null; linkedin: string | null; x: string | null };
  brands: { brand: string; cards: number; auto: number }[];
  recent: { id: string; platform: string; how: string; status: string; error: string | null; at: string; title: string; brand: string }[];
};
type CardRow = { id: string; brand: string; title: string; caption: string; auto: boolean; active: boolean; posts: Record<string, number> | null };
const NAME: Record<string, string> = { facebook: "Facebook", linkedin: "LinkedIn", x: "X", whatsapp: "WhatsApp", tiktok: "TikTok" };
const img = (id: string) => `/api/marketing/cards/${id}/image`;
const daysLeft = (iso: string | null) => (iso ? Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000) : null);

async function pictureFile(id: string, title: string) {
  const blob = await (await fetch(img(id), { credentials: "same-origin" })).blob();
  return new File([blob], `${title.replace(/[^\w-]+/g, "-").slice(0, 40) || "card"}.${blob.type === "image/jpeg" ? "jpg" : blob.type === "image/webp" ? "webp" : "png"}`, { type: blob.type });
}

// WhatsApp and TikTok: the card and its write-up, ready to send from the phone.
function ByHand({ platform, card, reload }: { platform: "whatsapp" | "tiktok"; card: Next; reload: () => void }) {
  const { run, toast } = useActions();
  if (!card) return <Card title={NAME[platform]}><div className="empty">No card yet. Add cards below.</div></Card>;
  const share = async () => {
    try {
      const file = await pictureFile(card.id, card.title);
      const data: ShareData = { files: [file], text: card.caption };
      if (navigator.canShare?.(data)) { await navigator.share(data); return; }
      await navigator.clipboard.writeText(card.caption);
      toast("Your browser can't share pictures. The write-up is copied. Use Download, then post it from your phone.");
    } catch (e: any) { if (e?.name !== "AbortError") toast("Couldn't open sharing. Use Download and Copy.", true); }
  };
  const download = async () => { const f = await pictureFile(card.id, card.title); const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); };
  const copy = async () => { await navigator.clipboard.writeText(card.caption); toast("Write-up copied"); };
  const done = async () => { if (await run(() => api("POST", "/api/marketing/post", { cardId: card.id, platform }), `Recorded. The next ${NAME[platform]} card is ready.`)) reload(); };
  return (
    <Card title={`${NAME[platform]}: post this card`} note={`${card.brand} · ${card.title}${card.posted ? ` · posted here ${card.posted}×` : ""}`}>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-start" }}>
        <img src={img(card.id)} alt={card.title} width={200} height={200} style={{ borderRadius: 10, objectFit: "cover", background: "rgba(255,255,255,.05)" }} />
        <div style={{ flex: 1, minWidth: 220, display: "grid", gap: 8 }}>
          <div className="small" style={{ whiteSpace: "pre-wrap", maxHeight: 150, overflow: "auto", color: "rgba(236,237,239,.8)" }}>{card.caption}</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn sm primary" onClick={share}>Share</button>
            <button className="btn sm" onClick={download}>Download</button>
            <button className="btn sm" onClick={copy}>Copy write-up</button>
            <button className="btn sm" onClick={done}>I posted it ✓</button>
          </div>
          <div className="small" style={{ color: C.dim }}>On your phone, <b>Share</b> opens {NAME[platform]} with the picture and write-up. Then tap <b>I posted it</b> so the next card comes up.</div>
        </div>
      </div>
    </Card>
  );
}

const HELP: Record<string, string[]> = {
  x: [
    "Go to developer.x.com and sign in with your normal Chrome (not Incognito). Create a project and an app inside it.",
    "Open the app → Settings → User authentication settings → Set up. Choose App permissions: Read and write. Type of app: Web App. Callback URL and Website: https://royalmancloud.com. Save.",
    "Open Keys and tokens. Under Consumer Keys press Regenerate and copy the API Key and API Key Secret. Under Authentication Tokens, Access Token and Secret, press Generate and copy both. (Do it after you set Read and write, or the token will be read-only.)",
    "Paste the four keys in the boxes below. They are kept sealed and never shown again.",
  ],
  facebook: [
    "Go to developers.facebook.com → My Apps → Create app (type: Business). Add yourself as an admin.",
    "Open Tools → Graph API Explorer. Choose your app, then “Get Page Access Token”. Allow pages_show_list, pages_read_engagement and pages_manage_posts, and pick your Royalman Cloud Page.",
    "Make it permanent: in the Access Token Debugger tap “Extend Access Token”, then in the Explorer ask for me/accounts with that long token. The Page token it returns does not expire.",
    "Copy that Page token and the Page ID (on your Page: About → Page transparency) into the boxes below.",
  ],
  linkedin: [
    "Go to linkedin.com/developers → Create app. Link it to your company Page (LinkedIn asks for one).",
    "On the Products tab add “Share on LinkedIn” and “Sign In with LinkedIn using OpenID Connect”.",
    "On the Auth tab open the OAuth token tool, tick w_member_social, openid and profile, and generate a token with your own login.",
    "Paste the token below. It lasts about 60 days, so connect again when this page warns you.",
  ],
};

function Autopilot({ platform, data, reload }: { platform: "facebook" | "linkedin" | "x"; data: Data; reload: () => void }) {
  const { run } = useActions();
  const cfg = data.settings[platform], acct = data.accounts[platform];
  const [token, setToken] = useState(""), [pageId, setPageId] = useState("");
  const [xk, setXk] = useState({ ck: "", cs: "", at: "", ats: "" });
  const [times, setTimes] = useState(cfg.times.join(", "));
  const left = daysLeft(acct?.expiresAt ?? null);
  const save = async (patch: Partial<Cfg>) => {
    const t = (patch.times ?? times.split(/[,\s]+/).filter(Boolean)) as string[];
    if (await run(() => api("POST", "/api/marketing/settings", { [platform]: { ...cfg, times: t, ...patch } }), "Saved")) reload();
  };
  const connect = async () => { if (await run(() => api("POST", `/api/marketing/accounts/${platform}`, platform === "x" ? { keys: xk } : { token, accountId: pageId || undefined }), `${NAME[platform]} connected`)) { setToken(""); setXk({ ck: "", cs: "", at: "", ats: "" }); reload(); } };
  const next = data.next[platform];
  return (
    <Card title={`${NAME[platform]} autopilot`} note={acct ? <>Connected as <b>{acct.name || acct.id}</b>{left !== null && <span style={{ color: left <= 7 ? C.warn : C.dim }}> · connection ends in {left} day{left === 1 ? "" : "s"}</span>}</> : "Not connected yet"}
      action={acct ? <Toggle on={cfg.enabled} onClick={() => save({ enabled: !cfg.enabled })} label={`${NAME[platform]} autopilot`} /> : undefined}>
      {acct ? (
        <div style={{ display: "grid", gap: 10 }}>
          <div className="small">{cfg.enabled ? <>Posting by itself. Next: <b>{data.nextAt[platform]}</b>{next ? <> · <b>{next.title}</b></> : " · no card to post"}</> : "Switched off. Turn it on to start posting at the times below."}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label className="small" style={{ display: "grid", gap: 2 }}>Times each day (Lagos), up to 4
              <input className="input" style={{ width: 200 }} value={times} onChange={(e) => setTimes(e.target.value)} placeholder="09:00, 17:00" />
            </label>
            {times !== cfg.times.join(", ") && <button className="btn sm primary" onClick={() => save({})}>Save times</button>}
          </div>
          <div className="small">Take cards from:{" "}
            {data.brands.map((b) => {
              const on = cfg.brands.includes(b.brand);
              return <label key={b.brand} style={{ marginRight: 12 }}><input type="checkbox" checked={on} onChange={() => { const n = on ? cfg.brands.filter((x) => x !== b.brand) : [...cfg.brands, b.brand]; if (n.length) save({ brands: n }); }} /> {b.brand} <span style={{ color: C.dim }}>({b.auto})</span></label>;
            })}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {next && <button className="btn sm" onClick={async () => { if (await run(() => api("POST", "/api/marketing/post", { cardId: next.id, platform }), `Posted to ${NAME[platform]}`)) reload(); }}>Post the next card now</button>}
            <button className="btn sm" onClick={async () => { if (await run(() => api("DELETE", `/api/marketing/accounts/${platform}`), "Disconnected")) reload(); }}>Disconnect</button>
          </div>
        </div>
      ) : (
        <details open>
          <summary style={{ cursor: "pointer" }}><b>How to connect {NAME[platform]}</b> (about 10 minutes, once)</summary>
          <ol className="small" style={{ margin: "8px 0 10px 18px", display: "grid", gap: 4, color: "rgba(236,237,239,.8)" }}>{HELP[platform].map((s) => <li key={s}>{s}</li>)}</ol>
          <div style={{ display: "grid", gap: 8, maxWidth: 560 }}>
            {platform === "facebook" && <input className="input" name="fb-page-id" autoComplete="off" placeholder="Facebook Page ID" value={pageId} onChange={(e) => setPageId(e.target.value.trim())} />}
            {platform === "x" ? (["ck", "cs", "at", "ats"] as const).map((k) => (
              <input key={k} className="input" name={`x-${k}`} type="text" autoComplete="off" spellCheck={false} data-lpignore="true" data-1p-ignore style={{ WebkitTextSecurity: "disc" } as React.CSSProperties}
                placeholder={{ ck: "API Key", cs: "API Key Secret", at: "Access Token", ats: "Access Token Secret" }[k]} value={xk[k]} onChange={(e) => setXk({ ...xk, [k]: e.target.value.trim() })} />
            )) : <input className="input" name={`${platform}-token`} type="text" autoComplete="off" spellCheck={false} data-lpignore="true" data-1p-ignore style={{ WebkitTextSecurity: "disc" } as React.CSSProperties} placeholder={`${NAME[platform]} access token`} value={token} onChange={(e) => setToken(e.target.value.trim())} />}
            <div><button className="btn sm primary" disabled={platform === "x" ? Object.values(xk).some((v) => v.length < 10) : token.length < 20 || (platform === "facebook" && !pageId)} onClick={connect}>Connect {NAME[platform]}</button></div>
          </div>
        </details>
      )}
    </Card>
  );
}

function Upload({ brands, reload }: { brands: string[]; reload: () => void }) {
  const { run, toast } = useActions();
  const [f, setF] = useState({ brand: brands[0] ?? "royalman", title: "", caption: "" });
  const [file, setFile] = useState<File | null>(null);
  const go = async () => {
    if (!file) return;
    const image = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => no(new Error("read")); r.readAsDataURL(file); }).catch(() => "");
    if (!image) return toast("Couldn't read that picture", true);
    if (await run(() => api("POST", "/api/marketing/cards", { ...f, title: f.title || file.name.replace(/\.[^.]+$/, ""), image }), "Card added")) { setFile(null); setF({ ...f, title: "", caption: "" }); reload(); }
  };
  return (
    <div style={{ display: "grid", gap: 8, maxWidth: 640, marginTop: 12 }}>
      <b className="small">Add a card</b>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input className="input" style={{ width: 150 }} list="brands" placeholder="Brand" value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} />
        <datalist id="brands">{brands.map((b) => <option key={b} value={b} />)}</datalist>
        <input className="input" style={{ flex: 1, minWidth: 180 }} placeholder="Name (optional)" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </div>
      <textarea className="input" rows={4} placeholder="Write-up: the words that go with the card, with the link and hashtags" value={f.caption} onChange={(e) => setF({ ...f, caption: e.target.value })} style={{ height: "auto", padding: "8px 12px", fontFamily: "inherit" }} />
      <div><button className="btn sm primary" disabled={!file || f.brand.length < 2} onClick={go}>Add card</button></div>
    </div>
  );
}

function Library({ data, reload }: { data: Data; reload: () => void }) {
  const { data: cards, reload: reloadCards } = useApi<CardRow[]>("/api/marketing/cards");
  const { run, setModal, modalEl } = useActions();
  const [brand, setBrand] = useState("all"), [editing, setEditing] = useState<string | null>(null), [text, setText] = useState("");
  const refresh = () => { reloadCards(); reload(); };
  const patch = async (id: string, body: object, msg = "Saved") => { if (await run(() => api("PATCH", `/api/marketing/cards/${id}`, body), msg)) refresh(); };
  const shown = (cards ?? []).filter((c) => brand === "all" || c.brand === brand);
  return (
    <Card title={`Your cards · ${cards?.length ?? 0}`} note="“Autopilot” means Facebook and LinkedIn may post it by themselves. Leave it off for cards that need care, such as betting.">
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        {["all", ...data.brands.map((b) => b.brand)].map((b) => <button key={b} className={`btn sm${brand === b ? " primary" : ""}`} onClick={() => setBrand(b)}>{b}</button>)}
      </div>
      {!cards ? <Loading /> : !shown.length ? <div className="empty">No cards here yet.</div> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 12, maxHeight: 760, overflow: "auto" }}>
          {shown.map((c) => (
            <div key={c.id} style={{ display: "grid", gap: 6, alignContent: "start", opacity: c.active ? 1 : 0.5 }}>
              <img src={img(c.id)} alt={c.title} loading="lazy" style={{ width: "100%", aspectRatio: "1", objectFit: "cover", borderRadius: 8, background: "rgba(255,255,255,.05)" }} />
              <div className="small"><b>{c.title}</b> <Tag>{c.brand}</Tag></div>
              <div className="small" style={{ color: C.dim }}>{Object.entries(c.posts ?? {}).map(([p, n]) => `${NAME[p]} ${n}×`).join(" · ") || "not posted yet"}</div>
              {editing === c.id ? (
                <>
                  <textarea className="input" rows={6} value={text} onChange={(e) => setText(e.target.value)} style={{ height: "auto", padding: "8px 12px", fontFamily: "inherit" }} />
                  <div style={{ display: "flex", gap: 6 }}><button className="btn sm primary" onClick={async () => { await patch(c.id, { caption: text }); setEditing(null); }}>Save</button><button className="btn sm" onClick={() => setEditing(null)}>Cancel</button></div>
                </>
              ) : (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <label className="small"><input type="checkbox" checked={c.auto} onChange={() => patch(c.id, { auto: !c.auto })} /> Autopilot</label>
                  <button className="btn sm" onClick={() => { setEditing(c.id); setText(c.caption); }}>Write-up</button>
                  <button className="btn sm" onClick={() => patch(c.id, { active: !c.active }, c.active ? "Paused" : "Back in use")}>{c.active ? "Pause" : "Use"}</button>
                  <button className="btn sm" onClick={() => setModal({ title: `Delete “${c.title}”?`, body: "The picture and its post history are removed.", cta: "Delete", danger: true, run: async () => { await run(() => api("DELETE", `/api/marketing/cards/${c.id}`), "Deleted"); refresh(); } })}>Delete</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <Upload brands={data.brands.map((b) => b.brand)} reload={refresh} />
      {modalEl}
    </Card>
  );
}

export default function Marketing() {
  const { data, error, reload } = useApi<Data>("/api/marketing", { interval: 30000 });
  if (!data) return <Loading error={error} />;
  return (
    <div className="screen">
      <div className="note">Facebook, LinkedIn and X post your cards by themselves once connected. WhatsApp and TikTok can&apos;t be automated, so each shows the next card with a <b>Share</b> button: open this page on your phone, tap Share, post, then tap <b>I posted it</b>.</div>
      <div className="grid g2">
        <ByHand platform="whatsapp" card={data.next.whatsapp} reload={reload} />
        <ByHand platform="tiktok" card={data.next.tiktok} reload={reload} />
      </div>
      <div className="grid g2">
        <Autopilot platform="facebook" data={data} reload={reload} />
        <Autopilot platform="linkedin" data={data} reload={reload} />
      </div>
      <div className="grid g2">
        <Autopilot platform="x" data={data} reload={reload} />
      </div>
      <Library data={data} reload={reload} />
      <Card title="What was posted" flush>
        {!data.recent.length ? <div className="empty">Nothing posted yet.</div> : data.recent.map((p) => (
          <div key={p.id} className="row" style={{ gap: 10, padding: "8px 16px", borderTop: "1px solid rgba(255,255,255,.06)", flexWrap: "wrap" }}>
            <Tag kind={p.status === "posted" ? "ok" : p.status === "failed" ? "bad" : "warn"}>{p.status}</Tag>
            <b>{NAME[p.platform]}</b><span className="small">{p.title} · {p.brand}</span>
            <span className="small" style={{ color: C.dim }}>{p.how === "auto" ? "by itself" : "by hand"} · {ago(p.at)}</span>
            {p.error && <span className="small" style={{ color: C.bad }}>{p.error}</span>}
          </div>
        ))}
      </Card>
    </div>
  );
}
