"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { BADGE, Bar, C, Card, Loading, Tag, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

const STATUS_C: Record<string, string> = { running: C.ok, stopped: C.bad, suspended: C.warn, failed: C.bad, pending_payment: C.gold, awaiting_approval: C.gold, provisioning: C.gold, setup: C.gold };
const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");

export default function Vps() {
  const { data, error, reload } = useApi<any>("/api/vps", { interval: 20000 });
  const can = useCan();
  const { run, setModal, modalEl, toast } = useActions();
  const [pickedPool, setPool] = useState("");
  const [planName, setPlanName] = useState("Starter");
  const [os, setOs] = useState("Ubuntu 24.04");
  const [owner, setOwner] = useState<"Customer" | "Internal">("Customer");
  if (!data) return <Loading error={error} />;
  const pool = pickedPool || data.poolNames[0] || "";
  // Lagos plans are sold in the shop and set up by hand, so they aren't created from here.
  const autoPlans = data.plans.filter((p: any) => !p.manual);
  const plan = autoPlans.find((p: any) => p.name === planName) ?? autoPlans[0];
  const waiting = data.list.filter((v: any) => v.status === "setup");
  const manage = can("vps.manage");

  const Pick = ({ label, opts, value, set }: { label: string; opts: string[]; value: string; set: (v: any) => void }) => (
    <div>
      <div className="label" style={{ marginBottom: 7 }}>{label}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{opts.map((o) => <button key={o} className={`chip ${value === o ? "on" : ""}`} onClick={() => set(o)}>{o}</button>)}</div>
    </div>
  );

  const create = () => {
    const body = { pool, planId: plan.id, os, owner: owner.toLowerCase() };
    if (owner === "Customer") {
      setModal({ title: `Order ${plan.name} for a customer`, cta: "Create invoice", body: `The customer pays ${plan.price}/mo via Korapay. The VPS is provisioned only after Korapay confirms the payment.`,
        fields: [{ key: "email", label: "Customer email", type: "email" }, { key: "name", label: "Customer name" }],
        run: async (v) => { const r = await api("POST", "/api/vps", { ...body, customerEmail: v.email, customerName: v.name || undefined }); toast(`Invoice ${r.reference} · ${r.amount} · provisioning starts after Korapay confirms`); reload(); } });
    } else run(async () => { const r = await api("POST", "/api/vps", body); reload(); return r.status === "awaiting_approval" ? { pending: true } : r; }, `Provisioning ${plan.name} VPS on ${pool}`);
  };

  // Lagos VPS: paste what the supplier gave you; the customer gets an email and sees the login in their account.
  const fulfil = (v: any) => setModal({
    title: v.status === "setup" ? `Set up ${v.name}` : `Change details of ${v.name}`, cta: v.status === "setup" ? "Send to customer" : "Save",
    body: v.status === "setup"
      ? `1. Buy a ${v.plan} (${v.os}) from ${v.supplier ?? "the supplier"} — ${v.supplierCost ?? "see their price list"}.\n2. Paste the IP and login they send you. The customer (${v.customer ?? "—"}) is emailed straight away; their paid month starts now.`
      : "Leave the password empty to keep the current one.",
    fields: [
      { key: "ip", label: "IP address", placeholder: "169.255.57.45" },
      { key: "user", label: "Login user", placeholder: "root" },
      { key: "password", label: "Password", type: "password" },
      { key: "supplierRef", label: "Supplier's order / service number (optional)" },
      { key: "supplierRenewsAt", label: "Supplier renews on (optional, default: a month from today)", type: "date" },
    ],
    run: async (val) => { await api("POST", `/api/vps/${v.id}/fulfil`, val); toast(v.status === "setup" ? `${v.name} is ready — the customer has been emailed` : "Saved"); reload(); },
  });

  const act = (v: any, action: string) => {
    const path = `/api/vps/${v.id}/actions/${action}`;
    if (action === "delete" || action === "reinstall") {
      setModal({ title: `${action === "delete" ? "Delete" : "Reinstall"} ${v.name}?`, cta: action === "delete" ? "Delete" : "Reinstall", danger: true, word: v.name,
        body: action === "delete" && v.manual ? "Removes this Lagos server from Royalman. Cancel it with the supplier too, or they keep charging you." : action === "delete" ? "Destroys the VPS and its disk. A final snapshot is kept for 7 days. If it's a customer server, billing stops at the end of the period." : "Wipes the disk and installs a fresh OS. Take a snapshot first if anything on it matters.",
        fields: action === "reinstall" ? [{ key: "os", label: "Operating system", options: data.oses }] : undefined,
        run: async (val) => { await run(() => api("POST", path, { confirm: val.confirm, os: val.os || undefined }), action === "delete" ? `${v.name} deleted · final snapshot kept 7 days` : `${v.name} reinstalling`); reload(); } });
    } else if (action === "resize") {
      setModal({ title: `Resize ${v.name}`, cta: "Resize", body: "Pick a bigger plan. Disks can only grow.", fields: [{ key: "plan", label: "New plan", options: data.plans.map((p: any) => p.name) }],
        run: async (val) => { await api("POST", path, { planId: data.plans.find((p: any) => p.name === val.plan)?.id }); toast(`${v.name} resized to ${val.plan}`); reload(); } });
    } else if (action === "console") {
      run(() => api("POST", path, {}), `Console session opened for ${v.name} (proxied through the dashboard)`);
    } else run(() => api("POST", path, {}), action === "reboot" ? `${v.name} rebooting` : `Snapshot of ${v.name} started`);
  };

  return (
    <div className="screen">
      {waiting.length > 0 && (
        <div className="card" style={{ borderColor: C.gold }}>
          <div className="title">🇳🇬 {waiting.length} Lagos server{waiting.length > 1 ? "s" : ""} to set up — the customer has paid</div>
          {waiting.map((v: any) => (
            <div key={v.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "10px 0", borderTop: "1px solid var(--line)" }}>
              <span><b>{v.name}</b> · {v.plan} · {v.os}<span className="note" style={{ display: "block" }}>{v.customer} · buy from {v.supplier ?? "the supplier"} ({v.supplierCost ?? "—"})</span></span>
              {manage && <button className="btn primary sm" onClick={() => fulfil(v)}>Set up</button>}
            </div>
          ))}
        </div>
      )}
      <div className="grid g220">
        {data.pools.map((p: any) => (
          <div key={p.name} className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
              <div><div className="title">{p.name}</div><div className="mono note" style={{ marginTop: 3 }}>{p.kind}</div></div>
              <Tag kind={p.tag === "OWN" ? "gold" : "dim"}>{p.tag}</Tag>
            </div>
            {p.usedLabel && <>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "rgba(236,237,239,.5)", margin: "14px 0 6px" }}><span>{p.usedLabel}</span><span className="mono">{p.pctLabel}</span></div>
              <Bar pct={p.pct} color={p.tag === "OWN" ? C.gold : "rgba(233,185,73,.55)"} />
              <div className="note" style={{ marginTop: 8 }}>{p.note}</div>
            </>}
            {p.configured === false && <div className="note" style={{ marginTop: 10, color: C.warn }}>Not configured — add its API token</div>}
          </div>
        ))}
      </div>

      <div className="grid g340">
        {manage && !plan && <div className="card"><div className="title">Create a VPS</div><div className="note" style={{ marginTop: 8 }}>No VPS plans or providers are set up on this installation yet. The VPS service is a later phase (it needs Proxmox, Hetzner or DigitalOcean).</div></div>}
        {manage && plan && (
          <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="title">Create a VPS</div>
            <Pick label="Where" opts={data.poolNames} value={pool} set={setPool} />
            <Pick label="Plan" opts={autoPlans.map((p: any) => p.name)} value={planName} set={setPlanName} />
            <Pick label="Operating system" opts={data.oses} value={os} set={setOs} />
            <Pick label="For" opts={["Customer", "Internal"]} value={owner} set={setOwner} />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", paddingTop: 12, borderTop: "1px solid rgba(255,255,255,.06)" }}>
              <div><div style={{ fontSize: 12.5, fontWeight: 600 }}>{plan.name} · {os} · {pool}</div><div className="note">{plan.spec}{owner === "Customer" ? ` · customer pays ${plan.price}/mo` : " · internal, not billed"}</div></div>
              <button className="btn primary" onClick={create}>Create VPS</button>
            </div>
          </div>
        )}
        <Card title="VPS plans you sell" action={<span className="note">Billed monthly on royalmancloud.com</span>}>
          {data.plans.map((p: any) => (
            <div key={p.id} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto auto", gap: 12, alignItems: "center", padding: "10px 0", borderTop: "1px solid var(--line)" }}>
              <span><span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{p.name}</span><span className="mono note">{p.spec}{p.manual ? ` · Lagos · you pay ${p.supplier} ${p.supplierCost ?? ""}` : ""}{p.onSale ? "" : " · not on sale"}</span></span>
              <span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>{p.price}</span>
              <span className="note" style={{ width: 64, textAlign: "right", marginTop: 0 }}>{p.count}</span>
            </div>
          ))}
          <div className="footnote" style={{ marginTop: 10, fontSize: 11 }}>The charge amount is looked up on the server from the plan ID, never sent by the browser.</div>
        </Card>
      </div>

      <Card flush title="Virtual servers">
        {data.list.map((v: any) => (
          <div key={v.id} className="row" style={{ padding: "12px 16px" }}>
            <span style={{ flex: 1, minWidth: 170 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600 }}><span className="dot" style={{ background: STATUS_C[v.status] ?? C.dim }} />{v.name}</span>
              <span className="mono note" style={{ display: "block", marginTop: 3 }}>{v.ip} · {v.os}{v.status !== "running" ? ` · ${v.status.replace("_", " ")}` : ""}</span>
              {v.manual && <span className="note" style={{ display: "block", marginTop: 3 }}>{v.customer ?? ""} · customer paid until {day(v.paidUntil)} · {v.supplier ?? "supplier"} renews {day(v.supplierRenewsAt)}{v.supplierRef ? ` · ref ${v.supplierRef}` : ""}</span>}
            </span>
            <span style={{ minWidth: 120, fontSize: 11.5, color: "rgba(236,237,239,.65)", lineHeight: 1.45 }}>{v.plan}<br /><span style={{ color: "rgba(236,237,239,.4)" }}>{v.where}</span></span>
            <span className="tag" style={{ height: 22, fontSize: 10.5, background: v.owner === "customer" ? BADGE.gold[0] : BADGE.dim[0], color: v.owner === "customer" ? C.gold : BADGE.dim[1] }}>{v.owner.toUpperCase()}</span>
            {manage && v.manual && <span style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              <button className={`btn sm ${v.status === "setup" ? "primary" : ""}`} onClick={() => fulfil(v)}>{v.status === "setup" ? "Set up" : "Details"}</button>
              <button className="btn sm danger" style={{ color: "rgba(236,237,239,.5)" }} onClick={() => act(v, "delete")}>Delete</button>
            </span>}
            {manage && !v.manual && <span style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              {["console", "reboot", "snapshot", "resize"].map((a) => <button key={a} className="btn sm" onClick={() => act(v, a)}>{a[0].toUpperCase() + a.slice(1)}</button>)}
              {["reinstall", "delete"].map((a) => <button key={a} className="btn sm danger" style={{ color: "rgba(236,237,239,.5)" }} onClick={() => act(v, a)}>{a[0].toUpperCase() + a.slice(1)}</button>)}
            </span>}
          </div>
        ))}
      </Card>
      <div className="footnote">Customers see only their own servers in a separate customer portal (console, reboot, reinstall, snapshots, billing). Each VPS gets a nightly snapshot kept 7 days. Unpaid servers are suspended automatically after 3 days; deletion after 14 days waits for approval in the Control Center.</div>
      {modalEl}
    </div>
  );
}
