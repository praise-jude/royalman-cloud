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

// A tracked link (?via=fb-lagos-vps-offer, or utm_source + utm_campaign from an ad) names the post or ad the visitor came
// from. It's kept for this tab, so the admin funnel can show which posts bring people who sign up and buy.
function campaign(): string | undefined {
  try {
    const q = new URLSearchParams(location.search);
    const v = q.get("via") || [q.get("utm_source"), q.get("utm_campaign")].filter(Boolean).join("-");
    if (v && /^[\w.-]{1,80}$/.test(v)) sessionStorage.setItem("rc_via", v);
    return sessionStorage.getItem("rc_via") || undefined;
  } catch { return undefined; }
}

export function VisitTracker() {
  const path = usePathname();
  useEffect(() => { send({ path, ref: document.referrer, via: campaign() }); }, [path]);
  // An ad link like /numbers?code=FIRST10 remembers the discount code for the cart.
  useEffect(() => {
    try { const c = new URLSearchParams(location.search).get("code"); if (c && /^[A-Za-z0-9]{3,20}$/.test(c)) localStorage.setItem("rc_discount", c.toUpperCase()); } catch { /* none */ }
    // A friend's referral link (/?ref=CODE) is remembered for sign-up (Refer & earn).
    try { const r = new URLSearchParams(location.search).get("ref"); if (r && /^[A-Za-z2-9]{6,8}$/.test(r)) localStorage.setItem("rc_ref", r.toUpperCase()); } catch { /* none */ }
  }, [path]);
  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === "visible") send({ path: location.pathname, hb: true }); }, 60000);
    return () => clearInterval(id);
  }, []);
  return null;
}
