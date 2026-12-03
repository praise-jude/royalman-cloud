"use client";
import { ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type R = { on: boolean; reward: number; minOrder: number; code: string; link: string; joined: number; rewarded: number; earned: number };

// Account → Refer & earn: your link; when a friend joins through it and pays for their first order, you both get
// wallet credit.
export default function Refer() {
  const toast = useToast();
  const { data } = useApi<R>("/api/account/referrals");
  if (!data) return <div className="card muted">Loading…</div>;
  const msg = `I use Royalman Cloud for domains, websites and hosting in Nigeria. Sign up with my link and we both get ${ngn(data.reward)}: ${data.link}`;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack" style={{ gap: 8 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>Refer & earn</h2>
        {data.on
          ? <span className="small soft">Share your link. When a friend signs up through it and pays for their first order of {ngn(data.minOrder)} or more, <b>you both get {ngn(data.reward)}</b> in your wallets — to spend on domains, hosting, SMS and more.</span>
          : <span className="small soft">Refer & earn opens soon — your link is ready to share, and friends who join through it now count when it opens.</span>}
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <code style={{ overflowWrap: "anywhere" }}>{data.link}</code>
          <button className="btn sm" onClick={() => navigator.clipboard?.writeText(data.link).then(() => toast("Copied")).catch(() => {})}>Copy</button>
          <a className="btn sm primary" href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
        </div>
        <span className="xs muted">Your code: <b>{data.code}</b>. Wallet top-ups don&apos;t count as an order; each friend earns you a reward once.</span>
      </div>
      <div className="grid g3">
        <div className="card stack"><span className="muted small">Friends joined</span><b style={{ fontSize: 24 }}>{data.joined}</b></div>
        <div className="card stack"><span className="muted small">Rewards earned</span><b style={{ fontSize: 24 }}>{data.rewarded}</b></div>
        <div className="card stack"><span className="muted small">Total earned</span><b style={{ fontSize: 24 }}>{ngn(data.earned)}</b></div>
      </div>
    </div>
  );
}
