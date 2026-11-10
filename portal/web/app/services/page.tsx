"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ngn } from "@/lib/api";
import { cart, useCart } from "@/lib/cart";
import { useToast } from "@/components/site";
import { type ServicePackage, useServices } from "@/lib/services";

// Done-for-you services: the customer picks a package, tells us about the business, pays with the rest of the cart,
// and our team does the work. Progress shows under My account → Services.
function OrderForm({ pkg, onDone }: { pkg: ServicePackage; onDone: () => void }) {
  const items = useCart();
  const toast = useToast();
  const [owned, setOwned] = useState<string[]>([]);
  const inCart = items.filter((i) => i.kind === "domain_register" || i.kind === "domain_transfer").map((i) => i.domain!);
  const [f, setF] = useState({ domain: inCart[0] ?? "", business: "", whatsapp: "", notes: "" });
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<any[]>("GET", "/api/account/domains").then((d) => setOwned(d.map((x) => x.name))).catch(() => {}); }, []);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const choices = Array.from(new Set([...inCart, ...owned]));

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const domain = f.domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
    if (pkg.needs_domain && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) { setErr("Enter the domain this is for, e.g. mybusiness.com — or search for one first."); return; }
    if (f.business.trim().length < 2) { setErr("Tell us your business name."); return; }
    if (!/^\+?[\d\s()-]{7,20}$/.test(f.whatsapp.trim())) { setErr("Enter a WhatsApp or phone number we can reach you on."); return; }
    cart.add({ kind: "service", packageId: pkg.id, domain: domain || undefined, details: { business: f.business.trim(), whatsapp: f.whatsapp.trim(), notes: f.notes.trim() || undefined }, label: `${pkg.name}${domain ? ` · ${domain}` : ""}` });
    toast("Added to cart");
    onDone();
  };

  return (
    <form className="stack" style={{ gap: 12, borderTop: "1px solid var(--border)", paddingTop: 14 }} onSubmit={add}>
      {pkg.needs_domain && (
        <label className="field">Domain this is for
          <input className="input" list={`domains-${pkg.id}`} value={f.domain} onChange={set("domain")} placeholder="mybusiness.com" autoComplete="off" />
          <datalist id={`domains-${pkg.id}`}>{choices.map((d) => <option key={d} value={d} />)}</datalist>
          <span className="hint">A domain in your cart, one you have with us, or one you own elsewhere. No domain yet? <Link href="/domains">Find one first</Link>.</span>
        </label>
      )}
      <label className="field">Business name<input className="input" value={f.business} onChange={set("business")} maxLength={120} /></label>
      <label className="field">WhatsApp number<input className="input" type="tel" value={f.whatsapp} onChange={set("whatsapp")} placeholder="+234 803 000 0000" /></label>
      <label className="field">What do you want? <span className="hint">optional — services, colours, mailboxes you need, anything we should know</span>
        <textarea className="input" style={{ minHeight: 90 }} value={f.notes} onChange={set("notes")} maxLength={2000} />
      </label>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="row"><button className="btn primary">Add to cart</button><button type="button" className="btn ghost" onClick={onDone}>Cancel</button></div>
    </form>
  );
}

export default function Services() {
  const { data, error } = useServices();
  const [open, setOpen] = useState<string | null>(null);
  const packages = data?.packages ?? [];
  return (
    <div className="wrap section stack" style={{ gap: 24 }}>
      <div className="stack" style={{ gap: 8, maxWidth: 760 }}>
        <h1 style={{ fontSize: 36 }}>Get your business online — we do it for you</h1>
        <p className="soft">Business email, a website, and a Google Maps listing, set up by our team on your own domain. Pay once with Korapay, send us your details, and we'll keep you updated on WhatsApp and in your account.</p>
      </div>
      {error && <div className="banner warn">{error}</div>}
      {data && packages.length === 0 && (
        <div className="banner"><b>Our done-for-you services launch soon.</b> Want a website or business email now? <Link href="/contact?topic=sales">Tell us what you need</Link> and we'll get back to you.</div>
      )}
      <div className="grid g3">
        {packages.map((p, i) => (
          <div key={p.id} className={`card stack ${i === 0 && packages.length > 2 ? "hl" : ""}`} style={{ gap: 12 }}>
            <div className="row between" style={{ alignItems: "flex-start" }}><h3>{p.name}</h3>{i === 0 && packages.length > 2 && <span className="tag gold">Best value</span>}</div>
            <p className="soft small" style={{ margin: 0 }}>{p.tagline}</p>
            <div><span className="price" style={{ fontSize: 28 }}>{ngn(p.price)}</span><span className="muted small"> {p.billing === "yearly" ? "/ year" : "one-off"}</span></div>
            <p className="small" style={{ margin: 0 }}>{p.description}</p>
            <ul className="small soft" style={{ margin: 0, paddingLeft: 18 }}>{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
            <p className="muted xs" style={{ margin: 0 }}>Usually ready in {p.delivery_days} working day{p.delivery_days > 1 ? "s" : ""} after we have your details.{p.needs_domain ? " Needs a domain." : ""}</p>
            {open === p.id ? <OrderForm pkg={p} onDone={() => setOpen(null)} /> : <button className="btn primary" onClick={() => setOpen(p.id)}>Choose</button>}
          </div>
        ))}
      </div>

      {packages.length > 0 && (
        <div className="card stack" style={{ gap: 8 }}>
          <h3>How it works</h3>
          <ol className="small soft" style={{ margin: 0, paddingLeft: 18 }}>
            <li>Choose a service and tell us about your business. Add a domain from our shop to the same order if you don't have one.</li>
            <li>Pay securely with Korapay (card or bank transfer).</li>
            <li>We message you on WhatsApp for anything we need, such as your logo, photos or prices.</li>
            <li>Follow progress under <Link href="/account/services">My account → Services</Link>. We email you when it's ready.</li>
          </ol>
        </div>
      )}

      {data && data.partners.length > 0 && (
        <div className="stack" style={{ gap: 12 }}>
          <h2 style={{ fontSize: 24 }}>Recommended tools</h2>
          <p className="muted small" style={{ margin: 0 }}>Services we use and trust. Some links are partner links, which means we may earn a small commission at no extra cost to you.</p>
          <div className="grid g3">
            {data.partners.map((x) => (
              <a key={x.url} className="card stack" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href={x.url} target="_blank" rel="noopener noreferrer sponsored">
                <b>{x.name} ↗</b>{x.note && <span className="soft small">{x.note}</span>}
              </a>
            ))}
          </div>
        </div>
      )}
      <p className="muted small">Questions first? Use the Help chat in your account or <Link href="/contact?topic=sales">contact us</Link>. See our <Link href="/legal/refunds">refund policy</Link>.</p>
    </div>
  );
}
