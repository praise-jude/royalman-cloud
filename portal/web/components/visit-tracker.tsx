"use client";
// Anonymous visit counting for the admin "Visitors & usage" page: one beat per page, and a heartbeat each
// minute while the tab is visible (so "online now" is right). No cookies, nothing personal.
import { useEffect } from "react";
import { usePathname } from "next/navigation";

function send(body: Record<string, unknown>) {
  try {
    const data = JSON.stringify(body);
    if (navigator.sendBeacon?.(("/api/visit"), new Blob([data], { type: "application/json" }))) return;
    void fetch("/api/visit", { method: "POST", body: data, headers: { "content-type": "application/json" }, keepalive: true, credentials: "same-origin" });
  } catch { /* never break the page */ }
}

export function VisitTracker() {
  const path = usePathname();
  useEffect(() => { send({ path, ref: document.referrer }); }, [path]);
  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === "visible") send({ path: location.pathname, hb: true }); }, 60000);
    return () => clearInterval(id);
  }, []);
  return null;
}
