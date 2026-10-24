"use client";
import { useEffect, useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Toggle, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

const ngn = (k?: number | null) => (k === null || k === undefined ? "—" : "₦" + (Number(k) / 100).toLocaleString("en-NG", { maximumFractionDigits: 0 }));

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
        <div className="card"><div className="label">Payments</div><div style={{ fontSize: 18, fontWeight: 700, marginTop: 8 }}>{ov?.payments?.provider ?? "—"}</div><div className="note" style={{ color: !ov?.payments?.provider ? C.dim : ov.payments.testMode ? C.warn : C.ok }}>{!ov?.payments?.provider ? "not connected — add your Paystack key" : ov.payments.testMode ? "test mode — no real money" : "live"}</div></div>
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
      <div className="footnote">Margin shown is on the first-year price: (retail − cost) ÷ retail. Estimated profit is shown on the Business screen; realised profit needs your registrar invoices reconciled.</div>
      {modalEl}
    </div>
  );
}
