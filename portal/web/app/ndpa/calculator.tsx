"use client";
import { useState } from "react";
import { ngn } from "@/lib/api";

const SECTORS: [string, string][] = [["other", "Other business or organisation"], ["school", "Primary or secondary school"], ["training", "Corporate training provider"], ["phc", "Primary health centre"],
  ["lab", "Independent medical laboratory"], ["hotel_small", "Hotel or guest house (under 50 rooms)"], ["hospital", "Secondary or tertiary hospital"], ["higher_institution", "University, polytechnic or college"],
  ["microfinance", "Microfinance bank"], ["mortgage_bank", "Mortgage bank"], ["mda", "Government ministry, department or agency"], ["fintech", "Fintech"], ["payment_gateway", "Payment gateway"],
  ["bank", "Commercial bank"], ["insurance", "Insurance company"], ["telecom", "Telecommunications company"], ["multinational", "Multinational company"], ["oilgas", "Oil and gas company"],
  ["electricity", "Electricity distribution company"], ["social_app", "Public social media app"], ["email_app", "Public email app"], ["devices", "Communication devices maker"]];

type Tier = { tier: string | null; name?: string; majorImportance: boolean; why: string[]; registration: { fee: number; renewYearly: boolean } | null; car: { fee: number; lateFee: number; due: string } | null; duties: string[] };

// "Do I need to register with the NDPC?" — answered by the server from the GAID 2025 tiers.
export function TierCalculator() {
  const [sector, setSector] = useState("other");
  const [people, setPeople] = useState("");
  const [staff, setStaff] = useState("");
  const [sensitive, setSensitive] = useState(false);
  const [before, setBefore] = useState(true);
  const [res, setRes] = useState<Tier | null>(null);
  const [err, setErr] = useState("");
  const check = async () => {
    setErr("");
    try {
      const q = new URLSearchParams({ sector, people: String(Number(people) || 0), staff: String(Number(staff) || 0), sensitive: sensitive ? "1" : "0", before2023: before ? "1" : "0" });
      const r = await fetch(`/api/public/ndpa/tier?${q}`);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "try again");
      setRes(await r.json());
    } catch (e: any) { setErr(e.message); }
  };
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <div className="grid g2" style={{ gap: 10 }}>
        <label className="field">What best describes you?<select className="input" value={sector} onChange={(e) => setSector(e.target.value)}>{SECTORS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="field">People whose data you handle in 6 months<input className="input" type="number" min={0} value={people} onChange={(e) => setPeople(e.target.value)} placeholder="e.g. 350" /></label>
        <label className="field">Number of staff<input className="input" type="number" min={0} value={staff} onChange={(e) => setStaff(e.target.value)} placeholder="e.g. 6" /></label>
        <label className="field">Started<select className="input" value={before ? "yes" : "no"} onChange={(e) => setBefore(e.target.value === "yes")}><option value="yes">Before 12 June 2023</option><option value="no">On or after 12 June 2023</option></select></label>
      </div>
      <label className="small row" style={{ gap: 8 }}><input type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} /> We keep health, children&apos;s, ID (NIN/BVN) or fingerprint data</label>
      <button className="btn primary" style={{ alignSelf: "flex-start" }} onClick={check}>Check</button>
      {err && <span className="small" style={{ color: "var(--bad)" }}>{err}</span>}
      {res && (
        <div className="stack" style={{ gap: 6 }}>
          <b>{res.majorImportance ? `Yes: you must register, ${res.name}` : "No registration needed"}</b>
          {res.why.map((w) => <span key={w} className="small soft">{w}</span>)}
          {res.registration && <span className="small">Registration: <b>{ngn(res.registration.fee)}</b>{res.registration.renewYearly ? " every year" : " once"}.</span>}
          {res.car && <span className="small">Audit return (CAR): due <b>{res.car.due}</b>, fee <b>{ngn(res.car.fee)}</b> ({ngn(res.car.lateFee)} if late), through a licensed DPCO.</span>}
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{res.duties.map((d) => <li key={d}>{d}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
