"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Toggle, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

// Phone numbers: what's on sale per country and at what price, every customer's number, and the UK papers check
// (sent to Telnyx for approval by themselves). A number that isn't live yet can be cancelled with a wallet refund.
type Product = { id: string; name: string; country: string; price: number; onSale: boolean; needsDocs: boolean };
type Docs = { status: string; holder: string; country: string; feedback: string | null; error: string | null; tries: number; submittedAt: string; decidedAt: string | null };
type Num = { id: string; number: string; customer: string; product: string; status: string; paidUntil: string | null; texts: number; error: string | null; docs: Docs | null };
type Data = { credit: { usd: number; checkedAt: string } | null; configured: boolean; products: Product[]; numbers: Num[] };

const ngn = (k: number) => "₦" + (k / 100).toLocaleString("en-NG", { maximumFractionDigits: 0 });
const FLAG: Record<string, string> = { US: "🇺🇸", CA: "🇨🇦", GB: "🇬🇧" };
const LOOK: Record<string, [string, string]> = {
  active: ["Active", C.ok], queued: ["Being set up", C.gold], provisioning: ["Being set up", C.gold], needs_docs: ["Waiting for papers", C.warn],
  docs_review: ["Papers with Telnyx", C.gold], suspended: ["Paused (unpaid)", C.warn], failed: ["Setup failed", C.bad], released: ["Given up", C.dim], cancelled: ["Cancelled, refunded", C.dim],
};
const DOCS: Record<string, string> = { submitted: "sending to Telnyx", pending: "Telnyx is checking", approved: "approved", declined: "declined, customer asked to resend" };

export default function Numbers() {
  const can = useCan();
  const manage = can("billing.manage");
  const { run, setModal, modalEl } = useActions();
  const { data, error, reload } = useApi<Data>("/api/numbers", { interval: 30000 });
  const [prices, setPrices] = useState<Record<string, string>>({});
  if (!data) return <Loading error={error} />;

  const save = async (p: Product, change: { onSale?: boolean; price?: number }, done: string) => {
    if (await run(() => api("PATCH", `/api/numbers/products/${p.id}`, change), done)) reload();
  };
  const refund = (n: Num) => setModal({
    title: "Cancel and refund?", danger: true, cta: "Cancel and refund",
    body: `${n.customer}'s ${n.product} isn't live yet. It will be cancelled and what they paid goes back to their Royalman wallet.`,
    run: async () => { if (await run(() => api("POST", `/api/numbers/${n.id}/refund`, {}), "Cancelled — refunded to their wallet")) reload(); },
  });
  const waiting = data.numbers.filter((n) => ["needs_docs", "docs_review"].includes(n.status)).length;

  return (
    <div className="screen" style={{ gap: 14 }}>
      {modalEl}
      <Card title="On sale" note={`Telnyx ${data.configured ? "connected" : "not connected"}${data.credit ? ` · credit $${Number(data.credit.usd).toFixed(2)}` : ""}. UK numbers cost you $2 a month plus $2 once when set up; US and Canada about $1 a month.`}>
        <div style={{ display: "grid", gap: 10 }}>
          {data.products.map((p) => (
            <div key={p.id} className="li" style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              <b style={{ minWidth: 190 }}>{FLAG[p.country] ?? "🌐"} {p.name}</b>
              <span className="mono">{ngn(p.price)}/month</span>
              {p.needsDocs && <span className="small" style={{ color: C.dim }}>needs ID and proof of address</span>}
              <span style={{ flex: 1 }} />
              {manage && <>
                <input className="input" style={{ width: 110 }} inputMode="numeric" placeholder="₦ new price" value={prices[p.id] ?? ""} onChange={(e) => setPrices({ ...prices, [p.id]: e.target.value.replace(/\D/g, "") })} />
                <button className="btn sm" disabled={!prices[p.id]} onClick={() => save(p, { price: Number(prices[p.id]) * 100 }, "Price saved")}>Save price</button>
              </>}
              <span className="small" style={{ color: p.onSale ? C.ok : C.dim }}>{p.onSale ? "On sale" : "Off"}</span>
              <Toggle on={p.onSale} disabled={!manage} label={p.onSale ? "On sale" : "Off"} onClick={() => save(p, { onSale: !p.onSale }, p.onSale ? `${p.name}: off sale` : `${p.name}: on sale`)} />
            </div>
          ))}
        </div>
      </Card>

      <Card title={`Customer numbers (${data.numbers.length})`} note={waiting ? `${waiting} UK order${waiting === 1 ? "" : "s"} waiting for papers or their approval. Papers go to Telnyx by themselves and you get a Telegram message when they're sent or declined.` : "Every number sold, newest first."}>
        {data.numbers.length === 0 && <div className="small" style={{ color: C.dim }}>No numbers sold yet.</div>}
        <div style={{ display: "grid", gap: 10 }}>
          {data.numbers.map((n) => {
            const [label, color] = LOOK[n.status] ?? [n.status, C.dim];
            return (
              <div key={n.id} className="li" style={{ display: "grid", gap: 4 }}>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                  <b className="mono">{n.number || "—"}</b>
                  <span className="small">{n.product}</span>
                  <span className="small" style={{ color }}>{label}</span>
                  <span className="small" style={{ color: C.dim }}>{n.customer}</span>
                  <span style={{ flex: 1 }} />
                  {n.paidUntil && !["needs_docs", "docs_review", "cancelled"].includes(n.status) && <span className="small" style={{ color: C.dim }}>paid until {new Date(n.paidUntil).toLocaleDateString("en-GB")}</span>}
                  <span className="small" style={{ color: C.dim }}>{n.texts} texts</span>
                  {manage && ["needs_docs", "docs_review"].includes(n.status) && <button className="btn sm red" onClick={() => refund(n)}>Cancel and refund</button>}
                </div>
                {n.docs && (
                  <div className="small" style={{ color: C.dim }}>
                    Papers: <b style={{ color: n.docs.status === "declined" ? C.warn : n.docs.status === "approved" ? C.ok : undefined }}>{DOCS[n.docs.status] ?? n.docs.status}</b> · {n.docs.holder} · address in {n.docs.country} · sent {ago(n.docs.submittedAt)}
                    {n.docs.feedback && <> · Telnyx said: <i>{n.docs.feedback}</i></>}
                    {n.docs.error && n.docs.status === "submitted" && <span style={{ color: C.bad }}> · couldn&apos;t send ({n.docs.tries} tries): {n.docs.error}</span>}
                  </div>
                )}
                {n.error && n.status === "failed" && <div className="small" style={{ color: C.bad }}>{n.error}</div>}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
