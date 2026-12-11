"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { C, Card, useActions } from "@/components/ui";

// One quick check of any website (speed or hacked), with a message ready to send by email or WhatsApp.
type Result = { domain: string; kind: "speed" | "hack"; speed: { score: number; loads: string | null } | null; safety: "clean" | "flagged" | null };

const sign = "\n\nRoyalman Cloud\ninfo@royalmancloud.com";
function message(r: Result): string {
  if (r.speed) {
    const { score, loads } = r.speed;
    const found = `Hello,\n\nI tested your website ${r.domain} with Google's speed test for phones. It scored ${score} out of 100${loads ? `, and the main part of the page takes ${loads.replace(/ s$/, " seconds").replace(/ s$/, " seconds")} to appear` : ""}.`;
    if (score >= 90) return `${found}\n\nThat is very good. If you ever need help with your website, just reply.${sign}`;
    return `${found}\n\n${score < 50 ? "That is slow, and many visitors leave before it opens." : "It could be faster, so you don't lose impatient visitors."}\n\nWe can make it faster for you. Should we go ahead?${sign}`;
  }
  return r.safety === "flagged"
    ? `Hello,\n\nI checked your website ${r.domain} and Google lists it as dangerous. Visitors may see a red warning before it opens, which usually means the website has been hacked.\n\nWe can clean it up for you. Should we go ahead?${sign}`
    : `Hello,\n\nI checked your website ${r.domain}. Google does not list it as dangerous at the moment.\n\nWe can help you keep it that way. Reply if you would like to know how.${sign}`;
}

export function QuickCheck() {
  const { run, toast } = useActions();
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState<"" | "speed" | "hack">("");
  const [res, setRes] = useState<Result | null>(null);
  const [text, setText] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [sentTo, setSentTo] = useState("");

  const check = async (kind: "speed" | "hack") => {
    setBusy(kind); setRes(null); setSentTo("");
    await run(async () => {
      const r = await api<Result>("POST", "/api/website-reports/quick", { website, kind });
      setRes(r);
      setText(r.speed || r.safety ? message(r) : "");
      return r;
    }, "Checked");
    setBusy("");
  };
  const send = async () => {
    const to = email.trim();
    if (await run(() => api("POST", "/api/outreach/email", { to, subject: `Your website ${res!.domain}`, body: text, domain: res!.domain }), `Emailed to ${to}`)) setSentTo(to);
  };
  const digits = phone.replace(/\D/g, "").replace(/^0/, "234");
  const colour = (n: number) => (n >= 90 ? C.ok : n >= 50 ? C.warn : C.bad);

  return (
    <Card title="Quick check" note="Type any website and press a button. Then send the owner the result.">
      <div style={{ display: "grid", gap: 8, maxWidth: 640 }}>
        <input className="input" placeholder="Website, e.g. mybusiness.com.ng" value={website} onChange={(e) => setWebsite(e.target.value)} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn sm primary" disabled={!!busy || website.trim().length < 3} onClick={() => check("speed")}>{busy === "speed" ? "Testing speed… (about a minute)" : "Speed test"}</button>
          <button className="btn sm primary" disabled={!!busy || website.trim().length < 3} onClick={() => check("hack")}>{busy === "hack" ? "Checking…" : "Hack check"}</button>
        </div>
        {res && (
          res.speed ? <b style={{ fontSize: 18 }}>{res.domain}: speed <span style={{ color: colour(res.speed.score) }}>{res.speed.score}/100</span>{res.speed.loads ? ` · appears in ${res.speed.loads}` : ""}</b>
          : res.safety ? <b style={{ fontSize: 18, color: res.safety === "flagged" ? C.bad : C.ok }}>{res.domain}: {res.safety === "flagged" ? "Google says it is DANGEROUS" : "not on Google's dangerous list"}</b>
          : <span style={{ color: C.warn }}>Google couldn&apos;t check {res.domain} just now. Make sure the website opens, then try again.</span>
        )}
        {res && (res.speed || res.safety) && <>
          <textarea className="input" aria-label="Message to the owner" rows={9} value={text} onChange={(e) => setText(e.target.value)} maxLength={5000} style={{ height: "auto", padding: "8px 12px", fontFamily: "inherit" }} />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input className="input" type="email" placeholder="Their email" value={email} onChange={(e) => { setEmail(e.target.value); setSentTo(""); }} style={{ flex: "1 1 200px" }} />
            <button className="btn sm primary" disabled={!email.includes("@") || !text.trim()} onClick={send}>Send email</button>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input className="input" inputMode="tel" placeholder="Their WhatsApp number" value={phone} onChange={(e) => setPhone(e.target.value)} style={{ flex: "1 1 200px" }} />
            <a className="btn sm primary" target="_blank" rel="noreferrer" href={`https://wa.me/${digits}?text=${encodeURIComponent(text)}`}>Send on WhatsApp</a>
            <button className="btn sm" onClick={() => navigator.clipboard.writeText(text).then(() => toast("Copied"))}>Copy</button>
          </div>
          {sentTo && <span className="small" style={{ color: C.ok }}>Sent to {sentTo}. It&apos;s saved in Sent emails on the SEO engine page.</span>}
        </>}
      </div>
    </Card>
  );
}
