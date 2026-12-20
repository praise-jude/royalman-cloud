import Link from "next/link";
import type { Metadata } from "next";
import { serverGet } from "@/lib/server-api";
import { Stars } from "@/components/reviews";

// Every approved customer review, rendered on the server so search engines and AI assistants read the full text.
// No review star markup (schema.org): Google ignores a business's reviews of itself on its own site.
export const revalidate = 300;
export const metadata: Metadata = {
  title: "Customer reviews of Royalman Cloud",
  description: "What Nigerian businesses, schools and developers say about Royalman Cloud's domains, hosting, websites and support. Real reviews from real customers.",
  alternates: { canonical: "/reviews" },
};

type Pub = { count: number; average: number | null; reviews: { rating: number; body: string; name: string; business: string | null; date: string }[] };
const date = (s: string) => new Date(s).toLocaleDateString("en-NG", { month: "short", year: "numeric" });

export default async function ReviewsPage() {
  const d = await serverGet<Pub>("/api/public/reviews?limit=100");
  const list = d?.reviews ?? [];
  return (
    <div className="wrap section stack" style={{ gap: 20 }}>
      <div className="prose">
        <h1 style={{ fontSize: 34 }}>Customer reviews</h1>
        <p style={{ fontSize: 18 }}>
          {d?.average != null ? <><Stars n={Math.round(d.average)} size={20} /> {d.average} out of 5 from {d.count} review{d.count === 1 ? "" : "s"}. </> : null}
          Every review here was written by a customer and checked by our team before it went up.
        </p>
      </div>
      {list.length === 0 ? <div className="card muted">The first reviews are on their way.</div> : (
        <div className="grid g3">
          {list.map((r, i) => (
            <figure key={i} className="card stack" style={{ gap: 10, margin: 0 }}>
              <Stars n={r.rating} />
              <blockquote style={{ margin: 0 }} className="soft">“{r.body}”</blockquote>
              <figcaption className="small"><b>{r.name}</b>{r.business && <span className="muted"> · {r.business}</span>}{r.date && <span className="muted"> · {date(r.date)}</span>}</figcaption>
            </figure>
          ))}
        </div>
      )}
      <p className="soft">A customer? Leave yours in <Link href="/account/review">your account</Link>, or <Link href="/contact">talk to us</Link>.</p>
    </div>
  );
}
