import Link from "next/link";
import { ngn } from "@/lib/api";

export type Listing = { slug: string; image: string | null; title: string; category: string; summary: string; price: number; monthlyRevenue: number | null; monthlyVisitors: number | null;
  includes: string[]; acceptsOffers: boolean; status: string; listedAt: string };
export const INCLUDE_LABEL: Record<string, string> = { domain: "Domain", code: "Code", hosting: "Hosting", content: "Content", social: "Social pages", app: "Mobile app", customers: "Customer list" };

export function ListingCard({ l }: { l: Listing }) {
  return (
    <Link href={`/marketplace/${l.slug}`} className="card stack" style={{ gap: 8, color: "inherit", textDecoration: "none" }}>
      {l.image && <img src={l.image} alt="" loading="lazy" style={{ width: "100%", aspectRatio: "16 / 10", objectFit: "cover", borderRadius: 10, background: "var(--surface-2)" }} />}
      <div className="row between" style={{ gap: 8 }}><span className="xs muted">{l.category}</span>{l.status !== "live" && <span className="tag gold">{l.status === "sold" ? "Sold" : "Being sold"}</span>}</div>
      <b style={{ fontSize: 17 }}>{l.title}</b>
      <span className="small soft" style={{ minHeight: 40 }}>{l.summary}</span>
      <div className="row between" style={{ gap: 8, alignItems: "baseline" }}>
        <span className="price" style={{ fontSize: 22 }}>{ngn(l.price)}</span>
        <span className="xs muted">{l.monthlyRevenue ? `${ngn(l.monthlyRevenue)}/month` : "No income yet"}</span>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>{l.includes.map((i) => <span key={i} className="tag">{INCLUDE_LABEL[i] ?? i}</span>)}</div>
    </Link>
  );
}
