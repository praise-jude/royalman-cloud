"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { C, Card, useActions } from "@/components/ui";

type Fixes = { title: string; description: string; heading: string; about: string; faq: { q: string; a: string }[]; ask: string[]; was: { title: string; description: string } };

// The AI writes the new wording for a client's home page; each part has its own Copy button.
export function FixWriter({ website: given }: { website?: string }) {
  const { toast } = useActions();
  const [website, setWebsite] = useState(given ?? "");
  const [fixes, setFixes] = useState<Fixes | null>(null);
  const [busy, setBusy] = useState(false);
  const write = async () => {
    setBusy(true);
    try { setFixes(await api<Fixes>("POST", "/api/seo-fixes", { website })); } catch (e: any) { toast(e.message, true); }
    setBusy(false);
  };
  const part = (label: string, text: string, was?: string) => (
    <div key={label} style={{ display: "grid", gap: 4, borderTop: "1px solid rgba(255,255,255,.06)", paddingTop: 8 }}>
      <div style={{ display: "flex", gap: 8, justifyContent: "space-between", alignItems: "center" }}>
        <b className="small">{label}</b>
        <button className="btn sm" onClick={() => navigator.clipboard.writeText(text).then(() => toast("Copied"))}>Copy</button>
      </div>
      {was !== undefined && <span className="xs" style={{ color: C.dim }}>Now: {was || "nothing"}</span>}
      <div className="small" style={{ whiteSpace: "pre-wrap" }}>{text}</div>
    </div>
  );
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <form style={{ display: "flex", gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); write(); }}>
        {!given && <input className="input" placeholder="Client's website, e.g. mybusiness.com.ng" value={website} onChange={(e) => setWebsite(e.target.value)} style={{ flex: "1 1 220px" }} aria-label="Client's website" />}
        <button className="btn sm primary" disabled={busy || website.trim().length < 3}>{busy ? "Writing… about a minute" : "Write the fixes"}</button>
      </form>
      {fixes && <>
        {part("Page title", fixes.title, fixes.was.title)}
        {part("Google description", fixes.description, fixes.was.description)}
        {part("Main heading", fixes.heading)}
        {part("About text for the home page", fixes.about)}
        {fixes.faq.length > 0 && part("Questions and answers", fixes.faq.map((f) => `${f.q}\n${f.a}`).join("\n\n"))}
        {fixes.ask.length > 0 && <span className="small" style={{ color: C.warn }}>Ask the client for: {fixes.ask.join(" · ")}</span>}
        <span className="xs" style={{ color: C.dim }}>Read it before you use it, and check that every fact is right.</span>
      </>}
    </div>
  );
}

export const FixWriterCard = () => (
  <Card title="AI fix writer" note="Type a client's website. The AI writes the new title, description and text for you to paste into it.">
    <FixWriter />
  </Card>
);
