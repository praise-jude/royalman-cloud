"use client";
// Discount codes for ads and promotions: create, switch off, and see how many paid orders each brought.
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { C, Card, Loading, Toggle, useToast } from "@/components/ui";

type Code = { code: string; percent: number; firstOrderOnly: boolean; maxUses: number | null; uses: number; expiresAt: string | null; active: boolean; note: string | null; paidOrders: number; givenKobo: number; revenueKobo: number };
const naira = (kobo: number) => "₦" + (kobo / 100).toLocaleString("en-NG");
const PAGES: [string, string][] = [["numbers", "US & Canada numbers"], ["domains", "Domains"], ["hosting", "Hosting"], ["vps", "Cloud VPS"], ["templates", "Website templates"], ["cac-registration", "CAC registration"], ["", "Home page"]];

export default function Discounts() {
  const toast = useToast();
  const { data, error, reload } = useApi<{ codes: Code[] }>("/api/discounts");
  const [f, setF] = useState({ code: "FIRST10", percent: "10", maxUses: "", days: "30", firstOrderOnly: true, note: "" });
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState("numbers");
  const copy = async (code: string) => {
    const url = `https://royalmancloud.com/${page}?code=${code}`;
    try { await navigator.clipboard.writeText(url); toast(`Copied: ${url}`); } catch { prompt("Copy this link:", url); }
  };
  if (!data) return <Loading error={error} />;
  const create = async () => {
    setBusy(true);
    try {
      await api("POST", "/api/discounts", { code: f.code, percent: Number(f.percent), maxUses: f.maxUses ? Number(f.maxUses) : null, days: f.days ? Number(f.days) : null, firstOrderOnly: f.firstOrderOnly, note: f.note });
      toast(`${f.code.toUpperCase()} created`); setF({ ...f, code: "", note: "" }); reload();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  const flip = async (c: Code) => {
    try { await api("POST", `/api/discounts/${c.code}/active`, { active: !c.active }); reload(); } catch (e: any) { toast(e.message, true); }
  };
  const input = (k: keyof typeof f, ph: string, w = 120) => <input className="input" style={{ width: w }} placeholder={ph} value={String(f[k])} onChange={(e) => setF({ ...f, [k]: k === "code" ? e.target.value.toUpperCase() : e.target.value })} />;
  return (
    <div className="screen">
      <Card title="New code" note="Customers type it in the cart, or use a link like royalmancloud.com/numbers?code=FIRST10 in your ads. Never takes a price below our cost, and never applies to wallet top-ups.">
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {input("code", "Code, e.g. FIRST10", 160)}
          {input("percent", "% off", 80)}<span className="note">% off</span>
          {input("days", "Days valid", 90)}<span className="note">days (empty = no end)</span>
          {input("maxUses", "Max uses", 90)}<span className="note">uses (empty = unlimited)</span>
          <label className="row note" style={{ gap: 6 }}><input type="checkbox" checked={f.firstOrderOnly} onChange={(e) => setF({ ...f, firstOrderOnly: e.target.checked })} /> First order only</label>
          {input("note", "Note, e.g. Facebook ad Nov", 200)}
          <button className="btn sm primary" disabled={busy || !f.code} onClick={create}>Create code</button>
        </div>
      </Card>
      <Card flush title="Your codes" action={<label className="row note" style={{ gap: 6 }}>Ad link to <select className="input" style={{ height: 30 }} value={page} onChange={(e) => setPage(e.target.value)}>{PAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>}>
        {!data.codes.length ? <div className="empty">No codes yet.</div> : (
          <table className="table" style={{ width: "100%", fontSize: 12.5 }}>
            <thead><tr><th style={{ textAlign: "left" }}>Code</th><th>Off</th><th>Rules</th><th>Used</th><th>Paid orders</th><th>Revenue</th><th>Given away</th><th>Ad link</th><th>On</th></tr></thead>
            <tbody>{data.codes.map((c) => {
              const expired = c.expiresAt && new Date(c.expiresAt) < new Date();
              return (
                <tr key={c.code} style={{ opacity: c.active && !expired ? 1 : 0.5 }}>
                  <td><b className="mono">{c.code}</b>{c.note && <div className="note">{c.note}</div>}</td>
                  <td className="mono" style={{ textAlign: "center" }}>{c.percent}%</td>
                  <td className="note">{c.firstOrderOnly ? "first order" : "any order"}{c.expiresAt ? ` · ${expired ? "expired" : "until"} ${new Date(c.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}</td>
                  <td className="mono" style={{ textAlign: "center" }}>{c.uses}{c.maxUses ? ` / ${c.maxUses}` : ""}</td>
                  <td className="mono" style={{ textAlign: "center", color: c.paidOrders ? C.ok : undefined }}>{c.paidOrders}</td>
                  <td className="mono" style={{ textAlign: "right" }}>{naira(c.revenueKobo)}</td>
                  <td className="mono" style={{ textAlign: "right" }}>{naira(c.givenKobo)}</td>
                  <td style={{ textAlign: "center" }}><button className="btn sm" onClick={() => copy(c.code)}>Copy link</button></td>
                  <td style={{ textAlign: "center" }}><Toggle on={c.active} onClick={() => flip(c)} label={`${c.code} on`} /></td>
                </tr>
              );
            })}</tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
