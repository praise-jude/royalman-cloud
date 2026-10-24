"use client";
import { useEffect, useState } from "react";
import nacl from "tweetnacl";
import QRCode from "qrcode";
import { api, ago, useApi } from "@/lib/api";
import { Bar, C, Card, Loading, Tabs, Toggle, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const NODE_C: Record<string, string> = { LIVE: C.ok, SOON: C.dim, DOWN: C.bad, PROVISIONING: C.gold };

export default function Vpn() {
  const { data, error, reload } = useApi<any>("/api/vpn", { interval: 30000 });
  const can = useCan();
  const { run, setModal, modalEl, toast } = useActions();
  const [tab, setTab] = useState("customer");
  const [kill, setKill] = useState(true);
  const [qr, setQr] = useState<{ img: string; name: string; until: number } | null>(null);
  const [now, setNow] = useState(Date.now());

  // The QR (which contains the private key) is wiped from memory after 10 minutes.
  useEffect(() => {
    if (!qr) return;
    const t = setInterval(() => { setNow(Date.now()); if (Date.now() > qr.until) setQr(null); }, 1000);
    return () => clearInterval(t);
  }, [qr]);
  if (!data) return <Loading error={error} />;
  const manage = can("vpn.manage");

  // Keypair is generated here in the browser; only the public key is sent to the server.
  const addDevice = () => setModal({
    title: "Add a team device", cta: "Generate QR",
    body: "A WireGuard key pair is generated in this browser. Only the public key is sent to the server; the QR is shown once and expires after 10 minutes.",
    fields: [{ key: "name", label: "Device name", placeholder: "Tobi · iPhone" }],
    run: async (v) => {
      const kp = nacl.box.keyPair();
      const r = await api("POST", "/api/vpn/devices", { name: v.name, publicKey: b64(kp.publicKey) });
      const conf = [
        "[Interface]", `PrivateKey = ${b64(kp.secretKey)}`, `Address = ${r.ip}/32`, `DNS = ${r.server.dns}`, "",
        "[Peer]", `PublicKey = ${r.server.publicKey}`, `Endpoint = ${r.server.endpoint}`, `AllowedIPs = ${kill ? "0.0.0.0/0, ::/0" : r.server.subnet}`, "PersistentKeepalive = 25", "",
      ].join("\n");
      kp.secretKey.fill(0);
      setQr({ img: await QRCode.toDataURL(conf, { margin: 1, width: 240, errorCorrectionLevel: "M" }), name: v.name, until: Date.now() + r.expiresInSec * 1000 });
      toast(`${v.name} added as ${r.ip} · scan the QR now`);
      reload();
    },
  });
  const revoke = (d: any) => setModal({ title: `Revoke ${d.name}?`, body: "The peer is removed from the WireGuard server immediately. The device can't reconnect with this key.", cta: "Revoke", danger: true,
    run: async () => { await api("POST", `/api/vpn/devices/${d.id}/revoke`, {}); toast(`${d.name} revoked · peer removed`); reload(); } });
  const addNode = () => setModal({ title: "Add exit node location", cta: "Add location",
    body: "Records the planned node. Create its VPS on the VPS screen; it goes LIVE once WireGuard + the status agent report in and it's added to REAL_SERVERS.",
    fields: [{ key: "id", label: "Node id", placeholder: "lon1" }, { key: "city", label: "City", placeholder: "London" }],
    run: async (v) => { await api("POST", "/api/vpn/nodes", { id: v.id, city: v.city }); toast(`${v.city} added`); reload(); } });

  return (
    <div className="screen">
      <Tabs value={tab} onChange={setTab} tabs={[["customer", "Royal-VPN (customers)"], ["team", "Team VPN (internal)"]]} />
      {tab === "customer" && <>
        <div className="card gold">
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 13.5, fontWeight: 700 }}>Royal-VPN app backend <span className="tag" style={{ background: "rgba(233,185,73,.14)", color: C.gold }}>CONNECTED</span></div>
          <div className="small" style={{ color: "rgba(236,237,239,.6)", marginTop: 6, lineHeight: 1.55 }}>praise-jude/Royal-VPN · <span className="mono">server/index.js</span> · Express + Postgres + Paystack. Exit nodes below feed its <span className="mono">REAL_SERVERS</span> list and <span className="mono">GET /servers</span>; devices register through <span className="mono">POST /vpn/server-config</span>.</div>
        </div>
        <Card flush title="Exit nodes" action={manage && <button className="btn primary" style={{ height: 30, fontSize: 11.5 }} onClick={addNode}>+ Add location</button>}>
          {data.nodes.map((n: any) => (
            <div key={n.id} className="trow collapse" style={{ gridTemplateColumns: "minmax(140px,1.4fr) minmax(0,1fr) 80px 90px" }}>
              <span><span style={{ display: "block", fontWeight: 600 }}>{n.city}</span><span className="mono note">{n.id}</span></span>
              <span className="small" style={{ color: "rgba(236,237,239,.6)" }}>{n.host}</span>
              <span className="mono small">{n.peers ?? "—"}</span>
              <span className="status" style={{ fontSize: 11, fontWeight: 700, color: NODE_C[n.status] ?? C.dim }}><span className="dot" style={{ background: NODE_C[n.status] ?? C.dim }} />{n.status}</span>
            </div>
          ))}
        </Card>
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(240px,100%),1fr))" }}>
          {data.plans.map((p: any) => (
            <div key={p.id} className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><span className="title">{p.name}</span><span className="mono" style={{ fontSize: 14, fontWeight: 700 }}>{p.price}</span></div>
              <div className="small" style={{ color: "rgba(236,237,239,.55)", marginTop: 6, lineHeight: 1.5 }}>{p.limits}</div>
              <div className="mono note" style={{ marginTop: 8, color: "rgba(236,237,239,.4)" }}>{p.env} · {p.subs}</div>
            </div>
          ))}
        </div>
        <div className="footnote">Free and VIP plans and prices come from the app today (VIP ₦20,000/month). Data limits are new — they need a usage column and enforcement on the exit nodes before you sell them.</div>
      </>}

      {tab === "team" && (
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(min(320px,100%),1fr))" }}>
          <Card flush title="Devices" note="Team access to SSH, dashboard and private services">
            {data.devices.map((d: any) => {
              const pct = d.quotaGb ? (d.usedGb / d.quotaGb) * 100 : 0;
              return (
                <div key={d.id} className="row">
                  <span style={{ flex: 1, minWidth: 150 }}><span style={{ display: "block", fontSize: 12.5, fontWeight: 600 }}>{d.name}</span><span className="mono note">{d.ip} · {d.revoked ? "revoked" : d.lastHandshake && Date.now() - +new Date(d.lastHandshake) < 180000 ? "active now" : ago(d.lastHandshake)}</span></span>
                  <span style={{ width: 110 }}><Bar pct={pct} color={pct > 80 ? C.warn : C.goldDim} /><span className="mono" style={{ display: "block", fontSize: 10.5, color: C.dim, marginTop: 4 }}>{d.usedGb.toFixed(1)} / {d.quotaGb} GB</span></span>
                  {manage && <button className="btn sm danger" disabled={d.revoked} style={d.revoked ? { color: C.bad, borderColor: "rgba(255,107,91,.4)" } : undefined} onClick={() => revoke(d)}>{d.revoked ? "Revoked" : "Revoke"}</button>}
                </div>
              );
            })}
          </Card>
          <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="title">Add a device</div>
            <div style={{ display: "flex", gap: 14, alignItems: "flex-start", flexWrap: "wrap" }}>
              {qr
                // eslint-disable-next-line @next/next/no-img-element
                ? <div style={{ textAlign: "center" }}><img src={qr.img} width={160} height={160} alt={`WireGuard config for ${qr.name}`} style={{ borderRadius: 10, display: "block" }} /><div className="mono note">{qr.name} · {Math.max(0, Math.ceil((qr.until - now) / 1000))}s</div></div>
                : <div className="mono" style={{ width: 132, height: 132, flex: "none", borderRadius: 10, background: "repeating-linear-gradient(45deg,#1C1F25 0 6px,#16181D 6px 12px)", border: "1px solid rgba(255,255,255,.08)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, color: C.dim, textAlign: "center" }}>WireGuard<br />QR code</div>}
              <div style={{ flex: 1, minWidth: 150, fontSize: 11.5, color: "rgba(236,237,239,.6)", lineHeight: 1.6 }}>1. Install the WireGuard app<br />2. Tap + → Scan QR code<br />3. The key is generated in this browser; only the public key reaches the server<br /><span style={{ color: "rgba(236,237,239,.4)" }}>The QR is shown once and expires after 10 minutes.</span></div>
            </div>
            {manage && <button className="btn primary" onClick={addDevice}>+ Add device</button>}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, paddingTop: 12, borderTop: "1px solid rgba(255,255,255,.06)" }}>
              <div><div style={{ fontSize: 12.5, fontWeight: 600 }}>Kill switch</div><div className="note">Block traffic if the tunnel drops (AllowedIPs 0.0.0.0/0)</div></div>
              <Toggle on={kill} onClick={() => setKill(!kill)} label="Kill switch" />
            </div>
          </div>
        </div>
      )}
      {modalEl}
    </div>
  );
}
