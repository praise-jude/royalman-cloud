"use client";
// Same-origin API client. The session is an httpOnly SameSite=Strict cookie set by the API.
import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) { super(message); }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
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
