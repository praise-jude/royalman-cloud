"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { season } from "./season-greeting";

// CodeFix AI's spoken welcome (about a minute): who Royalman Cloud is and what we offer, in a warm Nigerian voice.
// Browsers don't let a page talk before the visitor has tapped or pressed a key, so on a first visit a welcome
// bubble shows straight away and the voice starts on the visitor's first tap anywhere (or at once, if the browser
// allows it). It plays by itself only once per visitor; after that a small "Listen" button stays in the corner.
// Stop is always one tap away. The sound file (≈350 KB) loads only when it is about to play.
const KEY = "rc_voice_welcome";
const SRC = "/voice/welcome.mp3";
const HIDE = ["/account", "/checkout", "/pay", "/cart", "/admin", "/login", "/register", "/reset-password", "/forgot-password"];

export function VoiceWelcome() {
  const path = usePathname();
  const audio = useRef<HTMLAudioElement | null>(null);
  const unlisten = useRef<() => void>(() => {}); // removes the "first tap starts it" listeners
  const [mounted, setMounted] = useState(false);
  const [bubble, setBubble] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [raised, setRaised] = useState(false); // above Father Christmas while the season's greeting is showing
  const hidden = HIDE.some((p) => path === p || path.startsWith(p + "/"));

  const remember = () => { try { localStorage.setItem(KEY, "1"); } catch { /* private mode */ } };
  const player = () => {
    if (!audio.current) {
      const a = new Audio(SRC);
      a.onplay = () => setPlaying(true);
      a.onpause = () => setPlaying(false);
      a.onended = () => { setPlaying(false); setProgress(0); };
      a.ontimeupdate = () => setProgress(a.duration ? a.currentTime / a.duration : 0);
      audio.current = a;
    }
    return audio.current;
  };
  const play = () => {
    const a = player();
    if (a.ended) a.currentTime = 0;
    return a.play().then(() => { setBubble(false); remember(); unlisten.current(); return true; }, () => false);
  };
  const stop = () => { unlisten.current(); audio.current?.pause(); setBubble(false); remember(); };

  useEffect(() => {
    // Placed once, before it first shows (above Father Christmas in the season), so it never moves while the page
    // loads; Google counts a moving element against the website's speed score.
    setRaised(!!season());
    setMounted(true);
    let first = true;
    try { first = localStorage.getItem(KEY) !== "1"; } catch { /* private mode: treat as first */ }
    if (!first || hidden) return;
    // Straight away: browsers that allow sound for this visitor (e.g. Chrome for sites they use often) play it now.
    void play();
    const t = setTimeout(() => {
      if (audio.current?.paused !== false) setBubble(true);
    }, 600);
    // Otherwise the visitor's first tap, click, touch (a finger scroll counts) or key anywhere on the page starts it.
    // iPhones only allow sound from some of these events, so it keeps listening until the voice has really started
    // (play() removes the listeners once it plays).
    const EVENTS = ["pointerdown", "pointerup", "touchend", "click", "keydown"] as const;
    const start = (e: Event) => {
      if ((e.target as Element | null)?.closest?.(".vw")) return;
      if (audio.current && !audio.current.paused) return;
      void play();
    };
    const off = () => EVENTS.forEach((n) => document.removeEventListener(n, start, true));
    unlisten.current = off;
    EVENTS.forEach((n) => document.addEventListener(n, start, true));
    return () => { clearTimeout(t); off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (hidden) audio.current?.pause(); }, [hidden]);
  useEffect(() => () => audio.current?.pause(), []);

  if (!mounted || hidden) return null;
  return (
    <div className={`vw${raised ? " vw-up" : ""}`} role="complementary" aria-label="Spoken welcome from CodeFix AI">
      {bubble && !playing && (
        <div className="vw-bubble">
          <button className="vw-x" onClick={stop} aria-label="No thanks">×</button>
          <b>👋 Welcome to Royalman Cloud!</b>
          <span>I&apos;m CodeFix AI. Let me tell you what we do — about one minute.</span>
          <button className="vw-play" onClick={() => void play()}>▶ Listen</button>
        </div>
      )}
      {playing ? (
        <button className="vw-btn vw-on" onClick={stop} aria-label="Stop CodeFix AI speaking" title="Stop">
          <span className="vw-bars" aria-hidden="true"><i /><i /><i /></span>
          <span className="vw-label">CodeFix AI is speaking · Stop</span>
          <span className="vw-progress" style={{ transform: `scaleX(${progress})` }} aria-hidden="true" />
        </button>
      ) : (
        <button className="vw-btn" onClick={() => void play()} aria-label="Listen to CodeFix AI tell you about Royalman Cloud" title="Listen to CodeFix AI">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M11 5 6 9H2v6h4l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" />
          </svg>
          <span className="vw-label">Listen</span>
        </button>
      )}
    </div>
  );
}
