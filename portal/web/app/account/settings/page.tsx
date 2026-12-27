"use client";
import { useState } from "react";
import QRCode from "qrcode";
import { api, useApi } from "@/lib/api";
import { ContactForm } from "@/components/contact-form";
import { useToast } from "@/components/site";
import { PasswordInput } from "@/components/password-input";
import { ResendConfirmationButton } from "@/components/confirm-email";

export default function Settings() {
  const { data: me, reload } = useApi<any>("/api/account/me");
  const { data: contacts, reload: reloadContacts } = useApi<any[]>("/api/account/contacts");
  const toast = useToast();
  const [profile, setProfile] = useState<{ name?: string; phone?: string; company?: string }>({});
  const [pw, setPw] = useState({ current: "", next: "" });
  const [totp, setTotp] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [addContact, setAddContact] = useState(false);
  if (!me) return <p className="muted">Loading…</p>;
  const c = me.customer;
  const act = async (fn: () => Promise<any>, ok: string) => { setErr(null); try { await fn(); toast(ok); reload(); } catch (x: any) { setErr(x.message); } };

  return (
    <>
      <h1 style={{ fontSize: 30 }}>Settings</h1>
      {err && <div className="err" role="alert">{err}</div>}
      <TelegramLink />
      <WhatsAppLink />
      <form className="card stack" onSubmit={(e) => { e.preventDefault(); act(() => api("PATCH", "/api/account/profile", profile), "Profile saved"); }}>
        <h3>Profile</h3>
        <div className="grid g3" style={{ gap: 12 }}>
          <label className="field">Name<input className="input" defaultValue={c.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></label>
          <label className="field">Phone<input className="input" defaultValue={c.phone ?? ""} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} /></label>
          <label className="field">Company<input className="input" defaultValue={c.company ?? ""} onChange={(e) => setProfile({ ...profile, company: e.target.value })} /></label>
        </div>
        <div className="small muted" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>Email: {c.email} {c.emailVerified ? "· confirmed" : "· not confirmed yet"}{!c.emailVerified && <ResendConfirmationButton />}</div>
        <div><button className="btn primary sm">Save profile</button></div>
      </form>

      <div className="card stack">
        <h3>Emails from us</h3>
        <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={c.emailNews} onChange={(e) => act(() => api("POST", "/api/account/email-preferences", { news: e.target.checked }), e.target.checked ? "You'll get news and offers" : "No more news and offers")} />
          Send me news and offers from Royalman Cloud
        </label>
        <p className="muted xs">Emails about your own orders, payments, domains and services are always sent.</p>
      </div>

      <div className="card stack">
        <div className="row between"><h3>Registrant contacts</h3><button className="btn sm" onClick={() => setAddContact(!addContact)}>+ Add contact</button></div>
        {contacts?.length === 0 && <p className="muted small">None yet — you need one before registering domains.</p>}
        {contacts?.map((x) => <div key={x.id} className="small soft">{x.name} · {x.email} · {x.phone} · {x.address?.city}{x.is_default && <span className="tag gold" style={{ marginLeft: 8 }}>Default</span>}</div>)}
        {addContact && <ContactForm defaults={{ name: c.name, email: c.email, phone: c.phone }} onSaved={() => { setAddContact(false); reloadContacts(); toast("Contact saved"); }} />}
      </div>

      <form className="card stack" onSubmit={(e) => { e.preventDefault(); act(() => api("POST", "/api/account/password", pw), "Password changed — other sessions signed out"); }}>
        <h3>Password</h3>
        <div className="grid g3" style={{ gap: 12 }}>
          <label className="field">Current password<PasswordInput autoComplete="current-password" required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></label>
          <label className="field">New password<PasswordInput autoComplete="new-password" minLength={10} required value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></label>
        </div>
        <div><button className="btn sm">Change password</button></div>
      </form>

      <div className="card stack">
        <h3>Two-step sign-in</h3>
        <p className="soft small">{c.totpEnabled ? "On. You'll be asked for a code from your authenticator app when you sign in." : "Add a code from an authenticator app (Google Authenticator, Authy…) to your sign-in."}</p>
        {!c.totpEnabled && !totp && <div><button className="btn sm" onClick={async () => { try { const r = await api("POST", "/api/account/totp/setup", {}); setTotp({ secret: r.secret, qr: await QRCode.toDataURL(r.otpauthUrl, { margin: 1, width: 200 }) }); } catch (x: any) { setErr(x.message); } }}>Turn on</button></div>}
        {totp && <div className="row" style={{ alignItems: "flex-start" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={totp.qr} width={160} height={160} alt="Scan with your authenticator app" style={{ borderRadius: 8 }} />
          <div className="stack" style={{ flex: 1, minWidth: 200 }}>
            <span className="mono xs muted" style={{ wordBreak: "break-all" }}>{totp.secret}</span>
            <input className="input mono" inputMode="numeric" maxLength={6} placeholder="6-digit code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
            <div><button className="btn primary sm" onClick={() => act(async () => { await api("POST", "/api/account/totp/enable", { code }); setTotp(null); setCode(""); }, "Two-step sign-in is on")}>Confirm</button></div>
          </div>
        </div>}
        {c.totpEnabled && <div className="row"><input className="input mono" style={{ maxWidth: 160 }} inputMode="numeric" maxLength={6} placeholder="Current code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /><button className="btn sm danger" onClick={() => act(async () => { await api("POST", "/api/account/totp/disable", { code }); setCode(""); }, "Two-step sign-in turned off")}>Turn off</button></div>}
      </div>
    </>
  );
}

// Manage everything from WhatsApp: link it by sending a one-time code from the customer's own WhatsApp.
type Wa = { available: boolean; linked: boolean; number: string | null; alerts: boolean; business: string | null; chatUrl: string | null; code?: string; url?: string };
function WhatsAppLink() {
  const toast = useToast();
  const { data, reload } = useApi<Wa>("/api/account/whatsapp");
  const [link, setLink] = useState<{ code: string; url: string } | null>(null);
  if (!data?.available) return null;
  const go = async (fn: () => Promise<any>) => { try { return await fn(); } catch (x: any) { toast(x.message); } };
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>WhatsApp</h3>
        {data.linked ? <span className="tag ok">Linked · {data.number}</span> : <span className="tag">Not linked</span>}
      </div>
      <span className="small soft">Get alerts on WhatsApp (website down, deploy failed, renewals, money received) and manage your account by replying <b>STATUS</b>, <b>RENEW</b>, <b>RESTART</b> or <b>CLEAR CACHE</b>.</span>
      {data.linked ? (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={data.alerts} onChange={async (e) => { await go(() => api("PUT", "/api/account/whatsapp", { alerts: e.target.checked })); reload(); }} /> Send me alerts on WhatsApp</label>
          {data.chatUrl && <a className="btn sm" href={data.chatUrl} target="_blank" rel="noopener noreferrer">Open the chat</a>}
          <button className="btn sm ghost" onClick={async () => { if (confirm("Unlink WhatsApp? You'll get alerts by email only.")) { await go(() => api("DELETE", "/api/account/whatsapp")); reload(); } }}>Unlink</button>
        </div>
      ) : link ? (
        <div className="stack" style={{ gap: 6 }}>
          <span className="small">On the phone with your WhatsApp, press the button and send the message as it is (code <b>{link.code}</b>, valid 30 minutes):</span>
          <div className="row" style={{ gap: 8 }}><a className="btn primary" href={link.url} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(reload, 15000)}>Open WhatsApp and send</a><button className="btn sm ghost" onClick={reload}>I sent it</button></div>
          <span className="xs muted">Or send <b>LINK {link.code}</b> to {data.business} on WhatsApp.</span>
        </div>
      ) : <div><button className="btn" onClick={async () => { const r = await go(() => api("POST", "/api/account/whatsapp/link")); if (r?.code) setLink({ code: r.code, url: r.url }); }}>Link WhatsApp</button></div>}
    </div>
  );
}

// Manage everything from Telegram: tap the link, press Start, done (the link carries a one-time code).
type Tg = { available: boolean; linked: boolean; username: string | null; alerts: boolean; bot: string | null; chatUrl: string | null };
function TelegramLink() {
  const toast = useToast();
  const { data, reload } = useApi<Tg>("/api/account/telegram");
  const [link, setLink] = useState<string | null>(null);
  if (!data?.available) return null;
  const go = async (fn: () => Promise<any>) => { try { return await fn(); } catch (x: any) { toast(x.message); } };
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>Telegram</h3>
        {data.linked ? <span className="tag ok">Linked{data.username ? ` · @${data.username}` : ""}</span> : <span className="tag">Not linked</span>}
      </div>
      <span className="small soft">Free instant alerts on Telegram (website down, renewals, money received, service updates) and manage your account by sending <b>/status</b>, <b>/renew</b>, <b>/restart</b> or <b>/clearcache</b>.</span>
      {data.linked ? (
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={data.alerts} onChange={async (e) => { await go(() => api("PUT", "/api/account/telegram", { alerts: e.target.checked })); reload(); }} /> Send me alerts on Telegram</label>
          {data.chatUrl && <a className="btn sm" href={data.chatUrl} target="_blank" rel="noopener noreferrer">Open the chat</a>}
          <button className="btn sm ghost" onClick={async () => { if (confirm("Unlink Telegram? You'll get alerts by email only.")) { await go(() => api("DELETE", "/api/account/telegram")); reload(); } }}>Unlink</button>
        </div>
      ) : link ? (
        <div className="stack" style={{ gap: 6 }}>
          <span className="small">Press the button, then press <b>Start</b> in Telegram (the link works for 30 minutes):</span>
          <div className="row" style={{ gap: 8 }}><a className="btn primary" href={link} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(reload, 10000)}>Open Telegram</a><button className="btn sm ghost" onClick={reload}>I pressed Start</button></div>
          <span className="xs muted">No Telegram yet? Install it free from the Play Store or App Store, then come back.</span>
        </div>
      ) : <div><button className="btn" onClick={async () => { const r = await go(() => api("POST", "/api/account/telegram/link")); if (r?.url) setLink(r.url); }}>Link Telegram</button></div>}
    </div>
  );
}
