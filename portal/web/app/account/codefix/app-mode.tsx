"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<unknown> };

// The CodeFix phone app: opened from the home screen it fills the screen with just CodeFix (no site menu, footer or
// chat bubbles). In the browser it offers "Install the CodeFix app" (Android) or the Add to Home Screen steps (iPhone).
export function CodeFixApp() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [iphone, setIphone] = useState(false);
  const [app, setApp] = useState(false);
  const [away, setAway] = useState(false);
  const [going, setGoing] = useState(false);
  useEffect(() => {
    const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (new URLSearchParams(location.search).get("app") === "codefix") sessionStorage.setItem("cfx-app", "1");
    const on = standalone && sessionStorage.getItem("cfx-app") === "1";
    document.documentElement.classList.toggle("cfx-app", on);
    setApp(on);
    navigator.serviceWorker?.register("/codefix-sw.js", { scope: "/account/codefix" }).catch(() => {});
    const offer = (e: Event) => { e.preventDefault(); setPrompt(e as InstallPrompt); };
    const done = () => setPrompt(null);
    window.addEventListener("beforeinstallprompt", offer);
    window.addEventListener("appinstalled", done);
    setIphone(/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone);
    setAway(location.hostname === "royalmancloud.com" && /android|iphone|ipad|ipod/i.test(navigator.userAgent));
    return () => { window.removeEventListener("beforeinstallprompt", offer); window.removeEventListener("appinstalled", done); document.documentElement.classList.remove("cfx-app"); };
  }, []);
  if (app) return null;
  // On the main address a phone with the Royalman Cloud app can't install CodeFix separately, so the app is installed
  // from codefix.<site>; a one-time link carries the sign-in over.
  if (away) return (
    <div className="banner small row between" style={{ gap: 8, flexWrap: "wrap", margin: 0 }}>
      <span>📱 Put CodeFix on your phone as its own app: it opens straight to the chat.</span>
      <button className="btn sm primary" disabled={going} onClick={async () => {
        setGoing(true);
        try { const r = await api<{ url: string }>("POST", "/api/account/codefix/app-link"); location.href = r.url; } catch { setGoing(false); }
      }}>{going ? "Opening…" : "Get the CodeFix app"}</button>
    </div>
  );
  if (prompt) return (
    <div className="banner small row between" style={{ gap: 8, flexWrap: "wrap", margin: 0 }}>
      <span>📱 Put CodeFix on your phone: it opens like an app, straight to the chat.</span>
      <button className="btn sm primary" onClick={async () => { await prompt.prompt(); await prompt.userChoice; setPrompt(null); }}>Install the CodeFix app</button>
    </div>
  );
  if (iphone) return <p className="xs muted" style={{ margin: 0 }}>📱 To put CodeFix on your iPhone: tap <b>Share</b>, then <b>Add to Home Screen</b>.</p>;
  return null;
}
