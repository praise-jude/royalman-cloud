"use client";
import { date, ngn } from "@/lib/api";
import { TestModeBanner, useCatalog } from "@/lib/catalog";

export default function Pricing() {
  const { data: cat, error } = useCatalog();
  return (
    <>
      <TestModeBanner cat={cat} />
      <div className="wrap section stack" style={{ gap: 20 }}>
        <div><h1 style={{ fontSize: 36 }}>Domain pricing</h1><p className="soft" style={{ marginTop: 8 }}>Per year, in Nigerian naira. Every extension listed here is checked with our registrar before it goes on sale.</p></div>
        {error && <div className="banner warn">{error}</div>}
        <div className="card flush tscroll">
          <table className="t">
            <thead><tr><th>Domain</th><th>1st year</th><th>Renewal / yr</th><th>Transfer</th><th className="hide-sm">Years</th></tr></thead>
            <tbody>
              {cat?.tlds.map((t) => (
                <tr key={t.tld}>
                  <td><b className="mono">.{t.tld}</b>{t.requirements && <div className="muted xs">{t.requirements}</div>}</td>
                  <td>
                    <span className="price">{ngn(t.promo ?? t.register)}</span>
                    {t.promo && <><span className="muted xs" style={{ textDecoration: "line-through", marginLeft: 6 }}>{ngn(t.register)}</span><div className="xs" style={{ color: "var(--warn)" }}>Promo until {date(t.promoEndsAt)} · first year only</div></>}
                  </td>
                  <td className="price">{ngn(t.renew)}</td>
                  <td className="price">{t.transfer_supported ? ngn(t.transfer) : "—"}</td>
                  <td className="small muted hide-sm">{t.years[0]}–{t.years[1]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">Multi-year registrations: first year at the register price, each extra year at the renewal price. Transfers include one extra year. Prices can change when our registrar changes its costs; the price you see at checkout is the price you pay.</p>
      </div>
    </>
  );
}
