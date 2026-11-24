"use client";
// Shows its children once a service is on sale (the API says onSale: true); until then a "coming soon" notice.
import type { ReactNode } from "react";
import { useApi } from "@/lib/api";
import { ComingSoon } from "@/components/info";

export function LiveOrSoon({ api, what, children }: { api: string; what: string; children: ReactNode }) {
  const { data } = useApi<{ onSale?: boolean }>(api);
  if (!data) return null;
  return data.onSale ? <>{children}</> : <ComingSoon what={what} />;
}
