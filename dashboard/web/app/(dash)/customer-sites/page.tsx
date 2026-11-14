"use client";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

// Websites customers made with the Site Builder. Suspend any that break the rules (scams, fake shops, impersonation).
type S = { id: string; slug: string; url: string; name: string; template: string; status: "draft" | "published" | "suspended"; suspended_reason: string | null;
  customer_name: string; customer_email: string; messages: number; created_at: string; published_at: string | null };
const LOOK = { published: ["Live", C.ok], draft: ["Draft", C.dim], suspended: ["Suspended", C.bad] } as const;

export default function CustomerSites() {
  const can = useCan();
  const { run } = useActions();
  const { data, error, reload } = useApi<S[]>("/api/sites", { interval: 30000 });
  if (!data) return <Loading error={error} />;
  const live = data.filter((s) => s.status === "published").length;
  const act = async (s: S, suspend: boolean) => {
    const reason = suspend ? prompt(`Why suspend ${s.slug}? (the owner sees this)`, "Breaks our acceptable use policy") : undefined;
    if (suspend && reason === null) return;
    if (await run(() => api("POST", `/api/sites/${s.id}/suspend`, { suspend, reason: reason || undefined }), suspend ? "Suspended — the site is offline" : "Restored as a draft; the owner can publish again")) reload();
  };
  return (
    <div className="screen" style={{ gap: 14 }}>
      <Card title={`Customer websites · ${data.length} made, ${live} live`} note="Made with the free Site Builder (royalmancloud.com/website-builder). Open new ones now and then to check they're real businesses.">
        {data.length === 0 && <div className="small" style={{ color: C.dim }}>No websites yet.</div>}
        <div style={{ display: "grid", gap: 10 }}>
          {data.map((s) => (
            <div key={s.id} className="card" style={{ display: "grid", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <b>{s.name}</b><span style={{ color: LOOK[s.status][1], fontSize: 12 }}>{LOOK[s.status][0]}{s.suspended_reason ? ` · ${s.suspended_reason}` : ""}</span>
              </div>
              <div className="small"><a href={s.url} target="_blank" rel="noopener noreferrer">{s.url.replace("https://", "")}</a> · {s.template} · {s.messages} messages · made {ago(s.created_at)}</div>
              <div className="small" style={{ color: C.dim }}>{s.customer_name} &lt;{s.customer_email}&gt;</div>
              {can("billing.manage") && (
                <div>{s.status === "suspended"
                  ? <button className="btn sm" onClick={() => act(s, false)}>Restore</button>
                  : <button className="btn sm" style={{ color: C.bad }} onClick={() => act(s, true)}>Suspend</button>}</div>
              )}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
