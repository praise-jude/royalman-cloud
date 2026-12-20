"use client";
import Link from "next/link";
import { useApi } from "@/lib/api";

type Pub = { count: number; average: number | null; reviews: { rating: number; body: string; name: string; business: string | null }[] };

export const Stars = ({ n, size = 16 }: { n: number; size?: number }) => (
  <span aria-label={`${n} out of 5 stars`} style={{ color: "var(--gold, #E9B949)", fontSize: size, letterSpacing: 1 }}>{"★".repeat(n)}<span style={{ opacity: 0.25 }}>{"★".repeat(5 - n)}</span></span>
);

// Approved customer reviews for the home page. Shows nothing at all until the first one is approved.
export function Reviews() {
  const { data } = useApi<Pub>("/api/public/reviews");
  if (!data?.reviews.length) return null;
  return (
    <section className="section wrap stack" style={{ gap: 18 }}>
      <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
        <h2 style={{ fontSize: 28 }}>What our customers say</h2>
        {data.average !== null && <Link href="/reviews" className="soft small"><Stars n={Math.round(data.average)} /> {data.average} from {data.count} review{data.count === 1 ? "" : "s"} · see all</Link>}
      </div>
      <div className="grid g3">
        {data.reviews.slice(0, 6).map((r, i) => (
          <figure key={i} className="card stack" style={{ gap: 10, margin: 0 }}>
            <Stars n={r.rating} />
            <blockquote style={{ margin: 0 }} className="soft">“{r.body}”</blockquote>
            <figcaption className="small"><b>{r.name}</b>{r.business && <span className="muted"> · {r.business}</span>}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
