"use client";
import { useEffect, useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Toggle, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

const ngn = (k?: number | null) => (k === null || k === undefined ? "—" : "₦" + (Number(k) / 100).toLocaleString("en-NG", { maximumFractionDigits: 0 }));

// More extensions from the registrar's own price list. Adding prices them with the pricing policy, checks each one
// with the registrar and puts it on sale. Many new extensions are cheap for the first year and dear to renew: shown.
function MoreExtensions({ onAdded }: { onAdded: () => void }) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { toast } = useActions();
  const go = async (fn: () => Promise<void>) => { try { await fn(); } catch (e: any) { toast(e.message, true); } };
  const load = () => go(async () => { setLoading(true); try { setData(await api("GET", "/api/billing/extensions/catalog")); } finally { setLoading(false); } });
  const add = () => go(async () => {
    setLoading(true);
    try {
      const r = await api("POST", "/api/billing/extensions/add", { tlds: [...picked], sell: true });
      const on = r.results.filter((x: any) => x.onSale).map((x: any) => `.${x.tld}`);
      const off = r.results.filter((x: any) => x.ok && !x.onSale).map((x: any) => `.${x.tld}`);
      const bad = r.results.filter((x: any) => !x.ok).map((x: any) => `.${x.tld} (${x.reason})`);
      toast([on.length && `On sale: ${on.join(", ")}`, off.length && `Added but not on sale (registrar didn't confirm, press Verify): ${off.join(", ")}`, bad.length && `Not added: ${bad.join(", ")}`].filter(Boolean).join(" · "), !on.length);
      setPicked(new Set()); onAdded(); setData(await api("GET", "/api/billing/extensions/catalog"));
    } finally { setLoading(false); }
  });
  if (!data) return (
    <Card title="Add more extensions" note="See every extension your registrar sells (Dynadot has 500+), priced with your policy above, and put the ones you want on sale.">
      <button className="btn" disabled={loading} onClick={load}>{loading ? "Reading the registrar's price list…" : "Show extensions I can add"}</button>
    </Card>
  );
  const s = q.trim().toLowerCase().replace(/^\./, "");
  const items = (data.items as any[]).filter((i) => (s ? i.tld.includes(s) : all || i.recommended));
  const toggle = (t: string) => setPicked((p) => { const n = new Set(p); n.has(t) ? n.delete(t) : n.add(t); return n; });
  const cols = "28px 110px repeat(2, minmax(110px,1fr)) minmax(160px,2fr)";
  return (
    <Card flush title={`Add more extensions from ${data.provider}`} note={data.policy ? `Priced at ₦${data.policy.fx.toLocaleString()} per $1 + ${data.policy.markupPct}% margin. Customers see both the first-year and the renewal price.` : "Set the pricing policy above first."}>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", padding: "10px 16px" }}>
        <input className="input" style={{ width: 220 }} placeholder="Search, e.g. shop or .ng" value={q} onChange={(e) => setQ(e.target.value)} />
        {!s && <button className="btn sm" onClick={() => setAll(!all)}>{all ? "Show recommended only" : `Show all ${data.items.length}`}</button>}
        <span style={{ flex: 1 }} />
        <button className="btn primary" disabled={!picked.size || !data.policy || loading} onClick={add}>{loading ? "Adding and checking…" : `Add ${picked.size || ""} and put on sale`}</button>
      </div>
      <div className="thead" style={{ display: "grid", gridTemplateColumns: cols, gap: 12 }}><span></span><span>Extension</span><span>First year</span><span>Renews at</span><span>Notes</span></div>
      {items.length === 0 && <div className="trow"><span className="note">Nothing matches. Dynadot doesn't sell it, or it's already added above.</span></div>}
      {items.slice(0, 300).map((i) => (
        <label key={i.tld} className="trow collapse" style={{ gridTemplateColumns: cols, cursor: "pointer" }}>
          <input type="checkbox" checked={picked.has(i.tld)} onChange={() => toggle(i.tld)} aria-label={`Add .${i.tld}`} />
          <b className="mono">.{i.tld}</b>
          <span><span className="mono" style={{ fontWeight: 700 }}>{i.price ? ngn(i.price.register) : "—"}</span><span className="note" style={{ display: "block" }}>cost ${i.costUsd.register}</span></span>
          <span><span className="mono" style={{ fontWeight: 700, color: i.renewJump >= 3 ? C.warn : undefined }}>{i.price ? ngn(i.price.renew) : "—"}</span><span className="note" style={{ display: "block" }}>cost ${i.costUsd.renew}</span></span>
          <span className="small">
            {i.recommended && <span style={{ color: C.ok }}>Recommended. </span>}
            {i.renewJump >= 3 && <span style={{ color: C.warn }}>Cheap first year; renewal is {i.renewJump}× dearer. </span>}
            {i.restricted && <span style={{ color: C.bad }}>{i.restricted}. </span>}
            {!i.transfer && <span className="soft">No transfer in. </span>}
            {i.note && <span className="soft">{i.note}.</span>}
          </span>
        </label>
      ))}
      {items.length > 300 && <div className="trow"><span className="note">Showing 300 of {items.length}. Search to find others.</span></div>}
    </Card>
  );
}

// Developer products (Monitoring Pro, …): price and the on-sale switch. Off sale = not offered to new customers;
// anyone who already has the plan can still renew.
function DevProducts({ manage }: { manage: boolean }) {
  const { data, reload } = useApi<any[]>("/api/billing/dev-products");
  const { run, setModal, modalEl } = useActions();
  if (!data) return null;
  const save = (p: any, patch: any) => run(async () => { await api("PUT", `/api/billing/dev-products/${p.id}`, { price_monthly: p.price_monthly, price_annual: p.price_annual, on_sale: p.on_sale, ...patch }); reload(); }, "Saved");
  const edit = (p: any) => setModal({
    title: `Prices for ${p.name}`, cta: "Save prices",
    body: <>Prices in naira. Customers who already paid keep their current period; the new price applies to new orders and renewals.</>,
    fields: [
      { key: "m", label: `Monthly (now ${ngn(p.price_monthly)})`, placeholder: String(p.price_monthly / 100) },
      { key: "a", label: `Yearly (now ${ngn(p.price_annual)})`, placeholder: String(p.price_annual / 100) },
    ],
    run: async (v) => {
      const k = (s: string, cur: number) => (s ? Math.round(Number(s) * 100) : cur);
      await api("PUT", `/api/billing/dev-products/${p.id}`, { price_monthly: k(v.m, p.price_monthly), price_annual: k(v.a, p.price_annual), on_sale: p.on_sale });
      reload();
    },
  });
  return (
    <Card flush title="Developer products" note="Subscriptions for developers (royalmancloud.com/developers). Switch a product on when you're ready to sell it.">
      <div className="thead" style={{ display: "grid", gridTemplateColumns: "minmax(160px,2fr) repeat(2, minmax(100px,1fr)) 90px 110px 80px", gap: 12 }}><span>Product</span><span>Monthly</span><span>Yearly</span><span>Customers</span><span>On sale</span><span></span></div>
      {data.map((p) => (
        <div key={p.id} className="trow collapse" style={{ gridTemplateColumns: "minmax(160px,2fr) repeat(2, minmax(100px,1fr)) 90px 110px 80px" }}>
          <span><b>{p.name}</b><span className="note" style={{ display: "block" }}>{p.description}</span></span>
          {p.kind === "usage" ? <span className="note" style={{ gridColumn: "span 2", marginTop: 0 }}>Pay per use from the customer's wallet (domain prices above)</span> : <>
          <span className="mono" style={{ fontWeight: 700 }}>{ngn(p.price_monthly)}</span>
          <span className="mono" style={{ fontWeight: 700 }}>{ngn(p.price_annual)}</span></>}
          <span className="mono">{p.active_customers}</span>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}><Toggle on={p.on_sale} label={`${p.name} on sale`} disabled={!manage} onClick={() => save(p, { on_sale: !p.on_sale })} /><span className="note" style={{ marginTop: 0 }}>{p.on_sale ? "Yes" : "No"}</span></span>
          <span style={{ display: "flex", justifyContent: "flex-end" }}>{manage && p.kind !== "usage" && <button className="btn sm" onClick={() => edit(p)}>Edit</button>}</span>
        </div>
      ))}
      {modalEl}
    </Card>
  );
}

export default function Pricing() {
  const { data, error, reload } = useApi<any[]>("/api/billing/pricing");
  const { data: policy, reload: reloadPolicy } = useApi<any>("/api/billing/pricing/policy");
  const { data: ov } = useApi<any>("/api/billing/overview");
  const can = useCan();
  const { run, setModal, modalEl, toast } = useActions();
  const [fx, setFx] = useState("");
  const [markup, setMarkup] = useState("");
  useEffect(() => { if (policy) { setFx(String(policy.fx)); setMarkup(String(policy.markupPct)); } }, [policy]);
  if (!data) return <Loading error={error} />;
  const manage = can("billing.manage");
  const reg = ov?.registrar;

  const applyPolicy = () => run(async () => {
    const r = await api("POST", "/api/billing/pricing/policy", { fx: Number(fx), markupPct: Number(markup) });
    reload(); reloadPolicy();
    if (r.skipped.length) toast(`Applied to ${r.applied.length}; skipped ${r.skipped.map((s: any) => `.${s.tld}`).join(", ")}`);
    return r;
  }, "Prices recalculated from your registrar costs");

  const edit = (p: any) => setModal({
    title: `Prices for .${p.tld}`, cta: "Save prices",
    body: <>Manual prices (in naira). Retail must stay at least {p.min_markup_pct ?? 10}% above wholesale. A manual price is replaced the next time the pricing policy is applied.</>,
    fields: [
      { key: "rr", label: `Register (now ${ngn(p.retail_register)})`, placeholder: String((p.retail_register ?? 0) / 100) },
      { key: "rn", label: `Renew (now ${ngn(p.retail_renew)})`, placeholder: String((p.retail_renew ?? 0) / 100) },
      { key: "rt", label: `Transfer (now ${ngn(p.retail_transfer)})`, placeholder: String((p.retail_transfer ?? 0) / 100) },
    ],
    run: async (v) => {
      const k = (s: string, cur: number) => (s ? Math.round(Number(s) * 100) : Number(cur));
      await api("PUT", `/api/billing/pricing/${p.tld}`, {
        wholesale_register: Number(p.wholesale_register), wholesale_renew: Number(p.wholesale_renew), wholesale_transfer: Number(p.wholesale_transfer),
        retail_register: k(v.rr, p.retail_register), retail_renew: k(v.rn, p.retail_renew), retail_transfer: k(v.rt, p.retail_transfer),
        min_markup_pct: Number(p.min_markup_pct ?? 10), tax_pct: Number(p.tax_pct ?? 0),
      });
      toast(`.${p.tld} prices saved`); reload();
    },
  });
  const toggle = (p: any) => run(async () => { await api("PUT", `/api/billing/extensions/${p.tld}`, { enabled: !p.enabled }); reload(); }, p.enabled ? `.${p.tld} removed from sale` : `.${p.tld} on sale`);
  const verify = (p: any) => run(async () => { const r = await api("POST", `/api/billing/extensions/${p.tld}/verify`, {}); reload(); if (!r.ok) throw new Error(`.${p.tld}: registrar answered "${r.status}" — not offered on this account`); return r; }, `.${p.tld} verified with the registrar`);

  return (
    <div className="screen">
      <div className="grid g200">
        <div className="card"><div className="label">Registrar</div><div style={{ fontSize: 18, fontWeight: 700, marginTop: 8 }}>{reg?.provider === "resellerclub" ? "ResellerClub" : reg?.provider ?? "—"}</div><div className="note" style={{ color: reg?.mode === "live" ? C.ok : C.warn }}>{reg?.configured ? `${reg.mode} mode` : "not configured"}</div></div>
        <div className="card"><div className="label">Payments</div><div style={{ fontSize: 18, fontWeight: 700, marginTop: 8 }}>{ov?.payments?.provider ?? "—"}</div><div className="note" style={{ color: !ov?.payments?.provider ? C.dim : ov.payments.testMode ? C.warn : C.ok }}>{!ov?.payments?.provider ? "not connected — add your Korapay key" : ov.payments.testMode ? "test mode — no real money" : "live"}</div></div>
        <div className="card"><div className="label">Last price update</div><div style={{ fontSize: 18, fontWeight: 700, marginTop: 8 }}>{policy ? ago(policy.appliedAt) : "never"}</div><div className="note">{policy ? `by ${policy.by}` : "set a policy below"}</div></div>
      </div>

      <Card title="Pricing policy" note="Selling price = registrar cost × exchange rate × (1 + margin), rounded up to the nearest ₦100. Costs are read live from your registrar.">
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end", marginTop: 6 }}>
          <label className="field" style={{ width: 200 }}>Exchange rate (₦ per $1)<input className="input mono" inputMode="decimal" value={fx} onChange={(e) => setFx(e.target.value)} disabled={!manage} /></label>
          <label className="field" style={{ width: 160 }}>Margin above cost (%)<input className="input mono" inputMode="decimal" value={markup} onChange={(e) => setMarkup(e.target.value)} disabled={!manage} /></label>
          {manage && <button className="btn primary" style={{ height: 38 }} disabled={!(Number(fx) > 0) || markup === ""} onClick={applyPolicy}>Recalculate all prices</button>}
        </div>
        <div className="note" style={{ marginTop: 10 }}>Use the rate you actually pay when funding your registrar account (bank/card spread included). Changes apply to new orders; paid orders keep their price.</div>
      </Card>

      <Card flush title="Domain extensions" note="Only extensions verified with the registrar can go on sale in live mode.">
        <div className="thead" style={{ display: "grid", gridTemplateColumns: "90px repeat(3, minmax(110px,1fr)) 70px 110px 150px", gap: 12 }}><span>TLD</span><span>Register</span><span>Renew</span><span>Transfer</span><span>Margin</span><span>On sale</span><span></span></div>
        {data.map((p) => (
          <div key={p.tld} className="trow collapse" style={{ gridTemplateColumns: "90px repeat(3, minmax(110px,1fr)) 70px 110px 150px" }}>
            <span><b className="mono">.{p.tld}</b><span className="note" style={{ display: "block" }}>{p.verified_at ? `verified ${ago(p.verified_at)}` : "not verified"}</span></span>
            {(["register", "renew", "transfer"] as const).map((k) => (
              <span key={k}><span className="mono" style={{ fontWeight: 700 }}>{ngn(p[`retail_${k}`])}</span><span className="note" style={{ display: "block" }}>cost {ngn(p[`wholesale_${k}`])}</span></span>
            ))}
            <span className="mono small" style={{ color: p.marginPct === null ? C.dim : p.marginPct < 10 ? C.bad : C.ok }}>{p.marginPct === null ? "—" : `${p.marginPct}%`}</span>
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}><Toggle on={p.enabled} label={`.${p.tld} on sale`} disabled={!manage} onClick={() => toggle(p)} /><span className="note" style={{ marginTop: 0 }}>{p.enabled ? "Yes" : "No"}</span></span>
            <span style={{ display: "flex", gap: 5, justifyContent: "flex-end" }}>
              {manage && <button className="btn sm" onClick={() => verify(p)}>Verify</button>}
              {manage && p.retail_register !== null && <button className="btn sm" onClick={() => edit(p)}>Edit</button>}
            </span>
            {p.problems?.length > 0 && <span className="small" style={{ gridColumn: "1 / -1", color: C.warn }}>⚠ {p.problems.join(" · ")}</span>}
          </div>
        ))}
      </Card>
      {manage && <MoreExtensions onAdded={reload} />}
      <DevProducts manage={manage} />
      <div className="footnote">Margin shown is on the first-year price: (retail − cost) ÷ retail. Estimated profit is shown on the Business screen; realised profit needs your registrar invoices reconciled.</div>
      {modalEl}
    </div>
  );
}
