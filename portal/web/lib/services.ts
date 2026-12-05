"use client";
import { useApi } from "./api";

export type ServicePackage = { id: string; name: string; tagline: string; description: string; features: string[]; price: number; billing: "once" | "monthly" | "yearly"; needs_domain: boolean; delivery_days: number; category?: "service" | "ssl" };
export type Partner = { name: string; url: string; note: string };
export const useServices = () => useApi<{ packages: ServicePackage[]; partners: Partner[] }>("/api/public/services");
