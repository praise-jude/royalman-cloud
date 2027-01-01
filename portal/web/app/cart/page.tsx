"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, getMe, ngn } from "@/lib/api";
import { cart, syncCart, useCart } from "@/lib/cart";
import { TestModeBanner, useCatalog } from "@/lib/catalog";
import { ContactForm } from "@/components/contact-form";
import { useServices } from "@/lib/services";

export default function Cart() {
  const items = useCart();
  const { data: cat } = useCatalog();
  const { data: svc } = useServices();
  const [me, setMe] = useState<any | null | undefined>(undefined);
  const [ov, setOv] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Discount code: typed here, or carried from an ad link like royalmancloud.com/numbers?code=FIRST10.
  const [code, setCode] = useState("");
  const [promo, setPromo] = useState<{ code: string; percent: number; maxOff?: number | null } | null>(null);
  const [codeErr, setCodeErr] = useState<string | null>(null);
  // A client of an agency pays the agency's price (our price + its service fee), shown before checkout.
  const [agency, setAgency] = useState<{ name: string; markupPct: number } | null>(null);
  useEffect(() => { if (me) api("GET", "/api/account/my-agency").then((a: any) => setAgency(a?.slug ? a : null)).catch(() => {}); }, [me]);
  // Wallet balance (kobo): when it covers the order, the customer can pay from it instead of Korapay.
  const [wallet, setWallet] = useState<number | null>(null);
  useEffect(() => { if (me) api<{ balance: number }>("GET", "/api/account/wallet").then((w) => setWallet(Number(w.balance))).catch(() => setWallet(null)); }, [me]);
  useEffect(() => { try { const c = localStorage.getItem("rc_discount"); if (c) setCode(c); } catch { /* none */ } }, []);
  const applyCode = async (c = code) => {
    setCodeErr(null);
    if (!c.trim()) { setPromo(null); try { localStorage.removeItem("rc_discount"); } catch { /* none */ } return; }
    try { const d = await api<{ code: string; percent: number; maxOff?: number | null }>("POST", "/api/account/discount", { code: c }); setPromo(d); setCode(d.code); try { localStorage.setItem("rc_discount", d.code); } catch { /* none */ } }
    catch (x: any) { setPromo(null); setCodeErr(x.message); }
  };
  useEffect(() => { if (me && code && !promo && !codeErr) void applyCode(code); }, [me, code]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadMe = () => getMe().then((c) => { setMe(c); return c ? api("GET", "/api/account/overview").then(setOv) : null; }).catch(() => setMe(null));
  useEffect(() => { loadMe(); }, []);

  // Display estimate only — the server recomputes all prices when the order is created.
  const priced = useMemo(() => items.map((i) => {
    const t = i.domain && i.kind !== "service" ? cat?.tlds.find((x) => i.domain!.endsWith("." + x.tld)) : null;
    const pkg = i.kind === "service" ? svc?.packages.find((x) => x.id === i.packageId) : null;
    const p = i.planId ? cat?.plans.find((x) => x.id === i.planId) : null;
    const years = i.years ?? 1;
    const amount = i.kind === "domain_register" && t ? (t.promo ?? t.register) + t.renew * (years - 1) : i.kind === "domain_transfer" && t ? t.transfer : (i.kind === "site_pro" || i.kind === "dev_plan" || i.kind === "wallet_topup" || i.kind === "vps" || i.kind === "number" || i.kind === "result_pins") ? i.price ?? null : pkg ? pkg.price : p ? (i.cycle === "annual" ? p.price_annual : p.price_monthly) : null;
    return { ...i, t, pkg, amount };
  }), [items, cat, svc]);
  const gross = priced.reduce((s, i) => s + (i.amount ?? 0), 0);
  const off = promo ? Math.min(promo.maxOff ?? Infinity, priced.reduce((s, i) => s + (i.kind === "wallet_topup" ? 0 : Math.round((i.amount ?? 0) * promo.percent / 100)), 0)) : 0;
  const total = gross - off;
  // Signed in: bring back a cart saved with the account, and keep the saved one up to date with this total.
  useEffect(() => { if (me) void cart.restore(); }, [me]);
  useEffect(() => { if (me && items.length) syncCart(total); }, [me, total, items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const needsContact = items.some((i) => i.kind.startsWith("domain_")) && ov && !ov.hasContact;

  const canWallet = wallet !== null && total > 0 && wallet >= total && !items.some((i) => i.kind === "wallet_topup");
  const checkout = async (method: "korapay" | "wallet" = "korapay") => {
    if (cat?.preLaunch) { setErr("Ordering opens soon — we are not taking payments yet."); return; }
    setBusy(true); setErr(null);
    try {
      // Same key for retries of the same cart, so a double click or refresh can't create two orders.
      const sig = JSON.stringify([promo?.code ?? null, items.map(({ label, ...rest }) => rest)]);
      let key = sessionStorage.getItem("rc_checkout_key");
      if (!key || sessionStorage.getItem("rc_checkout_sig") !== sig) { key = crypto.randomUUID(); sessionStorage.setItem("rc_checkout_key", key); sessionStorage.setItem("rc_checkout_sig", sig); }
      const order = await api("POST", "/api/account/orders", { idempotencyKey: key, ...(promo ? { discountCode: promo.code } : {}), items: items.map(({ label, ...rest }) => rest) });
      cart.clear(); sessionStorage.removeItem("rc_checkout_key"); try { localStorage.removeItem("rc_discount"); } catch { /* none */ }
      // The owner's account: the order is already confirmed at no charge.
      if (order.invoice?.status === "paid") { window.location.href = `/account/orders/${order.id}?paid=owner`; return; }
      if (method === "wallet") {
        // Paid from the wallet: straight to the order. If the wallet can't cover the final total (agency fee, tax), the
        // order page explains and still offers Korapay — the order is already placed, so nothing is lost.
        try { await api("POST", `/api/account/invoices/${order.invoice.id}/pay-wallet`, {}); window.location.href = `/account/orders/${order.id}?paid=wallet`; }
        catch (x: any) { window.location.href = `/account/orders/${order.id}?walletError=${encodeURIComponent(x.message)}`; }
        return;
      }
      const pay = await api("POST", `/api/account/invoices/${order.invoice.id}/pay`, {});
      window.location.href = pay.authorizationUrl;
    } catch (x: any) {
      setErr(x.body?.code === "contact_required" ? "Please add your registrant details below first." : x.message);
      setBusy(false);
    }
  };

  return (
    <>
      <TestModeBanner cat={cat} />
      {agency && agency.markupPct > 0 && <div className="banner">You're ordering through <b>{agency.name}</b>. Their service fee of {agency.markupPct}% is added to each item at checkout (wallet top-ups excluded) — the order total shows the exact amount.</div>}
      <div className="wrap section stack" style={{ gap: 20, maxWidth: 900 }}>
        <h1 style={{ fontSize: 34 }}>Your cart</h1>
        {items.length === 0 ? <div className="card stack"><p className="soft">Your cart is empty.</p><div><Link href="/domains" className="btn primary">Search domains</Link></div></div> : <>
          <div className="card flush">
            {priced.map((i, idx) => (
              <div key={idx} className="result">
                <span className="name">{i.label}<span className="muted xs" style={{ display: "block", fontWeight: 400 }}>{i.kind === "domain_register" ? "Domain registration" : i.kind === "domain_transfer" ? "Domain transfer (+1 year)" : i.kind === "hosting" ? `Hosting · ${i.cycle}` : i.kind === "site_pro" ? `Website Pro · ${i.cycle === "annual" ? "yearly" : "monthly"}` : i.kind === "result_pins" ? "Result-checker PIN cards" : i.kind === "number" ? (i.renewOf ? "Number renewal" : "Virtual phone number · receives texts") : i.kind === "vps" ? (i.renewOf ? "Server renewal" : "Cloud VPS · Linux") : i.kind === "wallet_topup" ? "Wallet top-up" : i.kind === "dev_plan" ? `Developer plan · ${i.cycle === "annual" ? "yearly" : "monthly"}` : i.kind === "service" ? (i.renewOf ? (i.pkg?.billing === "monthly" ? "Service renewal · 1 month" : i.pkg?.billing === "yearly" ? "Service renewal · 1 year" : "Service renewal") : i.pkg?.billing === "yearly" ? "Done-for-you service · yearly" : i.pkg?.billing === "monthly" ? "Done-for-you service · monthly" : "Done-for-you service") : "Renewal"}</span></span>
                {i.kind === "domain_register" && i.t && (
                  <select className="input" style={{ width: 120, height: 36 }} value={i.years ?? 1} onChange={(e) => cart.update(idx, { years: Number(e.target.value) })} aria-label={`Years for ${i.domain}`}>
                    {Array.from({ length: i.t.years[1] - i.t.years[0] + 1 }, (_, k) => k + i.t!.years[0]).map((y) => <option key={y} value={y}>{y} year{y > 1 ? "s" : ""}</option>)}
                  </select>
                )}
                <span style={{ minWidth: 120, textAlign: "right" }}>
                  <span className="price">{ngn(i.amount)}</span>
                  {i.t && i.kind === "domain_register" && <span className="muted xs" style={{ display: "block" }}>then {ngn(i.t.renew)}/yr</span>}
                </span>
                <button className="btn sm ghost danger" onClick={() => cart.remove(idx)} aria-label={`Remove ${i.label}`}>Remove</button>
              </div>
            ))}
            {promo && off > 0 && <div className="result"><span className="name">Discount <span className="tag ok">{promo.code} · {promo.percent}% off{promo.maxOff ? `, up to ${ngn(promo.maxOff)}` : ""}</span></span><span className="price" style={{ color: "var(--ok)" }}>−{ngn(off)}</span></div>}
            <div className="result" style={{ background: "var(--surface-2)" }}><span className="name">Estimated total</span><span className="price" style={{ fontSize: 20 }}>{ngn(total)}</span></div>
          </div>
          {me && (
            <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input className="input" style={{ width: 200 }} placeholder="Discount code" value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); setCodeErr(null); }} aria-label="Discount code" />
              <button className="btn sm" onClick={() => applyCode()}>{promo ? "Update" : "Apply"}</button>
              {promo && <button className="btn sm ghost" onClick={() => { setCode(""); void applyCode(""); }}>Remove</button>}
              {codeErr && <span className="small" style={{ color: "var(--bad)" }}>{codeErr}</span>}
            </div>
          )}
          <p className="muted xs">Final price and any tax are calculated on our server when you check out. Domains are checked for availability again before payment.</p>
          {!!svc?.packages.length && items.some((i) => i.kind === "domain_register") && !items.some((i) => i.kind === "service") && (
            <div className="banner">Want us to set up <b>business email</b> or a <b>website</b> on your new domain? <Link href="/services">See done-for-you services</Link> and add one to this order.</div>
          )}

          {me === null && <div className="card row between"><span>Sign in or create an account to check out.</span><span className="row"><Link href="/login?next=/cart" className="btn">Sign in</Link><Link href="/register?next=/cart" className="btn primary">Create account</Link></span></div>}
          {me && needsContact && <div className="card stack"><h3>Registrant details</h3><ContactForm defaults={{ name: me.name, email: me.email, phone: me.phone }} onSaved={loadMe} /></div>}
          {me?.ownerFree && <div className="banner">Owner account: everything in this cart is free and set up straight away (wallet top-ups still cost money).</div>}
          {me && !me.emailVerified && <div className="banner warn">Confirm your email address (check your inbox) before checking out.</div>}
          {err && <div className="err" role="alert">{err}</div>}
          {me && <div className="row" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
            {me.ownerFree && !items.some((i) => i.kind === "wallet_topup") ? (
              <button className="btn primary" style={{ height: 48, padding: "0 28px" }} disabled={busy || needsContact || !me.emailVerified} onClick={() => checkout("korapay")}>{busy ? "Creating order…" : "Get it free (owner account)"}</button>
            ) : <>
            {canWallet && <button className="btn" style={{ height: 48, padding: "0 28px" }} disabled={busy || needsContact || !me.emailVerified} onClick={() => checkout("wallet")}>{busy ? "Creating order…" : `Pay from wallet (balance ${ngn(wallet!)})`}</button>}
            <button className="btn primary" style={{ height: 48, padding: "0 28px" }} disabled={busy || needsContact || !me.emailVerified} onClick={() => checkout("korapay")}>{busy ? "Creating order…" : "Place order & pay with Korapay"}</button>
            </>}
          </div>}
        </>}
      </div>
    </>
  );
}
