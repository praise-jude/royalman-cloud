import Link from "next/link";
import type { Metadata } from "next";
import { serverGet } from "@/lib/server-api";

export const revalidate = 300;
export const metadata: Metadata = {
  title: "Tutorials and guides for Nigerian businesses online",
  description: "Step-by-step tutorials for every Royalman Cloud service, and plain-English guides for Nigerian businesses: domains, websites, hosting, business email, CAC and more.",
  alternates: { canonical: "/blog" },
};

type Item = { slug: string; title: string; description: string; published_at: string; category?: string; service?: string | null; position?: number };
const date = (s: string) => new Date(s).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" });

export default async function Blog() {
  const r = await serverGet<{ articles: Item[] }>("/api/public/blog");
  const all = r?.articles ?? [];
  const list = all.filter((a) => a.category !== "tutorial");
  // Tutorials, grouped by service in the team's order.
  const tutorials = all.filter((a) => a.category === "tutorial").sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const groups = [...new Set(tutorials.map((t) => t.service ?? "More"))].map((s) => [s, tutorials.filter((t) => (t.service ?? "More") === s)] as const);
  const card = (a: Item, withDate: boolean) => (
    <Link key={a.slug} href={`/blog/${a.slug}`} className="card stack" style={{ gap: 6, color: "inherit", textDecoration: "none" }}>
      <h3 style={{ fontSize: 18, margin: 0 }}>{a.title}</h3>
      <p className="soft small" style={{ margin: 0 }}>{a.description}</p>
      {withDate && <span className="xs muted">{date(a.published_at)}</span>}
    </Link>
  );
  return (
    <div className="wrap section stack" style={{ gap: 20 }}>
      <div className="prose">
        <h1 style={{ fontSize: 34 }}>Tutorials and guides</h1>
        <p style={{ fontSize: 18 }}>Step-by-step tutorials for every Royalman Cloud service, and plain-English answers for Nigerian businesses, schools and churches: domain names, websites, hosting, email and getting found online.</p>
      </div>
      {groups.length > 0 && <section id="tutorials" className="stack" style={{ gap: 14 }}>
        <h2 style={{ fontSize: 26, margin: 0 }}>Tutorials: how to use each service</h2>
        {groups.map(([service, items]) => (
          <div key={service} className="stack" style={{ gap: 10 }}>
            <span className="tag gold" style={{ alignSelf: "flex-start" }}>{service}</span>
            <div className="grid g2" style={{ gap: 14 }}>{items.map((a) => card(a, false))}</div>
          </div>
        ))}
      </section>}
      <section id="guides" className="stack" style={{ gap: 14 }}>
        <h2 style={{ fontSize: 26, margin: 0 }}>Guides</h2>
        {list.length === 0 ? <div className="card muted">New guides are on the way.</div> : <div className="grid g2" style={{ gap: 14 }}>{list.map((a) => card(a, true))}</div>}
      </section>
    </div>
  );
}
