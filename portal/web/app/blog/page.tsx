import Link from "next/link";
import type { Metadata } from "next";
import { serverGet } from "@/lib/server-api";

export const revalidate = 300;
export const metadata: Metadata = {
  title: "Guides: domains, websites and online business in Nigeria",
  description: "Plain-English guides for Nigerian businesses, schools and churches: domain names, websites, hosting, business email, SSL, CAC registration and bulk SMS.",
  alternates: { canonical: "/blog" },
};

type Item = { slug: string; title: string; description: string; published_at: string };
const date = (s: string) => new Date(s).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });

export default async function Blog() {
  const r = await serverGet<{ articles: Item[] }>("/api/public/blog");
  const list = r?.articles ?? [];
  return (
    <div className="wrap section stack" style={{ gap: 20 }}>
      <div className="prose">
        <h1 style={{ fontSize: 34 }}>Guides</h1>
        <p style={{ fontSize: 18 }}>Plain-English answers for Nigerian businesses, schools and churches: domain names, websites, hosting, email and getting found online.</p>
      </div>
      {list.length === 0 ? <div className="card muted">New guides are on the way.</div> : (
        <div className="grid g2" style={{ gap: 14 }}>
          {list.map((a) => (
            <Link key={a.slug} href={`/blog/${a.slug}`} className="card stack" style={{ gap: 6, color: "inherit", textDecoration: "none" }}>
              <h2 style={{ fontSize: 19, margin: 0 }}>{a.title}</h2>
              <p className="soft small" style={{ margin: 0 }}>{a.description}</p>
              <span className="xs muted">{date(a.published_at)}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
