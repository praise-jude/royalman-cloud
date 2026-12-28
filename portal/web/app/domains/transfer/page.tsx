"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ngn } from "@/lib/api";
import { cart } from "@/lib/cart";
import { useCatalog } from "@/lib/catalog";
import { useToast } from "@/components/site";

function Transfer() {
  const [domain, setDomain] = useState(useSearchParams().get("domain") ?? "");
  const [code, setCode] = useState("");
  const { data: cat } = useCatalog();
  const toast = useToast();
  const tld = cat?.tlds.find((t) => domain.toLowerCase().endsWith("." + t.tld) && t.transfer_supported);
  return (
    <div className="wrap section" style={{ maxWidth: 680 }}>
      <h1 style={{ fontSize: 34 }}>Transfer a domain to Royalman Cloud</h1>
      <ol className="soft" style={{ margin: "16px 0 24px", paddingLeft: 20 }}>
        <li>At your current registrar, unlock the domain and request the transfer (EPP/auth) code.</li>
        <li>Make sure the domain is more than 60 days old and not expiring in the next 7 days.</li>
        <li>Enter both below. A transfer adds one year to the expiry date and usually completes in 5–7 days.</li>
      </ol>
      <div className="card stack">
        <label className="field">Domain<input className="input" value={domain} onChange={(e) => setDomain(e.target.value.trim().toLowerCase())} placeholder="mybusiness.com" /></label>
        <label className="field">Transfer (EPP) code<input className="input mono" value={code} onChange={(e) => setCode(e.target.value.trim())} autoComplete="off" /></label>
        {domain.includes(".") && !tld && <div className="err">We can't accept transfers for this extension yet.</div>}
        {tld && <div className="small">Transfer price: <b className="price">{ngn(tld.transfer)}</b> (includes 1 year)</div>}
        <button className="btn primary" disabled={!tld || code.length < 4} onClick={() => { cart.add({ kind: "domain_transfer", domain, authCode: code, label: `Transfer ${domain}` }); toast("Added to cart"); }}>Add transfer to cart</button>
        <p className="muted xs">Your code is sent to our server encrypted and only used to request this transfer. <Link href="/kb#transfer">Transfer FAQ</Link></p>
      </div>
    </div>
  );
}
// What shows while the form starts (and what search engines read first).
function TransferIntro() {
  return (
    <div className="wrap section" style={{ maxWidth: 680 }}>
      <h1 style={{ fontSize: 34 }}>Transfer a domain to Royalman Cloud</h1>
      <ol className="soft" style={{ margin: "16px 0 24px", paddingLeft: 20 }}>
        <li>At your current registrar, unlock the domain and request the transfer (EPP/auth) code.</li>
        <li>Make sure the domain is more than 60 days old and not expiring in the next 7 days.</li>
        <li>Enter both below. A transfer adds one year to the expiry date and usually completes in 5–7 days.</li>
      </ol>
      <p className="muted">Loading the transfer form…</p>
    </div>
  );
}
export default function Page() { return <Suspense fallback={<TransferIntro />}><Transfer /></Suspense>; }
