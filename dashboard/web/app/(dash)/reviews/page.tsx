"use client";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

// Reviews written by paying customers. Nothing shows on the website until it is approved here.
type Review = { id: string; rating: number; body: string; display_name: string; business: string | null; status: "pending" | "approved" | "hidden"; customer_email: string; customer_name: string; updated_at: string };
const LOOK = { pending: ["Waiting", C.warn], approved: ["On the website", C.ok], hidden: ["Hidden", C.dim] } as const;

export default function Reviews() {
  const can = useCan();
  const { run } = useActions();
  const { data, error, reload } = useApi<Review[]>("/api/reviews", { interval: 30000 });
  if (!data) return <Loading error={error} />;
  const set = async (r: Review, status: Review["status"]) => {
    if (await run(() => api("POST", `/api/reviews/${r.id}/status`, { status }), status === "approved" ? "Approved — it's on the home page" : "Hidden")) reload();
  };
  return (
    <div className="screen" style={{ gap: 14 }}>
      <Card title="Customer reviews" note="Only customers with a paid order can write one. Approved reviews appear on the home page (latest 6); a customer who edits theirs sends it back here.">
        {data.length === 0 && <div className="small" style={{ color: C.dim }}>No reviews yet. Ask happy customers to go to Account → Review us.</div>}
        <div style={{ display: "grid", gap: 12 }}>
          {data.map((r) => (
            <div key={r.id} className="card" style={{ display: "grid", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <span style={{ color: C.gold }}>{"★".repeat(r.rating)}<span style={{ opacity: 0.25 }}>{"★".repeat(5 - r.rating)}</span></span>
                <span style={{ color: LOOK[r.status][1], fontSize: 12 }}>{LOOK[r.status][0]} · {ago(r.updated_at)}</span>
              </div>
              <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.5 }}>“{r.body}”</div>
              <div className="small" style={{ color: C.dim }}>Shown as <b>{r.display_name}</b>{r.business ? ` · ${r.business}` : ""} — from {r.customer_name} &lt;{r.customer_email}&gt;</div>
              {can("billing.manage") && (
                <div style={{ display: "flex", gap: 8 }}>
                  {r.status !== "approved" && <button className="btn sm primary" onClick={() => set(r, "approved")}>Approve</button>}
                  {r.status !== "hidden" && <button className="btn sm" onClick={() => set(r, "hidden")}>Hide</button>}
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
