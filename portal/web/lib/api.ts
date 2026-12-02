"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: any) { super(message); }
}

// Every request crosses Cloudflare (often via Europe), so each one costs about a second from Nigeria. Pages keep what
// they last loaded in memory and show it at once while refreshing; any change (POST/PUT/…) empties that memory.
const cache = new Map<string, unknown>();
let mePromise: Promise<any | null> | null = null;

// Signed-in customer, asked once per visit; authChanged() after sign-in/out asks again and tells the header.
export function getMe(): Promise<any | null> {
  mePromise ??= api<any>("GET", "/api/account/me").then((r) => r.customer).catch(() => null);
  return mePromise;
}
export function authChanged() {
  mePromise = null;
  cache.clear();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("rc-auth"));
}

// While the server restarts (a deploy, about 10 seconds) Cloudflare answers 502/503/504 with its own HTML page.
// Reads (GET) are tried again quietly; changes (POST/PUT/…) never are, so nothing is ever sent twice. An HTML error
// page is never shown to the customer as a message.
const BUSY = new Set([502, 503, 504, 520, 521, 522, 523, 524]);
const UPDATING = "We're updating Royalman Cloud — please try again in a moment.";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  if (method !== "GET") cache.clear();
  let res: Response | null = null;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(path, {
        method, credentials: "same-origin",
        headers: body !== undefined ? { "content-type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      if (method === "GET" && attempt < 3) { await wait(1500 * (attempt + 1)); continue; }
      throw new ApiError(0, "No connection — check your internet and try again.");
    }
    if (method === "GET" && BUSY.has(res.status) && attempt < 3) { await wait(1500 * (attempt + 1)); continue; }
    break;
  }
  const text = await res.text();
  let data: any = null;
  const html = /^\s*</.test(text);
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: html || BUSY.has(res.status) ? UPDATING : text.slice(0, 300) }; }
  if (!res.ok) {
    // Only account pages bounce to sign-in; public pages just treat 401 as "not signed in".
    if (res.status === 401 && typeof window !== "undefined" && window.location.pathname.startsWith("/account") && !path.startsWith("/api/account/login")) {
      window.location.href = "/login?next=" + encodeURIComponent(window.location.pathname + window.location.search);
    }
    throw new ApiError(res.status, data?.issues?.join("; ") || data?.error || `Something went wrong (${res.status})`, data);
  }
  return data as T;
}

export function useApi<T = any>(path: string | null, interval = 0) {
  const [data, setData] = useState<T | null>(() => (path ? (cache.get(path) as T) ?? null : null));
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const load = useCallback(async () => {
    if (!path) return;
    try { const d = await api<T>("GET", path); cache.set(path, d); if (alive.current) { setData(d); setError(null); } }
    catch (e: any) { if (alive.current) setError(e.message); }
  }, [path]);
  useEffect(() => {
    alive.current = true; load();
    const t = interval ? setInterval(load, interval) : null;
    return () => { alive.current = false; if (t) clearInterval(t); };
  }, [load, interval]);
  return { data, error, reload: load, setData };
}

// Prices arrive in kobo from the API; shown in naira.
export const ngn = (kobo?: number | null) => (kobo === null || kobo === undefined ? "—" : "₦" + (Number(kobo) / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 }));
export const date = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");
export const daysUntil = (iso?: string | null) => (iso ? Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000) : null);

export const STATUS: Record<string, [string, string]> = {
  pending_payment: ["Pending payment", "warn"], registration_pending: ["Registration pending", "gold"], active: ["Active", "ok"], renewal_due: ["Renewal due", "warn"],
  expired: ["Expired", "bad"], transfer_pending: ["Transfer pending", "gold"], suspended: ["Suspended", "bad"], failed: ["Failed", "bad"],
  pending_provisioning: ["Pending provisioning", "gold"], provisioning: ["Provisioning", "gold"], cancellation_scheduled: ["Cancellation scheduled", "warn"], terminated: ["Terminated", ""],
  paid: ["Paid", "ok"], pending: ["Unpaid", "warn"], fulfilling: ["Processing", "gold"], completed: ["Completed", "ok"], partially_failed: ["Partly failed", "warn"], cancelled: ["Cancelled", ""], refunded: ["Refunded", ""],
  done: ["Done", "ok"], new: ["New", "gold"], in_progress: ["In progress", "gold"], waiting_customer: ["We need you", "warn"], uncertain: ["Checking with registrar", "gold"], open: ["Open", "gold"], awaiting_customer: ["Awaiting your reply", "warn"], awaiting_staff: ["Awaiting support", "gold"], closed: ["Closed", ""],
};
