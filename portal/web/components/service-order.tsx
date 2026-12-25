"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { cart, useCart } from "@/lib/cart";
import { useToast } from "@/components/site";
import { type ServicePackage } from "@/lib/services";

// Order form for a done-for-you package (services page and SSL page): the customer tells us about the business,
// the item goes in the cart, and it is paid with the rest of the order. SSL certificates also ask for the CAC
// number and registered address (OV/EV) and an optional CSR.
export function ServiceOrderForm({ pkg, onDone, defaultDomain, onCancel }: { pkg: ServicePackage; onDone: () => void; defaultDomain?: string; onCancel?: () => void }) {
  const items = useCart();
  const toast = useToast();
  const ssl = pkg.category === "ssl";
  const business = pkg.id === "ssl-ov" || pkg.id === "ssl-ev";
  const rivals = pkg.id === "competitor-report";
  const [owned, setOwned] = useState<string[]>([]);
  const inCart = items.filter((i) => i.kind === "domain_register" || i.kind === "domain_transfer").map((i) => i.domain!);
  const [f, setF] = useState({ domain: defaultDomain ?? inCart[0] ?? "", business: "", whatsapp: "", notes: "", cac: "", address: "", csr: "", competitors: "" });
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<any[]>("GET", "/api/account/domains").then((d) => setOwned(d.map((x) => x.name))).catch(() => {}); }, []);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const choices = Array.from(new Set([...inCart, ...owned]));

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const domain = f.domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/^\*\./, "").replace(/\/.*$/, "");
    if (pkg.needs_domain && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) { setErr("Enter the domain this is for, e.g. mybusiness.com — or search for one first."); return; }
    if (f.business.trim().length < 2) { setErr(business ? "Enter the company's registered name, exactly as on the CAC certificate." : "Tell us your business name."); return; }
    if (!/^\+?[\d\s()-]{7,20}$/.test(f.whatsapp.trim())) { setErr("Enter a WhatsApp or phone number we can reach you on."); return; }
    if (business && (f.cac.trim().length < 3 || f.address.trim().length < 8)) { setErr("Enter the CAC registration number and the registered address — the certificate authority checks them."); return; }
    if (f.csr.trim() && !/^-----BEGIN (NEW )?CERTIFICATE REQUEST-----/.test(f.csr.trim())) { setErr("The CSR should start with -----BEGIN CERTIFICATE REQUEST----- (or leave it empty)."); return; }
    const competitors = f.competitors.split(/[\s,]+/).map((c) => c.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "")).filter(Boolean);
    if (rivals && (!competitors.length || competitors.length > 3 || competitors.some((c) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(c)))) { setErr("Enter 1 to 3 competitors' websites, like theirbusiness.com, one per line."); return; }
    const details = { business: f.business.trim(), ...(rivals ? { competitors } : {}), whatsapp: f.whatsapp.trim(), notes: f.notes.trim() || undefined,
      ...(ssl && f.cac.trim() ? { cac: f.cac.trim() } : {}), ...(ssl && f.address.trim() ? { address: f.address.trim() } : {}), ...(ssl && f.csr.trim() ? { csr: f.csr.trim() } : {}) };
    cart.add({ kind: "service", packageId: pkg.id, domain: domain || undefined, details, label: `${pkg.name}${domain ? ` · ${domain}` : ""}` });
    toast("Added to cart");
    onDone();
  };

  return (
    <form className="stack" style={{ gap: 12, borderTop: "1px solid var(--border)", paddingTop: 14 }} onSubmit={add}>
      {pkg.needs_domain && (
        <label className="field">{ssl ? "Domain to secure" : "Domain this is for"}
          <input className="input" list={`domains-${pkg.id}`} value={f.domain} onChange={set("domain")} placeholder="mybusiness.com" autoComplete="off" />
          <datalist id={`domains-${pkg.id}`}>{choices.map((d) => <option key={d} value={d} />)}</datalist>
          <span className="hint">{ssl ? "The main domain (www is included; a wildcard covers every subdomain)." : <>A domain in your cart, one you have with us, or one you own elsewhere. No domain yet? <Link href="/domains">Find one first</Link>.</>}</span>
        </label>
      )}
      <label className="field">{business ? "Registered company name (as on the CAC certificate)" : "Business name"}<input className="input" value={f.business} onChange={set("business")} maxLength={120} /></label>
      {business && <>
        <label className="field">CAC registration number<input className="input" value={f.cac} onChange={set("cac")} maxLength={40} placeholder="RC 1234567 or BN 1234567" /></label>
        <label className="field">Registered business address<textarea className="input" style={{ minHeight: 70 }} value={f.address} onChange={set("address")} maxLength={300} /></label>
      </>}
      {rivals && (
        <label className="field">Competitors&apos; websites <span className="hint">1 to 3, one per line</span>
          <textarea className="input" style={{ minHeight: 80 }} value={f.competitors} onChange={set("competitors")} placeholder={"theirbusiness.com\nanotherone.com.ng"} />
        </label>
      )}
      <label className="field">WhatsApp number<input className="input" type="tel" value={f.whatsapp} onChange={set("whatsapp")} placeholder="+234 803 000 0000" /></label>
      {ssl && (
        <label className="field">CSR <span className="hint">optional — paste it if you generated one on your server; otherwise we create the key and CSR for you</span>
          <textarea className="input" style={{ minHeight: 80, fontFamily: "monospace", fontSize: 12 }} value={f.csr} onChange={set("csr")} placeholder="-----BEGIN CERTIFICATE REQUEST-----" />
        </label>
      )}
      <label className="field">{ssl ? "Anything else?" : "What do you want?"} <span className="hint">optional{ssl ? " — e.g. the server or host where it will be installed" : " — services, colours, mailboxes you need, anything we should know"}</span>
        <textarea className="input" style={{ minHeight: 90 }} value={f.notes} onChange={set("notes")} maxLength={2000} />
      </label>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="row"><button className="btn primary">Add to cart</button><button type="button" className="btn ghost" onClick={onCancel ?? onDone}>Cancel</button></div>
    </form>
  );
}
