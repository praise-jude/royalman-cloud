"use client";
import { useEffect } from "react";
import { api, date, useApi } from "@/lib/api";

type Note = { id: string; kind: string; subject: string; body: string; sender: string | null; created_at: string; read_at: string | null };

// Inbox: messages from our team plus account notices (receipts, service updates, renewals). Opening it marks all read.
export default function Messages() {
  const { data, error } = useApi<{ unread: number; items: Note[] }>("/api/account/notifications");
  useEffect(() => {
    if (data?.unread) api("POST", "/api/account/notifications/read").then(() => window.dispatchEvent(new Event("rc-inbox"))).catch(() => {});
  }, [data?.unread]);
  return (
    <>
      <h1 style={{ fontSize: 30 }}>Messages</h1>
      {error && <div className="banner warn">{error}</div>}
      {data?.items.length === 0 && <div className="card muted">No messages yet. Updates about your orders and messages from our team will appear here.</div>}
      {data?.items.map((n) => (
        <div key={n.id} className={`card stack ${!n.read_at ? "hl" : ""}`} style={{ gap: 6 }}>
          <div className="row between" style={{ alignItems: "baseline" }}>
            <b>{n.subject}</b>
            <span className="muted xs">{!n.read_at && <span className="tag gold" style={{ marginRight: 8 }}>New</span>}{date(n.created_at)}</span>
          </div>
          <p className="small soft" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{n.body}</p>
          <span className="muted xs">{n.kind === "staff_message" ? `From ${n.sender ?? "our team"} at Royalman Cloud` : n.kind === "broadcast" ? "Announcement from Royalman Cloud" : "Account notice"}</span>
        </div>
      ))}
    </>
  );
}
