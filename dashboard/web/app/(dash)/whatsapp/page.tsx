"use client";
// WhatsApp Cloud API: paste the values from Meta once. The token and app secret are kept sealed and are never shown again.
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { Card, Loading, Tag, useActions } from "@/components/ui";

type Data = { configured: boolean; saved: boolean; hasToken: boolean; hasSecret: boolean; phoneNumberId: string; displayNumber: string; verifiedName: string;
  verifyToken: string; template: string; templateLang: string; webhookUrl: string; source: "admin" | "server" | null };

const secret = (name: string): React.InputHTMLAttributes<HTMLInputElement> & Record<string, any> => ({
  name, type: "text", autoComplete: "off", spellCheck: false, "data-lpignore": "true", "data-1p-ignore": "true", style: { WebkitTextSecurity: "disc" } as React.CSSProperties });

export default function WhatsAppSetup() {
  const { data, error, reload } = useApi<Data>("/api/whatsapp-setup");
  const { run, toast, setModal, modalEl } = useActions();
  const [token, setToken] = useState(""), [secretKey, setSecretKey] = useState(""), [pid, setPid] = useState(""), [verify, setVerify] = useState(""), [tpl, setTpl] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  const save = async () => {
    const body: any = { token, appSecret: secretKey, phoneNumberId: pid, verifyToken: verify };
    if (tpl !== null) body.template = tpl;
    if (await run(() => api("POST", "/api/whatsapp-setup", body), "WhatsApp connected")) { setToken(""); setSecretKey(""); setPid(""); setVerify(""); reload(); }
  };
  const copy = (t: string) => navigator.clipboard?.writeText(t).then(() => toast("Copied"));
  const Row = ({ label, value }: { label: string; value: string }) => (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <span className="small" style={{ width: 130 }}>{label}</span><code className="mono small" style={{ wordBreak: "break-all" }}>{value || "—"}</code>
      {value && <button className="btn sm" onClick={() => copy(value)}>Copy</button>}
    </div>
  );
  return (
    <div className="screen">
      <div className="note">Paste the four values from Meta (WhatsApp → API Setup). We ask Meta first, and save only if Meta accepts them. The token and the app secret are stored sealed and are never shown again.</div>
      {modalEl}
      <div className="grid g2">
        <Card title="Connection" note={data.configured ? <>Connected{data.verifiedName ? <> as <b>{data.verifiedName}</b></> : null}{data.displayNumber ? <> · +{data.displayNumber}</> : null}{data.source === "server" ? " · set on the server" : ""}</> : "Not connected yet"}
          action={<Tag kind={data.configured ? "ok" : "dim"}>{data.configured ? "On" : "Off"}</Tag>}>
          <form autoComplete="off" onSubmit={(e) => { e.preventDefault(); save(); }} style={{ display: "grid", gap: 10 }}>
            <label className="small" style={{ display: "grid", gap: 2 }}>Access token {data.hasToken && <span className="muted">(saved — leave empty to keep it)</span>}
              <input className="input mono" {...secret("wa-token")} value={token} onChange={(e) => setToken(e.target.value)} placeholder={data.hasToken ? "••••••••" : "EAAG…"} /></label>
            <label className="small" style={{ display: "grid", gap: 2 }}>Phone number ID
              <input className="input mono" name="wa-pid" autoComplete="off" inputMode="numeric" value={pid} onChange={(e) => setPid(e.target.value)} placeholder={data.phoneNumberId || "digits only"} /></label>
            <label className="small" style={{ display: "grid", gap: 2 }}>App secret {data.hasSecret && <span className="muted">(saved — leave empty to keep it)</span>}
              <input className="input mono" {...secret("wa-appsecret")} value={secretKey} onChange={(e) => setSecretKey(e.target.value)} placeholder={data.hasSecret ? "••••••••" : ""} /></label>
            <label className="small" style={{ display: "grid", gap: 2 }}>Verify token (you invent it; empty = we make one)
              <input className="input mono" name="wa-verify" autoComplete="off" value={verify} onChange={(e) => setVerify(e.target.value)} placeholder={data.verifyToken || "any long random text"} /></label>
            <label className="small" style={{ display: "grid", gap: 2 }}>Alert template name (optional, for messages after 24 hours)
              <input className="input mono" name="wa-template" autoComplete="off" value={tpl ?? data.template} onChange={(e) => setTpl(e.target.value)} placeholder="approved template with {{1}} name and {{2}} message" /></label>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn primary" type="submit" disabled={!token && !data.hasToken}>Check with Meta and save</button>
              {data.saved && <button type="button" className="btn" onClick={() => setModal({ title: "Disconnect WhatsApp?", body: "Customer alerts and WhatsApp commands stop until you connect again.", cta: "Disconnect", danger: true,
                run: async () => { await run(() => api("DELETE", "/api/whatsapp-setup"), "Disconnected"); reload(); } })}>Disconnect</button>}
            </div>
          </form>
        </Card>
        <Card title="Webhook (do this once in Meta)" note="WhatsApp → Configuration → Webhook → Edit. Then subscribe to “messages”.">
          <div style={{ display: "grid", gap: 8 }}>
            <Row label="Callback URL" value={data.webhookUrl} />
            <Row label="Verify token" value={data.verifyToken} />
            <div className="small muted" style={{ lineHeight: 1.55 }}>Save the connection first. Meta then calls the Callback URL and checks the verify token. After that, customers can message your number and get replies, and alerts go out.</div>
          </div>
        </Card>
      </div>
    </div>
  );
}
