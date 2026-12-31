"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { C, Card, Loading, Tabs, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

const ST: Record<string, [string, string]> = { on: ["CONNECTED", C.ok], todo: ["NOT SET", C.dim], warn: ["CHECK", C.warn] };
const CATS = ["All", "Payments", "Trading", "AI", "Data & auth", "KYC", "Messaging", "Infrastructure"];
const API_C: Record<string, string> = { LIVE: C.ok, BETA: C.gold, STAGING: C.warn };
const compact = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + "k" : String(n));

export default function ApiServices() {
  const [tab, setTab] = useState("int");
  const [cat, setCat] = useState("All");
  const { data: ints, reload: reloadInts } = useApi<any[]>("/api/integrations");
  const { data: gw, reload: reloadGw } = useApi<any>(tab === "gw" ? "/api/gateway" : null, { interval: 30000 });
  const can = useCan();
  const { setModal, modalEl, toast } = useActions();
  const [shown, setShown] = useState<{ key: string; hmac?: string } | null>(null);

  const setKey = (a: any) => setModal({
    title: `${a.status === "todo" ? "Add" : "Rotate"} ${a.envKey}`, cta: "Save encrypted",
    body: <>Paste the value once. It's encrypted with age, written only to: <b>{a.apps.join(", ")}</b>, and never shown again.</>,
    fields: [{ key: "value", label: a.envKey, type: "password" }, { key: "redeploy", label: "Redeploy those apps now?", options: ["yes", "no"] }],
    run: async (v) => {
      const r = await api("PUT", `/api/integrations/${a.id}`, { value: v.value, redeploy: v.redeploy !== "no" });
      toast(r.redeploy?.pending ? `${a.name} key saved · redeploy waiting for approval` : r.redeploy?.redeployed?.length ? `${a.name} key saved · redeploying ${r.redeploy.redeployed.join(", ")}` : `${a.name} key saved · applies on next deploy`);
      reloadInts();
    },
  });
  const issue = () => setModal({
    title: "Issue API key", cta: "Issue key",
    body: "The key is shown once. Only a SHA-256 hash is stored, so it can't be recovered — issue a new one if it's lost.",
    fields: [{ key: "label", label: "Who is it for", placeholder: "Partner · LendX" }, { key: "scopes", label: "Scopes (comma-separated)", placeholder: "forex:read" }, { key: "rate", label: "Rate limit per minute", placeholder: "60" }, { key: "env", label: "Environment", options: ["live", "test"] }, { key: "hmac", label: "Require HMAC-signed requests", options: ["no", "yes"] }],
    run: async (v) => {
      const r = await api("POST", "/api/gateway/keys", { label: v.label, scopes: v.scopes.split(",").map((s) => s.trim()).filter(Boolean), ratePerMin: Number(v.rate) || 60, env: v.env || "live", hmac: v.hmac === "yes" });
      setShown({ key: r.key, hmac: r.hmacSecret ?? undefined });
      reloadGw();
    },
  });
  const revoke = (k: any) => setModal({ title: `Revoke key for ${k.who}?`, body: `Requests with ${k.prefix} start failing with 401 within 30 seconds. This can't be undone — issue a new key instead.`, cta: "Revoke", danger: true, word: "revoke",
    run: async () => { await api("POST", `/api/gateway/keys/${k.id}/revoke`, { confirm: "revoke" }); toast(`${k.prefix} revoked`); reloadGw(); } });

  const list = (ints ?? []).filter((a) => cat === "All" || a.cat === cat);
  return (
    <div className="screen">
      <Tabs value={tab} onChange={setTab} tabs={[["int", "Integrations (APIs you use)"], ["gw", "API gateway (APIs you offer)"]]} />
      {tab === "int" && <>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{CATS.map((c) => <button key={c} className={`chip round ${cat === c ? "on" : ""}`} onClick={() => setCat(c)}>{c}</button>)}</div>
        {!ints ? <Loading /> : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(280px,100%),1fr))", gap: 12 }}>
            {list.map((a) => {
              const [label, color] = ST[a.status];
              return (
                <div key={a.id} className="card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <div style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0 }}>
                      <span style={{ width: 32, height: 32, flex: "none", borderRadius: 8, background: "rgba(233,185,73,.12)", color: C.gold, fontSize: 12, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center" }}>{a.ini}</span>
                      <span style={{ minWidth: 0 }}><span style={{ display: "block", fontSize: 13, fontWeight: 700 }}>{a.name}</span><span className="note" style={{ marginTop: 1 }}>{a.cat}</span></span>
                    </div>
                    <span className="status" style={{ fontSize: 10.5, fontWeight: 700, color, flex: "none" }}><span className="dot" style={{ width: 6, height: 6, background: color }} />{label}</span>
                  </div>
                  <div className="small" style={{ color: "rgba(236,237,239,.6)", lineHeight: 1.5 }}>{a.what}{a.expiresInDays !== null && a.expiresInDays <= 30 && <span style={{ color: C.warn }}> · key expires in {a.expiresInDays} days</span>}</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>{a.apps.map((p: string) => <span key={p} className="tag" style={{ fontSize: 10.5, fontWeight: 400, letterSpacing: 0, background: "rgba(255,255,255,.06)", color: "rgba(236,237,239,.7)" }}>{p}</span>)}</div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, paddingTop: 9, borderTop: "1px solid var(--line)" }}>
                    <span className="mono" style={{ fontSize: 10.5, color: C.dim, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.envKey} · {a.hasValue ? "••••" : "not set"}</span>
                    {can("integrations.manage") && <button className="btn sm" onClick={() => setKey(a)}>{a.status === "todo" ? "Add key" : a.status === "warn" ? "Fix" : "Rotate"}</button>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="footnote">Keys are stored encrypted, injected only into the apps listed on each card, and never shown again after saving. Webhooks are verified by signature on the server.</div>
      </>}

      {tab === "gw" && <CustomerApis />}
      {tab === "gw" && <PaymentLinksAdmin />}
      {tab === "gw" && <MarketplaceAdmin />}
      {tab === "gw" && (!gw ? <Loading /> : <>
        {shown && (
          <div className="card gold">
            <div className="title">Copy this key now — it won't be shown again</div>
            <div className="code" style={{ marginTop: 10, userSelect: "all" }}><div>{shown.key}</div>{shown.hmac && <div style={{ color: C.gold }}>HMAC secret: {shown.hmac}</div>}</div>
            <button className="btn sm" style={{ marginTop: 10 }} onClick={() => { navigator.clipboard?.writeText(shown.key); toast("Copied"); }}>Copy key</button> <button className="btn sm" onClick={() => setShown(null)}>Done</button>
          </div>
        )}
        <div className="grid g200">
          {[
            { label: "Requests today", value: compact(gw.totals.callsToday), note: "through the gateway" },
            { label: "Rejected", value: gw.totals.callsToday ? ((gw.totals.rejectedToday / (gw.totals.callsToday + gw.totals.rejectedToday)) * 100).toFixed(2) + "%" : "0%", note: "401 / 403 / 429 today" },
            { label: "Active keys", value: gw.totals.activeKeys, note: "partners + mobile apps" },
            { label: "Rate-limited", value: compact(gw.totals.rejectedToday), note: "rejected requests today" },
          ].map((s) => <div key={s.label} className="card" style={{ padding: "14px 16px" }}><div className="label">{s.label}</div><div className="mono" style={{ fontSize: 22, fontWeight: 700, letterSpacing: "-.02em", marginTop: 6 }}>{s.value}</div><div className="note" style={{ marginTop: 4 }}>{s.note}</div></div>)}
        </div>
        <Card flush title="Your public APIs" note="Served through Caddy · api.<domain>/<product>/v1 · forward_auth to the gateway">
          {gw.apis.map((g: any) => (
            <div key={g.id} className="trow collapse" style={{ gridTemplateColumns: "minmax(160px,1.5fr) minmax(0,1fr) 90px 80px" }}>
              <span><span style={{ display: "block", fontWeight: 600 }}>{g.name}</span><span className="mono note">{g.path}{g.scope ? ` · ${g.scope}` : ""}</span></span>
              <span className="small soft">{g.auth}</span><span className="mono small">{g.rate}</span>
              <span style={{ fontSize: 11, fontWeight: 700, color: API_C[g.status] ?? C.dim }}>{g.status}</span>
            </div>
          ))}
        </Card>
        <Card flush title="API keys issued" action={can("gateway.manage") && <button className="btn primary" style={{ height: 30, fontSize: 11.5 }} onClick={issue}>+ Issue key</button>}>
          {gw.keys.map((k: any) => (
            <div key={k.id} className="row" style={{ opacity: k.revoked ? 0.45 : 1 }}>
              <span style={{ flex: 1, minWidth: 160 }}><span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{k.who}{k.revoked && " · revoked"}</span><span className="mono note">{k.prefix} · {k.scope}{k.hmac ? " · HMAC" : ""} · {k.ratePerMin}/min</span></span>
              <span className="mono note" style={{ marginTop: 0, color: "rgba(236,237,239,.55)" }}>{compact(k.callsToday)} today</span>
              {can("gateway.manage") && !k.revoked && <button className="btn sm danger" onClick={() => revoke(k)}>Revoke</button>}
            </div>
          ))}
        </Card>
      </>)}
      {modalEl}
    </div>
  );
}

// APIs customers buy with their own keys (rc_live_… / rc_test_…, docs at royalmancloud.com/developers/api).
function CustomerApis() {
  const can = useCan();
  const { run } = useActions();
  const { data, reload } = useApi<any>("/api/customer-apis");
  const [full, setFull] = useState<string>(""), [quick, setQuick] = useState<string>("");
  if (!data) return null;
  const edit = can("billing.manage");
  const n = (k: number) => `₦${(k / 100).toLocaleString("en-NG")}`;
  const saveCheck = async (patch: Record<string, unknown>) => {
    const body = { on_sale: data.check.on, price_full_kobo: Math.round(Number(full || data.check.full / 100) * 100), price_quick_kobo: Math.round(Number(quick || data.check.quick / 100) * 100), ...patch };
    if (await run(() => api("POST", "/api/customer-apis/check", body), "Saved")) reload();
  };
  const toggleDomain = async () => {
    if (await run(async () => {
      const p = (await api<any[]>("GET", "/api/billing/dev-products")).find((x) => x.id === "domain_api");
      return api("PUT", "/api/billing/dev-products/domain_api", { price_monthly: p.price_monthly, price_annual: p.price_annual, on_sale: !data.domain.on });
    }, "Saved")) reload();
  };
  const row = (name: string, on: boolean, detail: string, extra?: React.ReactNode) => (
    <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "10px 0", borderTop: "1px solid rgba(255,255,255,.06)" }}>
      <span><b>{name}</b> <span className="small" style={{ color: C.dim }}>· {detail}</span></span>
      <span style={{ display: "flex", gap: 8, alignItems: "center" }}>{extra}<span style={{ color: on ? C.ok : C.dim, fontWeight: 800 }}>{on ? "● ON SALE" : "○ OFF"}</span></span>
    </div>
  );
  return (
    <Card title="APIs you sell to customers" note={`Customers create keys in Account → Developer and pay from their wallet. Test keys work in a free sandbox even while an API is off. ${data.usage?.keys ?? 0} keys in use · last 30 days: ${data.usage?.checks30 ?? 0} website checks, ${data.usage?.sms30 ?? 0} API SMS sends.`}>
      {row("Domain & DNS API", data.domain.on, "register, renew, nameservers — prices are your domain prices",
        edit && <button className={`btn sm ${data.domain.on ? "" : "primary"}`} onClick={toggleDomain}>{data.domain.on ? "Turn off" : "Turn on"}</button>)}
      {row("SMS API", data.sms.on, `${n(data.sms.pricePage)} per SMS page${data.sms.provider ? "" : " · needs the Termii keys first"} — same switch and price as Bulk SMS`)}
      {edit && <ProductSettings k="sms" on={data.sms.on} reload={reload} values={{ price_kobo_per_page: data.sms.pricePage }} fields={[["price_kobo_per_page", "Per SMS page ₦", "naira"]]} />}
      {row("Website check API", data.check.on, `full check ${n(data.check.full)} · quick (online + SSL) ${n(data.check.quick)}`,
        edit && <>
          <input className="input" style={{ width: 90 }} placeholder={`₦${data.check.full / 100}`} value={full} onChange={(e) => setFull(e.target.value.replace(/\D/g, ""))} aria-label="Full check price (naira)" />
          <input className="input" style={{ width: 90 }} placeholder={`₦${data.check.quick / 100}`} value={quick} onChange={(e) => setQuick(e.target.value.replace(/\D/g, ""))} aria-label="Quick check price (naira)" />
          {(full || quick) && <button className="btn sm" onClick={() => saveCheck({})}>Save prices</button>}
          <button className={`btn sm ${data.check.on ? "" : "primary"}`} onClick={() => saveCheck({ on_sale: !data.check.on })}>{data.check.on ? "Turn off" : "Turn on"}</button>
        </>)}
      {row("OTP / verification API", data.otp.on, `code by SMS ${n(data.otp.sms)} · by WhatsApp ${n(data.otp.whatsapp)} · sender ${data.otp.sender || "none yet (needs an approved Termii sender)"} · ${data.usage?.otp30 ?? 0} codes in 30 days`)}
      {edit && <ProductSettings k="otp_api" on={data.otp.on} reload={reload} values={{ price_sms_kobo: data.otp.sms, price_wa_kobo: data.otp.whatsapp, sender: data.otp.sender }}
        fields={[["price_sms_kobo", "SMS code ₦", "naira"], ["price_wa_kobo", "WhatsApp code ₦", "naira"], ["sender", "SMS sender name", "text"]]} />}
      {row("WhatsApp API", data.wa.on, `${n(data.wa.price)} per message · ${data.wa.dailyCap} a day per customer · ${data.wa.connected ? "WhatsApp connected" : "WhatsApp not connected yet"}${data.wa.templates?.notice ? "" : " · needs the approved message template name"} · ${data.usage?.wa30 ?? 0} sent in 30 days`)}
      {edit && <ProductSettings k="wa_api" on={data.wa.on} reload={reload} values={{ price_kobo: data.wa.price, daily_cap: data.wa.dailyCap, lang: data.wa.lang, notice: data.wa.templates?.notice ?? "", otp: data.wa.templates?.otp ?? "" }}
        fields={[["price_kobo", "Per message ₦", "naira"], ["daily_cap", "Daily limit", "int"], ["notice", "Message template ({{1}} business, {{2}} message)", "text"], ["otp", "Code template (authentication)", "text"], ["lang", "Template language", "text"]]}
        shape={(v) => ({ price_kobo: v.price_kobo, daily_cap: v.daily_cap, lang: v.lang || "en", templates: { notice: v.notice, otp: v.otp } })} />}
      {row("Agency client reports", data.reports.on, `${n(data.reports.price)} per branded report (agencies, Account → Agency) · ${data.usage?.reports30 ?? 0} made in 30 days`)}
      {edit && <ProductSettings k="agency_reports" on={data.reports.on} reload={reload} values={{ price_kobo: data.reports.price }} fields={[["price_kobo", "Per report ₦", "naira"]]} />}
      {data.ai && row("AI API (images, Runware)", data.ai.on, `${n(data.ai.price)} per image, ${n(data.ai.priceLarge)} over 1 megapixel · limit ${n(data.ai.dailyCap)} a day per account, ${data.ai.platformCap ? `${n(data.ai.platformCap)} a day for everyone (${n(data.ai.todayAll ?? 0)} used today)` : "no limit for everyone together"} · ${data.ai.ready ? (data.ai.runwareBalance != null ? `Runware balance US$${Number(data.ai.runwareBalance).toFixed(2)}${data.ai.runwareBalance < 5 ? " — LOW, top up at runware.ai" : ""}` : "Runware key set") : "no Runware key on the server yet"} · ${data.ai.images30} images, ${n(data.ai.revenue30)} in 30 days (Runware cost US$${data.ai.runwareUsd30.toFixed(2)})`)}
      {edit && data.ai && <ProductSettings k="ai_api" on={data.ai.on} reload={reload} values={{ price_kobo: data.ai.price, price_large_kobo: data.ai.priceLarge, daily_cap_kobo: data.ai.dailyCap, platform_daily_kobo: data.ai.platformCap }} fields={[["price_kobo", "Per image ₦", "naira"], ["price_large_kobo", "Per large image ₦", "naira"], ["daily_cap_kobo", "Daily limit per account ₦", "naira"], ["platform_daily_kobo", "Daily limit, all accounts ₦ (0 = none)", "naira"]]} />}
      {data.ai && row("AI API: video (filmed by Vidora)", data.ai.on && data.ai.videoOn, `${n(data.ai.videoPerSecond)} a second at 480p, ${n(data.ai.videoPerSecond * 2)} at 720p · 5–60 seconds · same wallet and limits as images · ${data.ai.videos30} videos in 30 days${data.ai.on ? "" : " · turn the AI API on first"}`)}
      {edit && data.ai && <ProductSettings k="ai_api" onKey="video_on" on={!!data.ai.videoOn} reload={reload} values={{ video_kobo_per_second: data.ai.videoPerSecond }} fields={[["video_kobo_per_second", "Per second at 480p ₦", "naira"]]}
        shape={(v) => ({ on_sale: data.ai.on, price_kobo: data.ai.price, price_large_kobo: data.ai.priceLarge, daily_cap_kobo: data.ai.dailyCap, platform_daily_kobo: data.ai.platformCap, video_kobo_per_second: v.video_kobo_per_second })} />}
      {data.ai && row("AI API: voices (Gemini)", data.ai.on && data.ai.voiceOn, `${n(data.ai.voicePer1k)} per 1,000 characters (at least ${n(data.ai.voiceMin)}) · 10 voices, Nigerian accent, Pidgin, Yoruba, Igbo, Hausa · API and Account → AI voice · ${data.ai.voices30} in 30 days${data.ai.voiceReady ? "" : " · no Gemini key on the server"} · switch on only after pay-as-you-go billing is on for the Gemini key (the free tier allows about 10 a day)${data.ai.on ? "" : " · turn the AI API on first"}`)}
      {edit && data.ai && <ProductSettings k="ai_api" onKey="voice_on" on={!!data.ai.voiceOn} reload={reload} values={{ voice_kobo_per_1k: data.ai.voicePer1k, voice_min_kobo: data.ai.voiceMin }} fields={[["voice_kobo_per_1k", "Per 1,000 characters ₦", "naira"], ["voice_min_kobo", "Least a request costs ₦", "naira"]]}
        shape={(v) => ({ on_sale: data.ai.on, price_kobo: data.ai.price, price_large_kobo: data.ai.priceLarge, daily_cap_kobo: data.ai.dailyCap, platform_daily_kobo: data.ai.platformCap, voice_kobo_per_1k: v.voice_kobo_per_1k, voice_min_kobo: v.voice_min_kobo })} />}
    </Card>
  );
}

// Prices and settings for one product, with its on/off switch (POST /api/customer-apis/settings/:key).
function ProductSettings({ k, on, values, fields, reload, shape, onKey = "on_sale" }: { k: string; on: boolean; values: Record<string, any>; fields: [string, string, "naira" | "int" | "text" | "pct"][]; reload: () => void; shape?: (v: Record<string, any>) => Record<string, unknown>; onKey?: string }) {
  const { run } = useActions();
  const [v, setV] = useState<Record<string, string>>({});
  const val = (f: string, kind: string) => (v[f] !== undefined ? (kind === "naira" ? Math.round(Number(v[f]) * 100) : kind === "int" || kind === "pct" ? Number(v[f]) : v[f]) : values[f]);
  const save = async (onSale: boolean) => {
    const all = Object.fromEntries(fields.map(([f, , kind]) => [f, val(f, kind)]));
    const body = { [onKey]: onSale, ...(shape ? shape({ ...values, ...all }) : all) };
    if (await run(() => api("POST", `/api/customer-apis/settings/${k}`, body), "Saved")) { setV({}); reload(); }
  };
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", paddingBottom: 10 }}>
      {fields.map(([f, label, kind]) => (
        <label key={f} className="small" style={{ display: "grid", gap: 2 }}>{label}
          <input className="input" style={{ width: kind === "text" ? 200 : 100 }} placeholder={kind === "naira" ? String(values[f] / 100) : String(values[f] ?? "")}
            value={v[f] ?? ""} onChange={(e) => setV({ ...v, [f]: kind === "text" ? e.target.value : e.target.value.replace(/[^\d.]/g, "") })} />
        </label>
      ))}
      {Object.keys(v).length > 0 && <button className="btn sm" onClick={() => save(on)}>Save</button>}
      <button className={`btn sm ${on ? "" : "primary"}`} onClick={() => save(!on)}>{on ? "Turn off" : "Turn on"}</button>
    </div>
  );
}

// Payment links + Refer & earn: switches and prices, money in, and withdrawals waiting for approval.
function PaymentLinksAdmin() {
  const can = useCan();
  const { run } = useActions();
  const { data, reload } = useApi<any>("/api/payment-links/admin", { interval: 60000 });
  if (!data) return null;
  const edit = can("billing.manage");
  const n = (k: number) => `₦${(k / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
  const L = data.links, R = data.referrals, F = data.fees, S = data.shop;
  const decide = async (w: any, approve: boolean) => {
    const note = approve ? undefined : prompt("Why not? (the customer sees this)") ?? undefined;
    if (approve && !confirm(`Send ${n(w.amount)} to ${w.bank} ${w.accountNumber} (${w.accountName}) now?`)) return;
    if (await run(() => api("POST", `/api/payment-links/withdrawals/${w.id}`, { approve, note }), approve ? "Sent to Korapay" : "Rejected — money returned to the wallet")) reload();
  };
  const pending = data.withdrawals.filter((w: any) => w.status === "pending");
  return (
    <Card title="Payment links & Refer and earn" note={`Last 30 days: ${n(data.kpis.volume30)} paid through ${data.kpis.links} links · ${n(data.kpis.fees30)} earned in fees · ${data.kpis.rewards30} referral rewards.`}>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "10px 0" }}>
        <span><b>Payment links</b> <span className="small" style={{ color: C.dim }}>· {L.fee_pct}% per payment (min {n(L.fee_min_kobo)}) · Korapay takes ≈1.6% of it · max {n(L.max_payment_kobo)} a payment · withdrawal fee {n(L.withdraw_fee_kobo)}, min {n(L.withdraw_min_kobo)}</span></span>
        <span style={{ color: L.on_sale ? C.ok : C.dim, fontWeight: 800 }}>{L.on_sale ? "● ON SALE" : "○ OFF"}</span>
      </div>
      {edit && <ProductSettings k="payment_links" on={!!L.on_sale} reload={reload} values={{ fee_pct: L.fee_pct, fee_min_kobo: L.fee_min_kobo, max_payment_kobo: L.max_payment_kobo, withdraw_fee_kobo: L.withdraw_fee_kobo, withdraw_min_kobo: L.withdraw_min_kobo }}
        fields={[["fee_pct", "Fee %", "pct"], ["fee_min_kobo", "Min fee ₦", "naira"], ["max_payment_kobo", "Max payment ₦", "naira"], ["withdraw_fee_kobo", "Withdrawal fee ₦", "naira"], ["withdraw_min_kobo", "Min withdrawal ₦", "naira"]]} />}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "10px 0", borderTop: "1px solid rgba(255,255,255,.06)" }}>
        <span><b>Refer & earn</b> <span className="small" style={{ color: C.dim }}>· {n(R.reward_kobo)} to the customer and to their friend when the friend&apos;s first order is {n(R.min_order_kobo)}+ (top-ups don&apos;t count)</span></span>
        <span style={{ color: R.on ? C.ok : C.dim, fontWeight: 800 }}>{R.on ? "● ON" : "○ OFF"}</span>
      </div>
      {edit && <ProductSettings k="referrals" onKey="on" on={!!R.on} reload={reload} values={{ reward_kobo: R.reward_kobo, min_order_kobo: R.min_order_kobo }} fields={[["reward_kobo", "Reward each ₦", "naira"], ["min_order_kobo", "Friend's first order ≥ ₦", "naira"]]} />}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "10px 0", borderTop: "1px solid rgba(255,255,255,.06)" }}>
        <span><b>School fees (online payment)</b> <span className="small" style={{ color: C.dim }}>· {F.fee_pct}% per payment (min {n(F.fee_min_kobo)}{F.fee_cap_kobo ? `, max ${n(F.fee_cap_kobo)}` : ""}) · last 30 days {n(F.volume30)} paid, {n(F.earned30)} earned · check with Korapay before turning on: you hold schools&apos; money</span></span>
        <span style={{ color: F.on_sale ? C.ok : C.dim, fontWeight: 800 }}>{F.on_sale ? "● ON SALE" : "○ OFF"}</span>
      </div>
      {edit && <ProductSettings k="school_fees" on={!!F.on_sale} reload={reload} values={{ fee_pct: F.fee_pct, fee_min_kobo: F.fee_min_kobo, fee_cap_kobo: F.fee_cap_kobo }}
        fields={[["fee_pct", "Fee %", "pct"], ["fee_min_kobo", "Min fee ₦", "naira"], ["fee_cap_kobo", "Max fee ₦ (0 = none)", "naira"]]} />}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "10px 0", borderTop: "1px solid rgba(255,255,255,.06)" }}>
        <span><b>Shop assistant</b> <span className="small" style={{ color: C.dim }}>· free to sellers, you earn the payment-link fee · up to {S.daily_cap} AI replies per shop per day · buyers pay only while Payment links are on</span></span>
        <span style={{ color: S.on_sale ? C.ok : C.dim, fontWeight: 800 }}>{S.on_sale ? "● ON" : "○ OFF"}</span>
      </div>
      {edit && <ProductSettings k="shop_assistant" on={!!S.on_sale} reload={reload} values={{ daily_cap: S.daily_cap }} fields={[["daily_cap", "Replies per shop per day", "int"]]} />}
      {data.writer && <>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "10px 0", borderTop: "1px solid rgba(255,255,255,.06)" }}>
          <span><b>AI content writer</b> <span className="small" style={{ color: C.dim }}>· free drafts for customers, never published for them · up to {data.writer.monthly} drafts and {data.writer.rewrites ?? 30} rewrites per account per month · cost shows under AI services</span></span>
          <span style={{ color: data.writer.on_sale ? C.ok : C.dim, fontWeight: 800 }}>{data.writer.on_sale ? "● ON" : "○ OFF"}</span>
        </div>
        {edit && <ProductSettings k="content_writer" on={!!data.writer.on_sale} reload={reload} values={{ monthly: data.writer.monthly, rewrites: data.writer.rewrites ?? 30 }} fields={[["monthly", "Drafts and month plans per account per month", "int"], ["rewrites", "Rewrites per account per month", "int"]]} />}
      </>}
      {data.codefix && <>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "10px 0", borderTop: "1px solid rgba(255,255,255,.06)" }}>
          <span><b>CodeFix</b> <span className="small" style={{ color: C.dim }}>· AI code repair on the website, VS Code and GitHub · free: {data.codefix.free_daily} repairs and {Number(data.codefix.free_tokens ?? 50000).toLocaleString("en")} AI tokens a day ({data.codefix.hosting_daily} repairs and {Number(data.codefix.hosting_tokens ?? 150000).toLocaleString("en")} tokens for hosting customers) · sign-up gift {Number(data.codefix.gift_tokens ?? 100000).toLocaleString("en")} tokens · sessions: {Number(data.codefix.session_minutes ?? 35) || "no limit"}{Number(data.codefix.session_minutes ?? 35) ? " min" : ""} free, {Number(data.codefix.paid_session_minutes ?? 35) || "no limit"}{Number(data.codefix.paid_session_minutes ?? 35) ? " min" : ""} Student/Pro, back after {data.codefix.window_hours ?? 4} h · Student and Pro plans are in Pricing · cost shows under AI services as &quot;CodeFix&quot;</span></span>
          <span style={{ color: data.codefix.on_sale ? C.ok : C.dim, fontWeight: 800 }}>{data.codefix.on_sale ? "● ON SALE" : "○ OFF"}</span>
        </div>
        {edit && <ProductSettings k="codefix" on={!!data.codefix.on_sale} reload={reload} values={{ free_daily: data.codefix.free_daily, hosting_daily: data.codefix.hosting_daily, free_tokens: data.codefix.free_tokens ?? 50000, hosting_tokens: data.codefix.hosting_tokens ?? 150000, gift_tokens: data.codefix.gift_tokens ?? 100000,
          session_minutes: data.codefix.session_minutes ?? 35, paid_session_minutes: data.codefix.paid_session_minutes ?? 35, window_hours: data.codefix.window_hours ?? 4,
          free_weekly_tokens: data.codefix.free_weekly_tokens ?? 200000, hosting_weekly_tokens: data.codefix.hosting_weekly_tokens ?? 600000, student_weekly_tokens: data.codefix.student_weekly_tokens ?? 2000000, pro_weekly_tokens: data.codefix.pro_weekly_tokens ?? 8000000 }}
          fields={[["free_daily", "Free repairs per account per day", "int"], ["hosting_daily", "Free repairs per day for hosting customers", "int"], ["free_tokens", "Free AI tokens per account per day", "int"], ["hosting_tokens", "AI tokens per day for hosting customers", "int"], ["gift_tokens", "Sign-up gift: extra tokens, once per account", "int"],
            ["session_minutes", "Free: minutes per session (0 = no limit)", "int"], ["paid_session_minutes", "Student & Pro: minutes per session (0 = no limit)", "int"], ["window_hours", "Session comes back after (hours)", "int"],
            ["free_weekly_tokens", "Free: AI tokens a week (0 = no limit)", "int"], ["hosting_weekly_tokens", "Hosting customers: tokens a week", "int"], ["student_weekly_tokens", "Student: tokens a week", "int"], ["pro_weekly_tokens", "Pro: tokens a week", "int"]]} />}
      </>}
      <div style={{ borderTop: "1px solid rgba(255,255,255,.06)", paddingTop: 10 }}>
        <b>Withdrawals {pending.length ? <span style={{ color: C.warn }}>· {pending.length} waiting for you</span> : ""}</b>
        {!data.withdrawals.length && <div className="small" style={{ color: C.dim, padding: "6px 0" }}>None yet.</div>}
        {data.withdrawals.map((w: any) => (
          <div key={w.id} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid rgba(255,255,255,.04)" }}>
            <span className="small"><b>{n(w.amount)}</b> → {w.bank} {w.accountNumber} · <b>{w.accountName}</b>
              <span style={{ display: "block", color: C.dim }}>{w.customer} ({w.email}) · customer since {new Date(w.customerSince).toLocaleDateString("en-GB")}{w.stillWithdrawable !== null ? ` · can still withdraw ${n(w.stillWithdrawable)}` : ""}{w.note ? ` · ${w.note}` : ""}</span></span>
            {w.status === "pending" && edit
              ? <span style={{ display: "flex", gap: 6 }}><button className="btn sm primary" onClick={() => decide(w, true)}>Approve & send</button><button className="btn sm" onClick={() => decide(w, false)}>Reject</button></span>
              : <span style={{ fontWeight: 800, fontSize: 12, color: w.status === "paid" ? C.ok : w.status === "pending" || w.status === "sending" ? C.warn : C.bad }}>{w.status.toUpperCase()}</span>}
          </div>
        ))}
      </div>
    </Card>
  );
}

// Website marketplace: switch and fee, listings to check before they show, money held, disputes to decide.
function MarketplaceAdmin() {
  const can = useCan();
  const { run } = useActions();
  const { data, reload } = useApi<any>("/api/market/admin", { interval: 60000 });
  if (!data) return null;
  const edit = can("billing.manage");
  const n = (k: number) => `₦${(k / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
  const S = data.settings;
  const review = async (l: any, approve: boolean) => {
    const note = approve ? undefined : prompt("Why not? (the seller sees this)") ?? undefined;
    if (!approve && note === undefined) return;
    if (await run(() => api("POST", `/api/market/listings/${l.id}/review`, { approve, note }), approve ? "Listed" : "Rejected")) reload();
  };
  const resolve = async (d: any, outcome: "release" | "refund") => {
    const note = prompt(outcome === "release" ? `Pay the seller ${n(d.amount - d.fee)}? Write the reason (both sides see it):` : `Refund the buyer ${n(d.amount)} to their wallet? Write the reason (both sides see it):`);
    if (!note || note.trim().length < 3) return;
    if (await run(() => api("POST", `/api/market/deals/${d.id}/resolve`, { outcome, note }), outcome === "release" ? "Seller paid" : "Buyer refunded")) reload();
  };
  const STC: Record<string, string> = { paid: C.warn, delivered: C.warn, disputed: C.bad, completed: C.ok, refunded: C.dim };
  return (
    <Card title="Website marketplace" note={`${data.kpis.live} websites on sale · ${n(data.kpis.held)} held for buyers right now · last 30 days: ${n(data.kpis.sold30)} sold, ${n(data.kpis.fees30)} earned in fees.`}>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "10px 0" }}>
        <span><b>Marketplace</b> <span className="small" style={{ color: C.dim }}>· seller pays {S.fee_pct}% (min {n(S.fee_min_kobo)}) when the sale completes · prices {n(S.min_price_kobo)} to {n(S.max_price_kobo)} · buyer has {S.inspect_days} days after handover to check</span></span>
        <span style={{ color: S.on_sale ? C.ok : C.dim, fontWeight: 800 }}>{S.on_sale ? "● OPEN" : "○ OFF"}</span>
      </div>
      {edit && <ProductSettings k="site_market" on={!!S.on_sale} reload={reload} values={{ fee_pct: S.fee_pct, fee_min_kobo: S.fee_min_kobo, min_price_kobo: S.min_price_kobo, max_price_kobo: S.max_price_kobo, inspect_days: S.inspect_days }}
        fields={[["fee_pct", "Fee %", "pct"], ["fee_min_kobo", "Min fee ₦", "naira"], ["min_price_kobo", "Lowest price ₦", "naira"], ["max_price_kobo", "Highest price ₦", "naira"], ["inspect_days", "Days to check", "int"]]} />}
      <div style={{ borderTop: "1px solid rgba(255,255,255,.06)", paddingTop: 10 }}>
        <b>Listings to check {data.review.length ? <span style={{ color: C.warn }}>· {data.review.length} waiting</span> : ""}</b>
        {!data.review.length && <div className="small" style={{ color: C.dim, padding: "6px 0" }}>None waiting.</div>}
        {data.review.map((l: any) => (
          <div key={l.id} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid rgba(255,255,255,.04)" }}>
            <span className="small" style={{ flex: "1 1 360px", minWidth: 0, overflowWrap: "anywhere" }}><b>{l.title}</b> · {n(l.price)} · {l.category} · <a href={l.url} target="_blank" rel="noopener noreferrer">{l.url}</a>
              <span style={{ display: "block", color: C.dim }}>{l.summary}</span>
              <span style={{ display: "block", color: C.dim, whiteSpace: "pre-wrap" }}>{l.description}</span>
              <span style={{ display: "block", color: C.dim }}>Income {l.monthlyRevenue ? `${n(l.monthlyRevenue)}/mo` : "none"} · visitors {l.monthlyVisitors ?? "—"} · includes {l.includes.join(", ") || "—"} · {l.seller} ({l.email}), customer since {new Date(l.sellerSince).toLocaleDateString("en-GB")}</span></span>
            {edit && <span style={{ display: "flex", gap: 6 }}><button className="btn sm primary" onClick={() => review(l, true)}>Approve</button><button className="btn sm" onClick={() => review(l, false)}>Reject</button></span>}
          </div>
        ))}
      </div>
      <MarketListings data={data} reload={reload} edit={edit} />
      <div style={{ borderTop: "1px solid rgba(255,255,255,.06)", paddingTop: 10, marginTop: 6 }}>
        <b>Sales {data.deals.some((d: any) => d.status === "disputed") ? <span style={{ color: C.bad }}>· dispute waiting for you</span> : ""}</b>
        {!data.deals.length && <div className="small" style={{ color: C.dim, padding: "6px 0" }}>None yet.</div>}
        {data.deals.map((d: any) => (
          <div key={d.id} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid rgba(255,255,255,.04)" }}>
            <span className="small" style={{ flex: "1 1 360px", minWidth: 0 }}><b>{d.title}</b> · {n(d.amount)} (fee {n(d.fee)})
              <span style={{ display: "block", color: C.dim }}>Buyer {d.buyer} · seller {d.seller}{d.deliveryNote ? ` · handover: "${d.deliveryNote}"` : ""}{d.disputeReason ? ` · dispute (${d.disputeBy}): "${d.disputeReason}"` : ""}{d.resolution ? ` · ${d.resolution}` : ""}</span></span>
            <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span style={{ fontWeight: 800, fontSize: 12, color: STC[d.status] ?? C.dim }}>{d.status.toUpperCase()}</span>
              {edit && ["paid", "delivered", "disputed"].includes(d.status) && <><button className="btn sm" onClick={() => resolve(d, "release")}>Pay seller</button><button className="btn sm" onClick={() => resolve(d, "refund")}>Refund buyer</button></>}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

// Websites for sale that the owner lists from the admin: they show on royalmancloud.com/marketplace at once.
const INC_LABEL: Record<string, string> = { domain: "Domain", code: "Code", hosting: "Hosting", content: "Content", social: "Social pages", app: "Mobile app", customers: "Customer list" };
const readPicture = (file: File) => new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(new Error("couldn't read the picture")); r.readAsDataURL(file); });

function MarketListings({ data, reload, edit }: { data: any; reload: () => void; edit: boolean }) {
  const { run } = useActions();
  const [form, setForm] = useState<any | null>(null);
  const n = (k: number) => `₦${(k / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
  const status = (l: any, s: "live" | "hidden") => run(() => api("PATCH", `/api/market/listings/${l.id}`, { status: s }), s === "live" ? "Back on sale" : "Hidden").then((ok) => ok && reload());
  return (
    <div style={{ borderTop: "1px solid rgba(255,255,255,.06)", paddingTop: 10, marginTop: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <b>Websites for sale</b>
        {edit && !form && <button className="btn sm primary" onClick={() => setForm({})}>+ Add a website for sale</button>}
      </div>
      {form && <ListingEditor data={data} start={form} done={() => { setForm(null); reload(); }} />}
      {!data.listings.length && !form && <div className="small" style={{ color: C.dim, padding: "6px 0" }}>None yet.</div>}
      {data.listings.map((l: any) => (
        <div key={l.id} style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", padding: "8px 0", borderTop: "1px solid rgba(255,255,255,.04)" }}>
          {l.image ? <img src={l.image} alt="" style={{ width: 64, height: 40, objectFit: "cover", borderRadius: 6 }} /> : <span style={{ width: 64, height: 40, borderRadius: 6, background: "rgba(255,255,255,.05)" }} />}
          <span className="small" style={{ flex: "1 1 280px", minWidth: 0 }}><b>{l.title}</b> · {n(l.price)} · {l.category}
            <span style={{ display: "block", color: C.dim, overflowWrap: "anywhere" }}><a href={l.link} target="_blank" rel="noopener noreferrer">{l.link}</a> · seller {l.seller}</span></span>
          <span style={{ fontWeight: 800, fontSize: 12, color: l.status === "live" ? C.ok : l.status === "hidden" || l.status === "rejected" ? C.dim : C.warn }}>{l.status.replace("_", " ").toUpperCase()}</span>
          {edit && ["live", "hidden", "rejected"].includes(l.status) && <span style={{ display: "flex", gap: 6 }}>
            <button className="btn sm" onClick={() => setForm(l)}>Edit</button>
            {l.status === "live" ? <button className="btn sm" onClick={() => status(l, "hidden")}>Hide</button> : <button className="btn sm" onClick={() => status(l, "live")}>Put on sale</button>}
          </span>}
        </div>
      ))}
    </div>
  );
}

function ListingEditor({ data, start, done }: { data: any; start: any; done: () => void }) {
  const { run } = useActions();
  const isNew = !start.id;
  const [f, setF] = useState({
    sellerEmail: (() => { try { return localStorage.getItem("rc_market_seller") ?? ""; } catch { return ""; } })(),
    title: start.title ?? "", url: start.url ?? "https://", category: start.category ?? "", summary: start.summary ?? "", description: start.description ?? "",
    price: start.price ? String(start.price / 100) : "", revenue: start.monthlyRevenue != null ? String(start.monthlyRevenue / 100) : "", visitors: start.monthlyVisitors != null ? String(start.monthlyVisitors) : "",
    tech: start.tech ?? "", includes: (start.includes ?? []) as string[], acceptsOffers: start.acceptsOffers ?? true,
  });
  const [pic, setPic] = useState<File | null>(null), [busy, setBusy] = useState(false);
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pic && pic.size > 2.5 * 1024 * 1024) { alert("The picture is too big — up to 2.5 MB."); return; }
    setBusy(true);
    const body = { title: f.title, url: f.url, category: f.category, summary: f.summary, description: f.description, priceNaira: Number(f.price), monthlyRevenueNaira: num(f.revenue),
      monthlyVisitors: num(f.visitors), tech: f.tech || null, includes: f.includes, acceptsOffers: f.acceptsOffers };
    const ok = await run(async () => {
      const id = isNew ? (await api<{ id: string }>("POST", "/api/market/listings", { ...body, sellerEmail: f.sellerEmail })).id : (await api("PATCH", `/api/market/listings/${start.id}`, body), start.id);
      if (pic) await api("POST", `/api/market/listings/${id}/image`, { data: await readPicture(pic) });
    }, isNew ? "On sale now — it shows on the marketplace" : "Saved");
    setBusy(false);
    if (ok) { try { if (isNew) localStorage.setItem("rc_market_seller", f.sellerEmail); } catch { /* fine */ } done(); }
  };
  const lab = { display: "grid", gap: 2 } as const;
  return (
    <form onSubmit={save} style={{ display: "grid", gap: 10, padding: "12px 0" }}>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        {isNew && <label className="small" style={lab}>Seller&apos;s account email (the money goes to this wallet)<input className="input" type="email" required value={f.sellerEmail} onChange={(e) => setF({ ...f, sellerEmail: e.target.value })} /></label>}
        <label className="small" style={lab}>Name of the website<input className="input" required minLength={3} maxLength={80} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <label className="small" style={lab}>Website address<input className="input" type="url" required value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></label>
        <label className="small" style={lab}>Category<select className="input" required value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">Choose…</option>{data.categories.map((c: string) => <option key={c}>{c}</option>)}</select></label>
        <label className="small" style={lab}>Asking price ₦<input className="input" inputMode="numeric" required value={f.price} onChange={(e) => setF({ ...f, price: e.target.value.replace(/\D/g, "") })} /></label>
        <label className="small" style={lab}>Income per month ₦ (optional)<input className="input" inputMode="numeric" value={f.revenue} onChange={(e) => setF({ ...f, revenue: e.target.value.replace(/\D/g, "") })} /></label>
        <label className="small" style={lab}>Visitors per month (optional)<input className="input" inputMode="numeric" value={f.visitors} onChange={(e) => setF({ ...f, visitors: e.target.value.replace(/\D/g, "") })} /></label>
        <label className="small" style={lab}>Built with (optional)<input className="input" maxLength={120} value={f.tech} onChange={(e) => setF({ ...f, tech: e.target.value })} placeholder="WordPress, Next.js…" /></label>
        <label className="small" style={lab}>Picture (PNG, JPG or WebP, up to 2.5 MB){!isNew && start.image ? " — leave empty to keep the current one" : ""}<input className="input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setPic(e.target.files?.[0] ?? null)} /></label>
      </div>
      <label className="small" style={lab}>One-line summary (shown on the card)<input className="input" required minLength={10} maxLength={160} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></label>
      <label className="small" style={lab}>Full description<textarea className="input" required minLength={40} maxLength={5000} rows={6} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      <div className="small" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>What the buyer gets:
        {data.includes.map((i: string) => <label key={i} style={{ display: "flex", gap: 4, alignItems: "center" }}><input type="checkbox" checked={f.includes.includes(i)} onChange={(e) => setF({ ...f, includes: e.target.checked ? [...f.includes, i] : f.includes.filter((x) => x !== i) })} />{INC_LABEL[i] ?? i}</label>)}
      </div>
      <label className="small" style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={f.acceptsOffers} onChange={(e) => setF({ ...f, acceptsOffers: e.target.checked })} />Buyers can make offers below the price</label>
      <div style={{ display: "flex", gap: 8 }}><button className="btn sm primary" disabled={busy}>{busy ? "Saving…" : isNew ? "Put on sale" : "Save changes"}</button><button type="button" className="btn sm" onClick={done}>Cancel</button></div>
    </form>
  );
}
