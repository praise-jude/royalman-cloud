"use client";
import { useState } from "react";
import { api } from "@/lib/api";

// Registrant contact: registries require accurate details (NiRA for .ng). Shared only with the registrar.
export function ContactForm({ onSaved, defaults }: { onSaved: () => void; defaults?: { name?: string; email?: string; phone?: string } }) {
  const [f, setF] = useState({ name: defaults?.name ?? "", email: defaults?.email ?? "", phone: defaults?.phone ?? "", company: "", line1: "", city: "", state: "", zip: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api("POST", "/api/account/contacts", { name: f.name, email: f.email, phone: f.phone, company: f.company || undefined, address: { line1: f.line1, city: f.city, state: f.state, zip: f.zip || undefined, country: "NG" } });
      onSaved();
    } catch (x: any) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <form className="stack" onSubmit={save}>
      <div className="grid g3" style={{ gap: 12 }}>
        <label className="field">Registrant name<input className="input" required value={f.name} onChange={set("name")} /></label>
        <label className="field">Email<input className="input" type="email" required value={f.email} onChange={set("email")} /></label>
        <label className="field">Phone<input className="input" type="tel" required value={f.phone} onChange={set("phone")} placeholder="+234 803 000 0000" /></label>
        <label className="field">Company <span className="hint">optional</span><input className="input" value={f.company} onChange={set("company")} /></label>
        <label className="field">Street address<input className="input" required value={f.line1} onChange={set("line1")} /></label>
        <label className="field">City<input className="input" required value={f.city} onChange={set("city")} /></label>
        <label className="field">State<input className="input" required value={f.state} onChange={set("state")} /></label>
        <label className="field">Postal code <span className="hint">optional</span><input className="input" value={f.zip} onChange={set("zip")} /></label>
      </div>
      {err && <div className="err" role="alert">{err}</div>}
      <div><button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save contact"}</button></div>
      <p className="muted xs">Registries require accurate owner details. False details can get a domain suspended.</p>
    </form>
  );
}
