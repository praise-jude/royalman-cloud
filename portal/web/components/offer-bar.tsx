"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

// The welcome offer bar: a visitor who came from one of our tracked post links (?via=… or an ad's utm_ tags, kept by
// VisitTracker as rc_via for the tab) or with the offer's code in the link sees one slim line under the header:
// "10% off your first order, up to ₦2,000 — WELCOME10 is in your cart". The code is put in the cart for them (the cart
// reads rc_discount). Closing it hides it for good. Not in the account area, checkout or payment pages. The offer and
// its ceiling come from the API (lib/welcome-offer.js), so the owner can change or stop it without a new release.
type Offer = { enabled: boolean; code?: string; percent?: number; maxOff?: number | null };
const CLOSED = "rc_offer_closed";
const naira = (k: number) => `₦${(k / 100).toLocaleString("en-NG")}`;

export function OfferBar() {
  const path = usePathname();
  const [offer, setOffer] = useState<Offer | null>(null);

  useEffect(() => {
    let cameVia = false, linkCode = "";
    try {
      cameVia = Boolean(sessionStorage.getItem("rc_via") || new URLSearchParams(location.search).get("via") || new URLSearchParams(location.search).get("utm_source"));
      linkCode = (new URLSearchParams(location.search).get("code") || "").toUpperCase();
      if (localStorage.getItem(CLOSED)) return;
    } catch { return; }
    if (!cameVia && !linkCode) return;
    fetch("/api/public/welcome-offer").then((r) => r.json()).then((o: Offer) => {
      if (!o.enabled || !o.code) return;
      if (linkCode && linkCode !== o.code && !cameVia) return; // some other code's link: the cart handles it
      try { if (!localStorage.getItem("rc_discount")) localStorage.setItem("rc_discount", o.code); } catch { /* private mode */ }
      setOffer(o);
    }).catch(() => {});
  }, []);

  if (!offer?.code || /^\/(account|checkout|pay|cart|order|invoice)/.test(path)) return null;
  const close = () => { setOffer(null); try { localStorage.setItem(CLOSED, "1"); } catch { /* private mode */ } };
  return (
    <div role="region" aria-label="Welcome offer" style={{ background: "var(--gold-tint)", borderBottom: "1px solid var(--border)" }}>
      <div className="wrap" style={{ display: "flex", alignItems: "center", gap: 12, paddingTop: 9, paddingBottom: 9, flexWrap: "wrap" }}>
        <span style={{ flex: "1 1 240px" }} className="small">
          <b>New here?</b> {offer.percent}% off your first order{offer.maxOff ? `, up to ${naira(offer.maxOff)}` : ""}. The code <b>{offer.code}</b> is already in your cart.
        </span>
        <button className="btn sm" onClick={close} aria-label="Close the welcome offer">Close</button>
      </div>
    </div>
  );
}
