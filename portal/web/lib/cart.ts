"use client";
// Cart lives in the browser only. Prices shown here are for display; the server recomputes every price at checkout.
import { useEffect, useState } from "react";

export type CartItem = { kind: "domain_register" | "domain_transfer" | "domain_renew" | "hosting"; domain?: string; years?: number; planId?: string; cycle?: "monthly" | "annual"; authCode?: string; label: string };
const KEY = "rc_cart_v1";
const EVT = "rc-cart";

const read = (): CartItem[] => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
const write = (items: CartItem[]) => { try { localStorage.setItem(KEY, JSON.stringify(items)); } catch {} window.dispatchEvent(new Event(EVT)); };

export const cart = {
  add(item: CartItem) {
    const items = read().filter((i) => !(i.domain && i.domain === item.domain && i.kind === item.kind));
    write([...items, item]);
  },
  remove(idx: number) { const items = read(); items.splice(idx, 1); write(items); },
  update(idx: number, patch: Partial<CartItem>) { const items = read(); items[idx] = { ...items[idx], ...patch }; write(items); },
  clear() { write([]); },
  has(domain: string) { return read().some((i) => i.domain === domain); },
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
