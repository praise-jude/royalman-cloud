"use client";
import Link from "next/link";
import { ngn, useApi } from "@/lib/api";

// Developer products on sale (GET /api/public/dev-products). Prices come from the server's price list; a product the
// owner hasn't switched on yet shows as "coming soon" instead of a price.
export type DevProduct = { id: string; name: string; description: string; kind: "subscription" | "usage"; monthly: number; annual: number; limits: Record<string, unknown> };

export function useDevProducts() {
  return useApi<DevProduct[]>("/api/public/dev-products");
}

export function DevPrice({ id, account, soon = "Coming soon" }: { id: string; account: string; soon?: string }) {
  const { data } = useDevProducts();
  const p = data?.find((x) => x.id === id);
  if (!data) return <span className="muted small">…</span>;
  if (!p) return <span className="tag">{soon}</span>;
  if (p.kind === "usage") return (
    <span className="row" style={{ gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
      <b>Pay per domain</b><span className="muted small">from a naira wallet — no monthly fee</span>
      <Link className="btn sm primary" href={`/register?next=${encodeURIComponent(account)}`}>Get an API key</Link>
    </span>
  );
  return (
    <span className="row" style={{ gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
      <b style={{ fontSize: 22 }}>{ngn(p.monthly)}<span className="muted" style={{ fontSize: 13, fontWeight: 500 }}>/month</span></b>
      <span className="muted small">or {ngn(p.annual)}/year</span>
      <Link className="btn sm primary" href={`/register?next=${encodeURIComponent(account)}`}>Get started</Link>
    </span>
  );
}
