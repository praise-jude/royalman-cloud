import Link from "next/link";
import type { ReactNode } from "react";

// The small markdown the SEO engine writes: ## / ### headings, paragraphs, "- " and "1. " lists, **bold**, *italic* and
// [links](/our-page). Built as React elements (never raw HTML), and only links to our own pages are kept.
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\((\/[^)\s]*)\)|\*([^*\s][^*]*)\*/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1]) out.push(<strong key={k}>{m[1]}</strong>);
    else if (m[2]) out.push(<Link key={k} href={m[3]}>{m[2]}</Link>);
    else out.push(<em key={k}>{m[4]}</em>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// "Step 1: Search for your name" → "step-1-search-for-your-name": the id a contents list links to.
export const anchor = (text: string) => text.toLowerCase().replace(/\*\*|\[|\]\([^)]*\)/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
// The ## headings of an article, for "In this tutorial".
export const headings = (source: string) => source.split("\n").map((l) => l.trim().match(/^##\s+(.*)$/)?.[1]).filter((x): x is string => !!x).map((t) => ({ text: t.replace(/\*\*/g, ""), id: anchor(t) }));

export function Markdown({ source }: { source: string }) {
  const blocks: ReactNode[] = [];
  const lines = source.replace(/\r/g, "").split("\n");
  let para: string[] = [], list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (para.length) { const k = `p${blocks.length}`; blocks.push(<p key={k}>{inline(para.join(" "), k)}</p>); para = []; }
    if (list) {
      const k = `l${blocks.length}`, items = list.items.map((t, i) => <li key={i}>{inline(t, `${k}-${i}`)}</li>);
      blocks.push(list.ordered ? <ol key={k}>{items}</ol> : <ul key={k}>{items}</ul>);
      list = null;
    }
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || /^(-{3,}|\*{3,}|_{3,})$/.test(line)) { flush(); continue; }
    const h = line.match(/^(#{2,4})\s+(.*)$/);
    if (h) { flush(); const k = `h${blocks.length}`; blocks.push(h[1].length === 2 ? <h2 key={k} id={anchor(h[2])}>{inline(h[2], k)}</h2> : <h3 key={k}>{inline(h[2], k)}</h3>); continue; }
    const b = line.match(/^[-*•]\s+(.*)$/), n = line.match(/^\d+[.)]\s+(.*)$/);
    if (b || n) {
      const ordered = Boolean(n);
      if (para.length || (list && list.ordered !== ordered)) flush();
      list ??= { ordered, items: [] };
      list.items.push((b ?? n)![1]);
      continue;
    }
    if (list) flush();
    para.push(line.replace(/^#\s+/, ""));
  }
  flush();
  return <>{blocks}</>;
}
