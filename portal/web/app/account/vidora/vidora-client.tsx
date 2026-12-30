"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, date, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";
import { ResendConfirmationButton } from "@/components/confirm-email";

const APK = "https://vidora.royalmancloud.com/vidora-ai-2.0.1.apk";
type Pack = { id: string; name: string; credits: number; naira: number; note: string };
type Data = { ready: boolean; site: string; emailVerified: boolean; email: string; wallet: number; packs: Pack[]; credits: number | null; owner: boolean; down: boolean;
  history: { naira: number; credits: number; at: string }[] };

export function VidoraAccount() {
  const { data, error, reload } = useApi<Data>("/api/account/vidora");
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  // Vidora's "Buy credits" sends people here with ?pack=<id>: that pack is highlighted.
  useEffect(() => { setPicked(new URLSearchParams(window.location.search).get("pack")); }, []);

  const open = async () => {
    setBusy("open");
    try { const r = await api<{ url: string }>("POST", "/api/account/vidora/open"); window.location.href = r.url; }
    catch (x: any) { toast(x.message); setBusy(null); }
  };
  const buy = async (p: Pack) => {
    if (!confirm(`Pay ${ngn(p.naira * 100)} from your wallet for ${p.credits.toLocaleString()} Vidora credits?`)) return;
    setBusy(p.id);
    try {
      const r = await api<{ credits: number }>("POST", "/api/account/vidora/buy", { packId: p.id });
      toast(`${r.credits.toLocaleString()} credits added to Vidora`);
      reload();
    } catch (x: any) { toast(x.message); }
    finally { setBusy(null); }
  };

  return (
    <div className="stack" style={{ gap: 16, maxWidth: 760 }}>
      <h1 style={{ fontSize: 30, margin: 0 }}>Vidora AI video</h1>
      <p className="soft" style={{ margin: 0 }}>Make video adverts from a prompt: AI-filmed scenes, a voice-over, music, captions and your logo, ready for TikTok, Reels, Shorts and YouTube.</p>
      {error && <div className="banner warn">{error}</div>}
      {!data ? <p className="muted">Loading…</p> : (
        <>
          {!data.emailVerified && (
            <div className="banner warn stack" style={{ gap: 8 }}>
              <span>Confirm your email first: your Vidora account and credits are kept under the email of your Royalman Cloud account.</span>
              <ResendConfirmationButton />
            </div>
          )}
          {!data.ready && <div className="banner warn">Vidora is being connected. Please check back shortly.</div>}
          {data.down && <div className="banner warn">Vidora isn&apos;t answering right now, so your credits can&apos;t be shown. Please try again in a minute.</div>}

          <div className="card stack">
            <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
              <div><div className="xs muted">Vidora credits</div><b style={{ fontSize: 22 }}>{data.owner ? "Unlimited (owner)" : data.credits === null ? "—" : data.credits.toLocaleString()}</b></div>
              <div><div className="xs muted">Wallet</div><b style={{ fontSize: 22 }}>{ngn(data.wallet)}</b> <Link className="small" href="/account/wallet">top up</Link></div>
            </div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button className="btn primary" onClick={open} disabled={!data.ready || !data.emailVerified || busy === "open"}>{busy === "open" ? "Opening…" : "Open Vidora AI"}</button>
              <a className="btn" href={APK}>Get the Android app</a>
            </div>
            <p className="small muted" style={{ margin: 0 }}>Open Vidora AI signs you in to Vidora as {data.email}: no second password. In the Android app, use the same email.</p>
          </div>

          {!data.owner && data.packs.length > 0 && (
            <div className="card stack">
              <h2 style={{ margin: 0, fontSize: 20 }}>Buy credits</h2>
              <p className="small muted" style={{ margin: 0 }}>Paid from your Royalman Cloud wallet. A 5-second scene costs 25 credits at 480p, 50 at 720p, 75 at 1080p. Credits don&apos;t expire, and a scene that can&apos;t be filmed is given back.</p>
              <div style={{ display: "grid", gap: 10 }}>
                {data.packs.map((p) => {
                  const short = data.wallet < p.naira * 100;
                  return (
                    <div key={p.id} className="card" style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", ...(picked === p.id ? { outline: "2px solid var(--gold, #c9a227)" } : {}) }}>
                      <div style={{ flex: 1, minWidth: 180 }}>
                        <b>{p.name} · {p.credits.toLocaleString()} credits</b>
                        {p.note && <div className="small muted">{p.note}</div>}
                      </div>
                      {short
                        ? <Link className="btn" href="/account/wallet">Top up to buy · {ngn(p.naira * 100)}</Link>
                        : <button className={`btn${p.id === (picked ?? "creator") ? " primary" : ""}`} disabled={!!busy || !data.emailVerified} onClick={() => buy(p)}>{busy === p.id ? "Paying…" : `Pay ${ngn(p.naira * 100)}`}</button>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {data.history.length > 0 && (
            <div className="card stack">
              <h2 style={{ margin: 0, fontSize: 20 }}>Credits bought</h2>
              <table className="t small"><tbody>
                {data.history.map((h, i) => <tr key={i}><td>{date(h.at)}</td><td>{h.credits.toLocaleString()} credits</td><td>{ngn(h.naira * 100)}</td></tr>)}
              </tbody></table>
            </div>
          )}

          <p className="small muted" style={{ margin: 0 }}>Need help? Email info@royalmancloud.com or <Link href="/account/tickets">open a support ticket</Link>.</p>
        </>
      )}
    </div>
  );
}
