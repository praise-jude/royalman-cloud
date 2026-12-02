"use client";
// Same-origin API client. The session is an httpOnly SameSite=Strict cookie set by the API.
import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) { super(message); }
}

// During a deploy the API restarts for a few seconds and Cloudflare answers 502/503/504 with an HTML page: reads are
// tried again quietly (never changes), and an HTML page is never shown as a message.
const BUSY = new Set([502, 503, 504, 520, 521, 522, 523, 524]);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response | null = null;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: body !== undefined ? { "content-type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      if (method === "GET" && attempt < 3) { await wait(1500 * (attempt + 1)); continue; }
      throw new ApiError(0, "No connection to the server — try again in a moment");
    }
    if (method === "GET" && BUSY.has(res.status) && attempt < 3) { await wait(1500 * (attempt + 1)); continue; }
    break;
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: /^\s*</.test(text) || BUSY.has(res.status) ? "The server is restarting (an update) — try again in a moment" : text.slice(0, 300) }; }
  if (!res.ok) {
    const msg = data?.issues?.join("; ") || data?.error || `HTTP ${res.status}`;
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/auth/")) {
      window.location.href = "/login?next=" + encodeURIComponent(window.location.pathname);
    }
    throw new ApiError(res.status, msg, data);
  }
  return data as T;
}

// GET with optional polling. `reload()` refetches immediately.
export function useApi<T = any>(path: string | null, { interval = 0 }: { interval?: number } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const load = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api<T>("GET", path);
      if (alive.current) { setData(d); setError(null); }
    } catch (e: any) {
      if (alive.current) setError(e.message);
    }
  }, [path]);
  useEffect(() => {
    alive.current = true;
    load();
    const t = interval ? setInterval(load, interval) : null;
    return () => { alive.current = false; if (t) clearInterval(t); };
  }, [load, interval]);
  return { data, error, reload: load };
}

// ---------- formatting ----------
export const fmtBytes = (b?: number | null) => {
  if (b === null || b === undefined || Number.isNaN(b)) return "—";
  if (b >= 1e12) return (b / 1e12).toFixed(1) + " TB";
  if (b >= 2 ** 30) return (b / 2 ** 30).toFixed(1) + " GB";
  if (b >= 2 ** 20) return Math.round(b / 2 ** 20) + " MB";
  return Math.round(b / 1024) + " KB";
};
export const fmtPct = (n?: number | null) => (n === null || n === undefined ? "—" : `${Math.round(n)}%`);
export function ago(iso?: string | null) {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 172800) return "yesterday";
  return `${Math.floor(s / 86400)}d ago`;
}
export const short = (sha?: string | null) => (sha ? sha.slice(0, 7) : "—");
export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
