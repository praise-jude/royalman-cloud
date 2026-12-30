import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { serverGet } from "@/lib/server-api";
import { Markdown, headings } from "@/components/md";

export const revalidate = 300;
const BASE = "https://royalmancloud.com";

type Article = { slug: string; title: string; description: string; body: string; faq: { q: string; a: string }[]; page: string | null; keyword: string | null;
  published_at: string; updated_at: string; related: { slug: string; title: string }[]; category?: string; service?: string | null; series?: { slug: string; title: string }[] };
const get = (slug: string) => serverGet<Article>(`/api/public/blog/${encodeURIComponent(slug)}`);
const date = (s: string) => new Date(s).toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" });
const plain = (s: string) => s.replace(/\*\*|\*/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const a = await get((await params).slug);
  if (!a) return { title: "Guide not found" };
  return {
    title: a.title.length > 43 ? { absolute: a.title } : a.title, description: a.description, alternates: { canonical: `/blog/${a.slug}` },
    openGraph: { type: "article", title: a.title, description: a.description, url: `${BASE}/blog/${a.slug}`, publishedTime: a.published_at, modifiedTime: a.updated_at, images: [{ url: `/blog/${a.slug}/opengraph-image`, width: 1200, height: 630, alt: a.title }] },
    twitter: { card: "summary_large_image", title: a.title, description: a.description, images: [`/blog/${a.slug}/opengraph-image`] },
  };
}

export default async function ArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const a = await get((await params).slug);
  if (!a) notFound();
  const url = `${BASE}/blog/${a.slug}`;
  const tutorial = a.category === "tutorial";
  const series = a.series ?? [];
  const at = series.findIndex((x) => x.slug === a.slug);
  const prev = at > 0 ? series[at - 1] : null, next = at >= 0 && at < series.length - 1 ? series[at + 1] : null;
  const toc = tutorial ? headings(a.body) : [];
  const org = { "@type": "Organization", name: "Royalman Cloud", url: BASE, logo: `${BASE}/icon.png` };
  const ld = [
    { "@context": "https://schema.org", "@type": "Article", headline: a.title, description: a.description, datePublished: a.published_at, dateModified: a.updated_at,
      mainEntityOfPage: url, url, author: org, publisher: org, image: `${url}/opengraph-image`, inLanguage: "en-NG" },
    { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: BASE }, { "@type": "ListItem", position: 2, name: tutorial ? "Tutorials" : "Guides", item: `${BASE}/blog` }, { "@type": "ListItem", position: 3, name: a.title, item: url }] },
    ...(a.faq.length ? [{ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: a.faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: plain(f.a) } })) }] : []),
  ];
  return (
    <div className="wrap section">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <article className="prose">
        <nav className="small" style={{ marginBottom: 14 }}><Link href={tutorial ? "/blog#tutorials" : "/blog"}>← All {tutorial ? "tutorials" : "guides"}</Link></nav>
        {tutorial && <span className="tag gold">Step-by-step tutorial{a.service ? ` · ${a.service}` : ""}{series.length > 1 && at >= 0 ? ` · ${at + 1} of ${series.length}` : ""}</span>}
        <h1 style={{ fontSize: 34, lineHeight: 1.2 }}>{a.title}</h1>
        <p className="xs muted" style={{ margin: "8px 0 22px" }}>Royalman Cloud · {tutorial ? `Updated ${date(a.updated_at)}` : date(a.published_at)}</p>
        {toc.length > 2 && <nav aria-label="In this tutorial" className="card" style={{ margin: "0 0 22px" }}>
          <b>In this tutorial</b>
          <ol style={{ margin: "8px 0 0", paddingLeft: 20 }}>{toc.map((h) => <li key={h.id}><a href={`#${h.id}`}>{h.text}</a></li>)}</ol>
        </nav>}
        <Markdown source={a.body} />
        {a.faq.length > 0 && <section style={{ marginTop: 30 }}>
          <h2>Questions people ask</h2>
          {a.faq.map((f, i) => <div key={i} style={{ marginBottom: 14 }}><h3 style={{ fontSize: 17, margin: "0 0 4px" }}>{f.q}</h3><Markdown source={f.a} /></div>)}
        </section>}
        {a.page && <div className="card stack" style={{ gap: 8, marginTop: 26 }}>
          <b>Ready when you are</b>
          <span className="soft small">Royalman Cloud: domains, hosting and online business services in Nigeria, paid in naira.</span>
          <Link className="btn primary" href={a.page} style={{ alignSelf: "flex-start" }}>See how we can help</Link>
        </div>}
        {(prev || next) && <nav aria-label={`More ${a.service} tutorials`} className="row between" style={{ gap: 12, marginTop: 26, flexWrap: "wrap" }}>
          {prev ? <Link className="card stack" href={`/blog/${prev.slug}`} style={{ gap: 4, flex: "1 1 240px", textDecoration: "none" }}><span className="xs muted">← Previous</span><b>{prev.title}</b></Link> : <span />}
          {next && <Link className="card stack" href={`/blog/${next.slug}`} style={{ gap: 4, flex: "1 1 240px", textDecoration: "none", textAlign: "right" }}><span className="xs muted">Next →</span><b>{next.title}</b></Link>}
        </nav>}
        {a.related.length > 0 && <section style={{ marginTop: 30 }}>
          <h2>{tutorial ? "More tutorials and guides" : "More guides"}</h2>
          <ul>{a.related.map((r) => <li key={r.slug}><Link href={`/blog/${r.slug}`}>{r.title}</Link></li>)}</ul>
        </section>}
      </article>
    </div>
  );
}
