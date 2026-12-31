"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

// Season's greetings: a small waving Father Christmas in the bottom-left corner with a greeting bubble, shown by
// itself from 15 December to 6 January (Lagos time) and gone the rest of the year. The bubble opens once per
// season; closing it leaves just Father Christmas, who opens it again when tapped. Kept out of checkout and payment.
const KEY = "rc_season_closed";

export function season(now = new Date()) {
  const lagos = new Date(now.toLocaleString("en-US", { timeZone: "Africa/Lagos" }));
  const m = lagos.getMonth(), d = lagos.getDate(), y = lagos.getFullYear();
  if (m === 11 && d >= 15 && d <= 31) return { id: `xmas-${y}`, title: "Merry Christmas! 🎄", text: "From all of us at Royalman Cloud, thank you for growing with us this year. Wishing you joy, peace and a great new year." };
  if (m === 0 && d <= 6) return { id: `xmas-${y - 1}`, title: `Happy New Year ${y}! 🎉`, text: "From all of us at Royalman Cloud, wishing you and your business a prosperous year ahead." };
  return null;
}

export function SeasonGreeting() {
  const path = usePathname();
  const [s, setS] = useState<ReturnType<typeof season>>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const now = season();
    setS(now);
    if (now) { try { setOpen(localStorage.getItem(KEY) !== now.id); } catch { setOpen(true); } }
  }, []);
  if (!s || path.startsWith("/checkout") || path.startsWith("/pay") || path.startsWith("/cart")) return null;
  const close = () => { setOpen(false); try { localStorage.setItem(KEY, s.id); } catch { /* private mode */ } };
  return (
    <div className="season" role="complementary" aria-label="Season's greetings">
      {open && (
        <div className="season-bubble">
          <button className="season-x" onClick={close} aria-label="Close the greeting">×</button>
          <b>{s.title}</b>
          <span>{s.text}</span>
        </div>
      )}
      <button className="season-santa" onClick={() => (open ? close() : setOpen(true))} aria-label={open ? "Close the greeting" : "Open the season's greeting"} title="Season's greetings from Royalman Cloud">
        <Santa />
      </button>
    </div>
  );
}

// An original, simple Father Christmas drawing.
function Santa() {
  return (
    <svg viewBox="0 0 120 140" width="100%" height="100%" aria-hidden="true">
      <ellipse cx="60" cy="134" rx="34" ry="5" fill="rgba(0,0,0,.18)" />
      {/* body and coat */}
      <path d="M26 132 Q24 92 60 86 Q96 92 94 132 Z" fill="#d62b2b" />
      <rect x="57" y="92" width="6" height="40" fill="#f4f4f4" />
      <rect x="27" y="112" width="66" height="9" rx="2" fill="#2a1d17" />
      <rect x="54" y="110" width="12" height="13" rx="2" fill="none" stroke="#f2c14e" strokeWidth="3" />
      {/* arm resting */}
      <path d="M30 100 Q18 112 24 124" stroke="#d62b2b" strokeWidth="11" strokeLinecap="round" fill="none" />
      <circle cx="24" cy="125" r="6" fill="#f4f4f4" />
      {/* waving arm */}
      <g className="season-wave">
        <path d="M90 100 Q106 88 104 68" stroke="#d62b2b" strokeWidth="11" strokeLinecap="round" fill="none" />
        <circle cx="104" cy="64" r="6.5" fill="#f4f4f4" />
      </g>
      {/* face */}
      <circle cx="60" cy="58" r="20" fill="#f6c9a8" />
      <circle cx="53" cy="55" r="2.4" fill="#2a1d17" />
      <circle cx="67" cy="55" r="2.4" fill="#2a1d17" />
      <circle cx="47" cy="62" r="3.5" fill="#f19c8b" opacity=".7" />
      <circle cx="73" cy="62" r="3.5" fill="#f19c8b" opacity=".7" />
      {/* beard and moustache */}
      <path d="M38 60 Q40 92 60 96 Q80 92 82 60 Q76 72 60 70 Q44 72 38 60 Z" fill="#ffffff" />
      <path d="M48 66 Q54 61 60 66 Q66 61 72 66 Q66 71 60 68 Q54 71 48 66 Z" fill="#eeeeee" />
      <circle cx="60" cy="63" r="3.4" fill="#e98b78" />
      {/* hat */}
      <path d="M38 46 C40 22 62 12 80 18 C90 22 95 30 95 40 L84 46 Z" fill="#d62b2b" />
      <rect x="36" y="40" width="48" height="10" rx="5" fill="#ffffff" />
      <circle cx="94" cy="42" r="6" fill="#ffffff" />
    </svg>
  );
}
