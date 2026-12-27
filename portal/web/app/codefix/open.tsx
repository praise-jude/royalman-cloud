"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, ngn } from "@/lib/api";
import { ComingSoon } from "@/components/info";

type Pub = { onSale: boolean; free: { daily: number; hostingDaily: number; session?: number | null; paidSession?: number | null; windowHours?: number }; plans: { id: string; name: string; description: string; monthly: number; annual: number; limits: { daily: number; files: number } }[] };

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
      {(p.free.session || p.free.paidSession) ? <p className="small">Like Claude Code, CodeFix works in sessions: {p.free.session ? `${p.free.session} minutes of use on the free plan` : "no session limit on the free plan"}{p.free.paidSession ? `, ${p.free.paidSession} minutes on Student and Pro` : ""}, then a new session {p.free.windowHours ?? 4} hours after the last one started. Only the time you are actually using it counts.</p> : null}
    </>
  );
}
