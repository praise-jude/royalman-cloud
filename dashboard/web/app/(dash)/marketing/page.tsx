"use client";
// Marketing: your cards, posted to Facebook and LinkedIn by themselves, and ready to send to WhatsApp and TikTok with one tap.
import { useEffect, useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Tag, Toggle, useActions } from "@/components/ui";

type Next = { id: string; brand: string; title: string; caption: string; posted: number } | null;
type Cfg = { enabled: boolean; times: string[]; brands: string[] };
type Remind = { enabled: boolean; times: string[] };
type XApp = { configured: boolean; clientId: string; hasSecret: boolean; source: string | null; callbackUrl: string };
type Data = {
  xApp: XApp;
  settings: { facebook: Cfg; linkedin: Cfg; x: Cfg; telegram: Cfg; threads: Cfg; discord: Cfg; whatsapp: Remind; tiktok: Remind };
  telegramAlerts: boolean;
  accounts: Record<string, { name: string; id: string; expiresAt: string | null } | undefined>;
  next: Record<"facebook" | "linkedin" | "x" | "telegram" | "threads" | "discord" | "whatsapp" | "tiktok", Next>;
  nextAt: { facebook: string | null; linkedin: string | null; x: string | null; telegram: string | null; threads: string | null; discord: string | null; whatsapp: string | null; tiktok: string | null };
  brands: { brand: string; cards: number; auto: number }[];
  broken?: Record<string, { error: string | null; at: string }>;
  recent: { id: string; platform: string; how: string; status: string; error: string | null; at: string; title: string; brand: string }[];
};
type CardRow = { id: string; brand: string; title: string; caption: string; auto: boolean; active: boolean; posts: Record<string, number> | null };
const NAME: Record<string, string> = { facebook: "Facebook", linkedin: "LinkedIn", x: "X", telegram: "Telegram", threads: "Threads", discord: "Discord", whatsapp: "WhatsApp", tiktok: "TikTok" };
const img = (id: string) => `/api/marketing/cards/${id}/image`;
const daysLeft = (iso: string | null) => (iso ? Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000) : null);

async function pictureFile(id: string, title: string) {
  const blob = await (await fetch(img(id), { credentials: "same-origin" })).blob();
  return new File([blob], `${title.replace(/[^\w-]+/g, "-").slice(0, 40) || "card"}.${blob.type === "image/jpeg" ? "jpg" : blob.type === "image/webp" ? "webp" : "png"}`, { type: blob.type });
}

const isPhone = () => typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
// Share a card. Phone: the share menu with the picture and write-up. Computer, WhatsApp: the picture is copied and
// WhatsApp opens with the write-up typed (Ctrl+V adds the picture). Computer, TikTok: download and copy.
async function shareCard(card: { id: string; title: string; caption: string }, platform: "whatsapp" | "tiktok", toast: (m: string, err?: boolean) => void, ready?: File | null) {
  try {
    const f = ready ?? (await pictureFile(card.id, card.title));
    const data: ShareData = { files: [f], text: card.caption };
    if (isPhone() && navigator.canShare?.(data)) {
      // WhatsApp Status: the write-up is copied first, in case WhatsApp drops it from the share — paste it as the caption.
      if (platform === "whatsapp") await navigator.clipboard?.writeText(card.caption).catch(() => {});
      await navigator.share(data);
      if (platform === "whatsapp") toast("In WhatsApp pick “My status” at the top. If the write-up isn't there, paste it as the caption.");
      return;
    }
    if (platform === "whatsapp") {
      // A computer: WhatsApp Web posts Status too (Status → + → the picture). Picture downloaded, write-up copied.
      await navigator.clipboard.writeText(card.caption).catch(() => {});
      const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.click();
      window.open("https://web.whatsapp.com/", "_blank", "noopener");
      toast("Picture downloaded and write-up copied. In WhatsApp Web open Status (the circle icon) → + → Photos, pick the picture and paste the write-up as the caption.");
      return;
    }
    await navigator.clipboard.writeText(card.caption);
    const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.click();
    toast("Picture downloaded and write-up copied. TikTok photo posts are made in the TikTok app on your phone.");
  } catch (e: any) { if (e?.name !== "AbortError") toast("Couldn't open sharing. Use Download and Copy write-up.", true); }
}

// WhatsApp and TikTok: the card and its write-up, ready to send from the phone.
function ByHand({ platform, card, reload, data }: { platform: "whatsapp" | "tiktok"; card: Next; reload: () => void; data: Data }) {
  const { run, toast } = useActions();
  const [file, setFile] = useState<File | null>(null);
  // The picture is fetched as soon as the card shows: a share opened after a slow download can be blocked.
  useEffect(() => { if (!card) return; let on = true; setFile(null); pictureFile(card.id, card.title).then((f) => on && setFile(f)).catch(() => {}); return () => { on = false; }; }, [card?.id, card?.title]);
  if (!card) return <Card title={NAME[platform]}><div className="empty">No card yet. Add cards below.</div></Card>;
  const reminder = <Reminder platform={platform} data={data} reload={reload} />;
  const phone = isPhone();
  const share = () => shareCard(card, platform, toast, file);
  const download = async () => { const f = await pictureFile(card.id, card.title); const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); };
  const copy = async () => { await navigator.clipboard.writeText(card.caption); toast("Write-up copied"); };
  const done = async () => { if (await run(() => api("POST", "/api/marketing/post", { cardId: card.id, platform }), `Recorded. The next ${NAME[platform]} card is ready.`)) reload(); };
  return (
    <Card title={platform === "whatsapp" ? "WhatsApp Status: post this card" : `${NAME[platform]}: post this card`} note={`${card.brand} · ${card.title}${card.posted ? ` · posted here ${card.posted}×` : ""}`}>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-start" }}>
        <img src={img(card.id)} alt={card.title} width={200} height={200} style={{ borderRadius: 10, objectFit: "cover", background: "rgba(255,255,255,.05)" }} />
        <div style={{ flex: 1, minWidth: 220, display: "grid", gap: 8 }}>
          <div className="small" style={{ whiteSpace: "pre-wrap", maxHeight: 150, overflow: "auto", color: "rgba(236,237,239,.8)" }}>{card.caption}</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn sm primary" onClick={share}>{platform === "whatsapp" ? "Post to Status" : "Share"}</button>
            <button className="btn sm" onClick={download}>Download</button>
            <button className="btn sm" onClick={copy}>Copy write-up</button>
            <button className="btn sm" onClick={done}>I posted it ✓</button>
          </div>
          <div className="small" style={{ color: C.dim }}>{platform === "whatsapp" ? (phone ? <><b>Post to Status</b> copies the write-up and opens sharing: pick <b>WhatsApp</b>, then <b>My status</b> at the top of the list (not a chat). Paste the write-up as the caption if it isn&apos;t there.</> : <><b>Post to Status</b> downloads the picture, copies the write-up and opens WhatsApp Web: Status (circle icon) → <b>+</b> → Photos, pick the picture, paste the write-up as the caption.</>) : phone ? <>On your phone, <b>Share</b> opens {NAME[platform]} with the picture and write-up.</> : <>On a computer this downloads the picture and copies the write-up. TikTok photo posts are made in the app, so open this page on your phone.</>} Then tap <b>I posted it</b> so the next card comes up.</div>
        </div>
      </div>
      {reminder}
    </Card>
  );
}

// WhatsApp Status / TikTok can't be posted by software, so the next card comes to the owner's Telegram at a set time.
function Reminder({ platform, data, reload }: { platform: "whatsapp" | "tiktok"; data: Data; reload: () => void }) {
  const { run } = useActions();
  const cfg = data.settings[platform];
  const [times, setTimes] = useState(cfg.times.join(", "));
  const save = async (patch: Partial<Remind>) => {
    const t = (patch.times ?? times.split(/[,\s]+/).filter(Boolean)) as string[];
    if (await run(() => api("POST", "/api/marketing/settings", { [platform]: { ...cfg, times: t, ...patch } }), "Saved")) reload();
  };
  const label = platform === "whatsapp" ? "WhatsApp Status" : "TikTok";
  return (
    <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid rgba(255,255,255,.08)", display: "grid", gap: 8 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <b className="small" style={{ flex: 1 }}>Daily {label} reminder on Telegram</b>
        <Toggle on={cfg.enabled} onClick={() => save({ enabled: !cfg.enabled })} label={`${label} reminder`} />
      </div>
      {!data.telegramAlerts ? <div className="small" style={{ color: C.warn }}>Telegram alerts aren&apos;t set up on the server, so no reminder can be sent.</div>
        : <div className="small" style={{ color: C.dim }}>{cfg.enabled ? <>Next: <b>{data.nextAt[platform]}</b> — the picture and its write-up come to your Telegram with the steps; share from your phone in a few taps. It then counts as posted, so the next card comes up.</> : "Switched off."}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="small" style={{ display: "grid", gap: 2 }}>Time each day (Lagos)
          <input className="input" style={{ width: 160 }} value={times} onChange={(e) => setTimes(e.target.value)} placeholder="08:00" />
        </label>
        {times !== cfg.times.join(", ") && <button className="btn sm primary" onClick={() => save({})}>Save time</button>}
        {data.telegramAlerts && <button className="btn sm" onClick={async () => { if (await run(() => api("POST", "/api/marketing/remind", { platform }), "Sent to your Telegram")) reload(); }}>Send to my Telegram now</button>}
      </div>
    </div>
  );
}

const HELP: Record<string, string[]> = {
  telegram: [
    "In Telegram, open the chat with @BotFather and send /newbot. Choose a name and a username ending in bot. BotFather gives you a token (long text with a colon). Keep it private.",
    "Make your channel: Telegram → New Channel. Choose Public and pick an address like royalmancloud (people can find it).",
    "Open the channel → Administrators → Add administrator → search for your bot → allow “Post messages” → Save.",
    "Type the channel below (like @royalmancloud) and paste the bot token. We check both with Telegram before saving.",
  ],
  x: [
    "Go to developer.x.com and sign in in a normal Chrome window (not Incognito). Create a project and an app inside it.",
    "Open the app → Settings → User authentication settings → Set up. App permissions: Read and write. Type of app: Web App, Automated App or Bot (a confidential client). Save.",
    "In the same form, Callback URI / Redirect URL: copy the address shown below (“Callback URL”) exactly. Website URL: https://royalmancloud.com. Save.",
    "Open Keys and tokens → OAuth 2.0 Client ID and Client Secret. Copy both and paste them in the two boxes below. They are kept sealed on the server and never shown again.",
    "Press Connect X, sign in to X, and press Authorize app. You come back here connected.",
  ],
  facebook: [
    "Go to developers.facebook.com → My Apps → Create app (type: Business). Add yourself as an admin.",
    "Open Tools → Graph API Explorer. Choose your app, then “Get Page Access Token”. Allow pages_show_list, pages_read_engagement and pages_manage_posts, and pick your Royalman Cloud Page.",
    "Make it permanent: in the Access Token Debugger tap “Extend Access Token”, then in the Explorer ask for me/accounts with that long token. The Page token it returns does not expire.",
    "Copy that Page token and the Page ID (on your Page: About → Page transparency) into the boxes below.",
  ],
  threads: [
    "Go to developers.facebook.com → My Apps → Create app. Choose the use case “Access the Threads API”.",
    "In the app: Use cases → Access the Threads API → Customize. Add the permissions threads_basic and threads_content_publish.",
    "App roles → Roles → Add people → Threads Tester: add your Threads account (@royalmandigital). Then on threads.com → Settings → Account → Website permissions → Invites, accept it.",
    "Back in the app: Use cases → Threads API → Settings → User Token Generator → Generate access token for @royalmandigital. Paste it below. It lasts 60 days and we renew it by ourselves every week.",
  ],
  discord: [
    "In Discord, make a server for Royalman Cloud (or use yours) and a channel for the posts, like #announcements. Turn it into an Announcement channel if you like, so other servers can follow it.",
    "Open the channel's settings (the gear next to its name) → Integrations → Webhooks → New Webhook. Name it Royalman Cloud and give it our logo.",
    "Press Copy Webhook URL and paste it below (here only, never in a chat). It works like a password for that channel. We check it with Discord before saving.",
  ],
  linkedin: [
    "Go to linkedin.com/developers → Create app. Link it to your company Page (LinkedIn asks for one).",
    "On the Products tab add “Share on LinkedIn” and “Sign In with LinkedIn using OpenID Connect”.",
    "On the Auth tab open the OAuth token tool, tick w_member_social, openid and profile, and generate a token with your own login.",
    "Paste the token below. It lasts about 60 days, so connect again when this page warns you.",
  ],
};

function Autopilot({ platform, data, reload }: { platform: "facebook" | "linkedin" | "x" | "telegram" | "threads" | "discord"; data: Data; reload: () => void }) {
  const { run, toast } = useActions();
  const cfg = data.settings[platform], acct = data.accounts[platform];
  const [token, setToken] = useState(""), [pageId, setPageId] = useState("");
  const [xId, setXId] = useState(""), [xSecret, setXSecret] = useState("");
  const [times, setTimes] = useState(cfg.times.join(", "));
  const left = daysLeft(acct?.expiresAt ?? null);
  const save = async (patch: Partial<Cfg>) => {
    const t = (patch.times ?? times.split(/[,\s]+/).filter(Boolean)) as string[];
    if (await run(() => api("POST", "/api/marketing/settings", { [platform]: { ...cfg, times: t, ...patch } }), "Saved")) reload();
  };
  const connect = async () => { if (await run(() => api("POST", `/api/marketing/accounts/${platform}`, { token, accountId: pageId || undefined }), `${NAME[platform]} connected`)) { setToken(""); reload(); } };
  const xApp = data.xApp;
  const saveXApp = async () => { if (await run(() => api("POST", "/api/marketing/x/app", { clientId: xId || xApp.clientId, clientSecret: xSecret || undefined }), "Saved")) { setXSecret(""); setXId(""); reload(); } };
  const connectX = async () => { try { const r = await api<{ url: string }>("POST", "/api/marketing/x/connect"); window.location.href = r.url; } catch (e: any) { toast(e.message, true); } };
  useEffect(() => { // X sends the admin back to this page with the result in the address
    if (platform !== "x") return;
    const q = new URLSearchParams(window.location.search), r = q.get("x");
    if (!r) return;
    if (r === "connected") toast(`X connected${q.get("name") ? ` as ${q.get("name")}` : ""}`); else toast(q.get("msg") || "X did not connect", true);
    window.history.replaceState(null, "", window.location.pathname);
    reload();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const next = data.next[platform];
  return (
    <Card title={`${NAME[platform]} autopilot`} note={acct ? <>Connected as <b>{acct.name || acct.id}</b>{left !== null && <span style={{ color: left <= 7 ? C.warn : C.dim }}> · connection ends in {left} day{left === 1 ? "" : "s"}</span>}</> : "Not connected yet"}
      action={acct ? <Toggle on={cfg.enabled} onClick={() => save({ enabled: !cfg.enabled })} label={`${NAME[platform]} autopilot`} /> : undefined}>
      {acct ? (
        <div style={{ display: "grid", gap: 10 }}>
          {data.broken?.[platform] && (
            <div className="small" style={{ color: C.bad }}><b>Not posting.</b> The last try failed: {data.broken[platform].error ?? "unknown error"}{/expired|session|token|connect/i.test(data.broken[platform].error ?? "") ? " Connect it again below with a new key." : ""}</div>
          )}
          <div className="small">{cfg.enabled ? <>{data.broken?.[platform] ? "Will try again" : "Posting by itself"}. Next: <b>{data.nextAt[platform]}</b>{next ? <> · <b>{next.title}</b></> : " · no card to post"}</> : "Switched off. Turn it on to start posting at the times below."}</div>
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
            {(platform === "facebook" || platform === "telegram") && <input className="input" name={platform === "telegram" ? "tg-channel" : "fb-page-id"} autoComplete="off" placeholder={platform === "telegram" ? "Telegram channel, like @royalmancloud" : "Facebook Page ID"} value={pageId} onChange={(e) => setPageId(e.target.value.trim())} />}
            {platform === "x" ? <>
              <div className="small" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>Callback URL
                <code className="mono" style={{ wordBreak: "break-all" }}>{xApp.callbackUrl}</code>
                <button className="btn sm" onClick={() => navigator.clipboard?.writeText(xApp.callbackUrl).then(() => toast("Copied"))}>Copy</button></div>
              <input className="input mono" name="x-client-id" type="text" autoComplete="off" spellCheck={false} data-lpignore="true" data-1p-ignore placeholder={xApp.clientId ? `Client ID (saved: ${xApp.clientId.slice(0, 6)}…)` : "Client ID"} value={xId} onChange={(e) => setXId(e.target.value.trim())} />
              <input className="input mono" name="x-client-secret" type="text" autoComplete="off" spellCheck={false} data-lpignore="true" data-1p-ignore style={{ WebkitTextSecurity: "disc" } as React.CSSProperties} placeholder={xApp.hasSecret ? "Client Secret (saved — leave empty to keep it)" : "Client Secret"} value={xSecret} onChange={(e) => setXSecret(e.target.value.trim())} />
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn sm" disabled={(!xId && !xApp.clientId) || (!xSecret && !xApp.hasSecret) || (!xId && !xSecret)} onClick={saveXApp}>Save the X app keys</button>
                <button className="btn sm primary" disabled={!xApp.configured} onClick={connectX}>Connect X</button>
              </div>
            </> : <>
              <input className="input" name={`${platform}-token`} type="text" autoComplete="off" spellCheck={false} data-lpignore="true" data-1p-ignore style={{ WebkitTextSecurity: "disc" } as React.CSSProperties} placeholder={platform === "discord" ? "Discord webhook URL (https://discord.com/api/webhooks/…)" : `${NAME[platform]} access token`} value={token} onChange={(e) => setToken(e.target.value.trim())} />
              <div><button className="btn sm primary" disabled={token.length < 20 || ((platform === "facebook" || platform === "telegram") && !pageId)} onClick={connect}>Connect {NAME[platform]}</button></div>
            </>}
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
  const { run, setModal, modalEl, toast } = useActions();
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
                  <button className="btn sm" onClick={() => shareCard(c, "whatsapp", toast)} title="Post this card to your WhatsApp Status">WhatsApp Status</button>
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
      <div className="note">Facebook, LinkedIn, X, Telegram, Threads and Discord post your cards by themselves once connected. WhatsApp Status and TikTok can&apos;t be posted by software, so each day the next card comes to your Telegram at the time you set (or use the <b>Share</b> button here on your phone, then tap <b>I posted it</b>).</div>
      <div className="grid g2">
        <ByHand platform="whatsapp" card={data.next.whatsapp} reload={reload} data={data} />
        <ByHand platform="tiktok" card={data.next.tiktok} reload={reload} data={data} />
      </div>
      <div className="grid g2">
        <Autopilot platform="facebook" data={data} reload={reload} />
        <Autopilot platform="linkedin" data={data} reload={reload} />
      </div>
      <div className="grid g2">
        <Autopilot platform="x" data={data} reload={reload} />
        <Autopilot platform="telegram" data={data} reload={reload} />
      </div>
      <div className="grid g2">
        <Autopilot platform="threads" data={data} reload={reload} />
        <Autopilot platform="discord" data={data} reload={reload} />
      </div>
      <Library data={data} reload={reload} />
      <Card title="What was posted" flush>
        {!data.recent.length ? <div className="empty">Nothing posted yet.</div> : data.recent.map((p) => (
          <div key={p.id} className="row" style={{ gap: 10, padding: "8px 16px", borderTop: "1px solid rgba(255,255,255,.06)", flexWrap: "wrap" }}>
            <Tag kind={p.status === "posted" ? "ok" : p.status === "failed" ? "bad" : "warn"}>{p.status}</Tag>
            <b>{NAME[p.platform]}</b><span className="small">{p.title} · {p.brand}</span>
            <span className="small" style={{ color: C.dim }}>{(p.platform === "whatsapp" || p.platform === "tiktok") && p.how === "auto" ? "sent to your Telegram" : p.how === "auto" ? "by itself" : "by hand"} · {ago(p.at)}</span>
            {p.error && <span className="small" style={{ color: C.bad }}>{p.error}</span>}
          </div>
        ))}
      </Card>
    </div>
  );
}
