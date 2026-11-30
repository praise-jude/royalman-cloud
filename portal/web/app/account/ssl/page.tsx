"use client";
import { useState } from "react";
import Link from "next/link";
import { api, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Cert = { id: string; domain: string; product: string; wildcard: boolean; status: "needs_details" | "ready" | "waiting_funds" | "validating" | "issued" | "failed";
  method: "email" | "dns" | "http" | null; approverEmail: string | null; hosted: boolean; error: string | null; dns: string | null; http: { path: string; content: string } | null;
  validFrom: string | null; validTill: string | null; createdAt: string };
const LABEL = { needs_details: ["One step needed", "gold"], ready: ["Ordering…", "gold"], waiting_funds: ["Ordering…", "gold"], validating: ["Checking your domain…", "gold"], issued: ["Issued", "ok"], failed: ["Needs our help", "bad"] } as const;

// Account → SSL certificates: choose how to prove the domain, follow the order, download the files.
export default function SslPage() {
  const { data, reload } = useApi<Cert[]>("/api/account/ssl");
  if (!data) return <div className="card muted">Loading…</div>;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="card stack" style={{ gap: 6 }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>SSL certificates</h2>
        <span className="small soft">Paid certificates from Sectigo and GoGetSSL. Websites hosted with us already have free HTTPS — a paid certificate is for servers elsewhere, apps, or when a bank or partner asks for one (OV/EV show your company).</span>
      </div>
      {!data.length && <div className="card small soft">No certificates yet. <Link href="/ssl">See SSL certificates</Link>.</div>}
      {data.map((c) => <CertCard key={c.id} c={c} reload={reload} />)}
    </div>
  );
}

function CertCard({ c, reload }: { c: Cert; reload: () => void }) {
  const toast = useToast();
  const [emails, setEmails] = useState<string[] | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [label, tone] = LABEL[c.status];
  const choose = async (method: "email" | "dns" | "http", email?: string) => {
    setBusy(true);
    try { await api("POST", `/api/account/ssl/${c.id}/method`, { method, email }); toast("Thanks — we're ordering your certificate"); reload(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const dl = (part: string) => `/api/account/ssl/${c.id}/download/${part}`;
  return (
    <div className="card stack" style={{ gap: 8 }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <span><b>{c.wildcard ? `*.${c.domain}` : c.domain}</b> <span className="small muted">· {c.product}</span></span>
        <span className={`tag ${tone}`}>{label}</span>
      </div>
      {c.status === "needs_details" && (
        <div className="stack small" style={{ gap: 8 }}>
          <span>The certificate authority needs proof that you own <b>{c.domain}</b>. Choose one:</span>
          <div className="card stack" style={{ gap: 6, padding: 10 }}>
            <b>By email</b><span className="soft">They email a link to an address at your domain; you click it.</span>
            {emails === null
              ? <div><button className="btn sm" onClick={async () => { try { setEmails((await api("GET", `/api/account/ssl/${c.id}/emails`)).emails); } catch (x: any) { toast(x.message); } }}>Show the addresses I can use</button></div>
              : <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <select className="input" style={{ width: "auto" }} value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Email address"><option value="">Choose an address…</option>{emails.map((e) => <option key={e} value={e}>{e}</option>)}</select>
                  <button className="btn sm primary" disabled={busy || !pick} onClick={() => choose("email", pick)}>Use this email</button>
                </div>}
          </div>
          <div className="card stack" style={{ gap: 6, padding: 10 }}>
            <b>By DNS record</b><span className="soft">We give you one record to add where your domain&apos;s DNS is managed. Best if you can&apos;t receive email at the domain.</span>
            <div><button className="btn sm" disabled={busy} onClick={() => choose("dns")}>Use a DNS record</button></div>
          </div>
          {!c.wildcard && <div className="card stack" style={{ gap: 6, padding: 10 }}>
            <b>By a file on your website</b><span className="soft">We give you a small file to put on your website at a set address.</span>
            <div><button className="btn sm" disabled={busy} onClick={() => choose("http")}>Use a file</button></div>
          </div>}
        </div>
      )}
      {(c.status === "ready" || c.status === "waiting_funds") && <span className="small soft">We&apos;re placing your order with the certificate authority — this page updates within a few minutes.</span>}
      {c.status === "validating" && (
        <div className="stack small" style={{ gap: 6 }}>
          {c.hosted && c.method === "http" && <span className="soft">Your website is with us, so we proved the domain for you. Usually issued within an hour.</span>}
          {c.method === "email" && <span className="soft">Check <b>{c.approverEmail}</b> for an email from the certificate authority (Sectigo) and click the approval link. Look in spam too.</span>}
          {c.method === "dns" && (c.dns ? <>
            <span>Add this record where your domain&apos;s DNS is managed (it can take a few hours to be seen):</span>
            <code style={{ userSelect: "all", overflowWrap: "anywhere", background: "var(--surface-2)", padding: 8, borderRadius: 6 }}>{c.dns}</code>
          </> : <span className="soft">Your DNS record is being prepared — refresh in a few minutes.</span>)}
          {c.http && <>
            <span>Put a file at <code>http://{c.domain}{c.http.path}</code> containing exactly:</span>
            <code style={{ whiteSpace: "pre-wrap", userSelect: "all", background: "var(--surface-2)", padding: 8, borderRadius: 6 }}>{c.http.content}</code>
          </>}
        </div>
      )}
      {c.status === "issued" && (
        <div className="stack small" style={{ gap: 6 }}>
          <span>Valid {c.validFrom ? new Date(c.validFrom).toLocaleDateString("en-GB") : ""} – {c.validTill ? new Date(c.validTill).toLocaleDateString("en-GB") : ""}. Download the files for your server:</span>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <a className="btn sm" href={dl("crt")}>Certificate (.crt)</a><a className="btn sm" href={dl("ca")}>CA bundle</a><a className="btn sm" href={dl("key")}>Private key</a><a className="btn sm ghost" href={dl("pem")}>All in one (.pem)</a>
          </div>
          <span className="xs muted">Keep the private key secret. Need help installing it? <Link href="/contact">Contact us</Link>.</span>
        </div>
      )}
      {c.error && <span className="small" style={{ color: "var(--warn)" }}>{c.error}</span>}
    </div>
  );
}
