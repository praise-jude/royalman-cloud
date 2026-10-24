"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ngn } from "@/lib/api";
import { cart, useCart } from "@/lib/cart";

export function SearchBox({ initial = "", autoFocus = false }: { initial?: string; autoFocus?: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState(initial);
  return (
    <form className="search" role="search" action="/domains" method="get" onSubmit={(e) => { e.preventDefault(); if (q.trim()) router.push(`/domains?q=${encodeURIComponent(q.trim())}`); }}>
      <input name="q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find your domain — e.g. mybusiness.com.ng" aria-label="Domain name" autoFocus={autoFocus} autoComplete="off" spellCheck={false} />
      <button className="btn primary" style={{ height: 46 }}>Search</button>
    </form>
  );
}

type Result = { domain: string; available: boolean; status: string; register: number; regularRegister: number; renew: number; promo: boolean };

export function SearchResults({ q }: { q: string }) {
  const [data, setData] = useState<{ results: Result[]; unsupported: string | null; checkedAt: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const items = useCart();
  useEffect(() => {
    if (!q) return;
    setData(null); setErr(null);
    api("GET", `/api/public/domains/search?q=${encodeURIComponent(q)}`).then(setData).catch((e) => setErr(e.message));
  }, [q]);
  if (!q) return null;
  if (err) return <div className="banner warn">{err}</div>;
  if (!data) return <div className="card muted">Checking availability with the registrar…</div>;
  const inCart = (d: string) => items.some((i) => i.domain === d);
  return (
    <div className="stack">
      {data.unsupported && <div className="banner">We don't offer <b>.{data.unsupported}</b> yet. Here are the extensions we do offer:</div>}
      <div className="card flush" aria-live="polite">
        {data.results.map((r) => (
          <div key={r.domain} className="result">
            <span className="name">{r.domain}</span>
            {r.available ? <>
              <span className="tag ok">Available</span>
              <span style={{ textAlign: "right" }}>
                <span className="price">{ngn(r.register)}</span><span className="muted small"> first year</span>
                {r.promo && <span className="muted xs" style={{ textDecoration: "line-through", marginLeft: 6 }}>{ngn(r.regularRegister)}</span>}
                <span className="muted xs" style={{ display: "block" }}>Renews at {ngn(r.renew)}/year</span>
              </span>
              {inCart(r.domain)
                ? <Link href="/cart" className="btn sm">In cart ✓</Link>
                : <button className="btn sm primary" onClick={() => cart.add({ kind: "domain_register", domain: r.domain, years: 1, label: r.domain })}>Add to cart</button>}
            </> : r.status === "unknown"
              ? <span className="tag warn">Couldn't check — try again</span>
              : <><span className="tag">Taken</span><Link href={`/domains/transfer?domain=${encodeURIComponent(r.domain)}`} className="btn sm ghost">Own it? Transfer</Link></>}
          </div>
        ))}
      </div>
      <p className="muted xs">Checked live with the registrar at {new Date(data.checkedAt).toLocaleTimeString()}. Availability is confirmed again at checkout and before registration.</p>
    </div>
  );
}
