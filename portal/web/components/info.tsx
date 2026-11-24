import Link from "next/link";
import type { ReactNode } from "react";

export function Info({ title, lead, badge, draft, children }: { title: string; lead?: string; badge?: string; draft?: boolean; children: ReactNode }) {
  return (
    <div className="wrap section">
      <div className="prose">
        {badge && <span className="tag gold" style={{ marginBottom: 12 }}>{badge}</span>}
        <h1 style={{ fontSize: 36 }}>{title}</h1>
        {lead && <p style={{ fontSize: 18, marginTop: 12 }}>{lead}</p>}
        {draft && <div className="banner warn" style={{ margin: "18px 0" }}><b>Draft for legal review.</b> This text is a working draft and is not final legal advice. It will be reviewed by a lawyer before launch.</div>}
        {children}
      </div>
    </div>
  );
}

export function ComingSoon({ what }: { what: string }) {
  return <div className="banner" style={{ margin: "18px 0" }}><span className="tag gold" style={{ marginRight: 8 }}>Coming soon</span><b>{what} is launching soon.</b> We only open a service once it has been fully tested. <Link href="/contact?topic=sales">Tell us you're interested</Link> and we'll let you know first.</div>;
}
