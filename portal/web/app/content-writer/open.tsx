"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { ComingSoon } from "@/components/info";

// The button only while the writer is switched on (Admin → API services); before that, "coming soon".
export function WriterOpen() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { api<{ onSale: boolean }>("GET", "/api/public/content-writer").then((r) => setOn(r.onSale)).catch(() => setOn(false)); }, []);
  if (on === null) return null;
  return on ? <p><Link className="btn primary" href="/account/writer">Write my first draft</Link></p> : <ComingSoon what="The AI content writer" />;
}
