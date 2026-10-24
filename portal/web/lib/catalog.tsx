"use client";
import { useApi } from "./api";

export type Tld = { tld: string; register: number; renew: number; transfer: number; promo: number | null; promoEndsAt: string | null; years: [number, number]; transfer_supported: boolean; requirements: string | null };
export type Plan = { id: string; name: string; description: string; sites: number; storage_gb: number; ram_mb: number; cpu: number; bandwidth_gb: number; backups: string; features: string[]; price_monthly: number; price_annual: number };
export type Catalog = { tlds: Tld[]; plans: Plan[]; currency: string; testMode: boolean | null; preLaunch: boolean; hostingOpen: boolean };

export const useCatalog = () => useApi<Catalog>("/api/public/catalog");

export function TestModeBanner({ cat }: { cat: Catalog | null }) {
  if (!cat?.preLaunch) return null;
  return (
    <div className="wrap" style={{ paddingTop: 14 }}>
      <div className="banner"><b>Royalman Cloud is launching soon.</b> You can search domains and see our prices now; ordering opens shortly. No payment will be taken until then.</div>
    </div>
  );
}
