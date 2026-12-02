"use client";
// Cart lives in the browser only. Prices shown here are for display; the server recomputes every price at checkout.
import { useEffect, useState } from "react";

export type ServiceDetails = { business: string; whatsapp: string; notes?: string };
export type CartItem = { kind: "domain_register" | "domain_transfer" | "domain_renew" | "hosting" | "service" | "site_pro" | "dev_plan" | "wallet_topup" | "vps" | "number" | "result_pins"; productId?: string; amount?: number; domain?: string; years?: number; planId?: string; cycle?: "monthly" | "annual"; authCode?: string;
  packageId?: string; renewOf?: string; details?: ServiceDetails; label: string;
  schoolId?: string; quantity?: number; areaCode?: string; os?: string; location?: string; sshKey?: string; months?: number;
  siteId?: string; price?: number /* display only for site_pro / dev_plan; the server prices every item */ };
const KEY = "rc_cart_v1";
const EVT = "rc-cart";

const read = (): CartItem[] => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
const write = (items: CartItem[]) => { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch {} window.dispatchEvent(new Event(EVT)); };

export const cart = {
  add(item: CartItem) {
    const same = (i: CartItem) => i.kind === item.kind && (item.kind === "site_pro" ? i.siteId === item.siteId : item.kind === "dev_plan" ? i.productId === item.productId : item.kind === "wallet_topup" ? true : item.kind === "result_pins" ? i.schoolId === item.schoolId : item.kind === "vps" || item.kind === "number" ? i.renewOf === item.renewOf && i.areaCode === item.areaCode && i.productId === item.productId && i.planId === item.planId : item.kind === "service" ? i.packageId === item.packageId && i.domain === item.domain && i.renewOf === item.renewOf : !!i.domain && i.domain === item.domain);
    const items = read().filter((i) => !same(i));
    write([...items, item]);
  },
  remove(idx: number) { const items = read(); items.splice(idx, 1); write(items); },
  update(idx: number, patch: Partial<CartItem>) { const items = read(); items[idx] = { ...items[idx], ...patch }; write(items); },
  clear() { write([]); },
  has(domain: string) { return read().some((i) => i.domain === domain && i.kind !== "service"); },
};

export function useCart() {
  const [items, setItems] = useState<CartItem[]>([]);
  useEffect(() => {
    const sync = () => setItems(read());
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener(EVT, sync); window.removeEventListener("storage", sync); };
  }, []);
  return items;
}

// Wallet top-ups by card: the payment partner's fee (1.5% + VAT = 1.6125%) is paid by the customer on top, so the wallet
// gets exactly the amount chosen. Mirrors topupFee() in the API, which is what's actually charged.
export const topupFee = (kobo: number) => Math.ceil((kobo * 1.6125) / 100);
export const topupTotal = (kobo: number) => kobo + topupFee(kobo);
export const topupLabel = (kobo: number) => {
  const n = (k: number) => `₦${(k / 100).toLocaleString("en-NG", { minimumFractionDigits: k % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
  return `Wallet top-up · ${n(kobo)} + ${n(topupFee(kobo))} payment fee`;
};
