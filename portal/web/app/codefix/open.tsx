"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, ngn } from "@/lib/api";
import { ComingSoon } from "@/components/info";

type Pub = { onSale: boolean; free: { daily: number; hostingDaily: number }; plans: { id: string; name: string; description: string; monthly: number; annual: number; limits: { daily: number; files: number } }[] };

// The button and prices only while CodeFix is switched on (Admin → API services); before that, "coming soon".
export function CodeFixOpen() {
  const [p, setP] = useState<Pub | null | false>(null);
  useEffect(() => { api<Pub>("GET", "/api/public/codefix").then(setP).catch(() => setP(false)); }, []);
  if (p === null) return null;
  if (!p || !p.onSale) return <ComingSoon what="CodeFix" />;
  return (
    <>
      <p><Link className="btn primary" href="/account/codefix">Fix my code now</Link></p>
      <h2>Prices</h2>
      <ul>
        <li><b>Free</b>: {p.free.daily} repairs a day with a Royalman Cloud account{p.free.hostingDaily > p.free.daily ? `, ${p.free.hostingDaily} a day if you host a website with us` : ""}.</li>
        {p.plans.map((x) => <li key={x.id}><b>{x.name}</b>: {ngn(x.monthly)} a month or {ngn(x.annual)} a year. {x.description}</li>)}
      </ul>
    </>
  );
}
