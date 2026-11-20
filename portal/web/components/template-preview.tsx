"use client";
import { useEffect, useRef, useState } from "react";

// A live, scaled-down view of a template's desktop layout (1280×800) that fits its card. Clicks and scrolling are off.
export function TemplatePreview({ src, title }: { src: string; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.28);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setScale(el.clientWidth / 1280);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} style={{ position: "relative", aspectRatio: "16 / 10", overflow: "hidden", borderRadius: 10, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
      <iframe src={src} title={`${title} preview`} loading="lazy" tabIndex={-1} aria-hidden="true" scrolling="no"
        style={{ position: "absolute", top: 0, left: 0, width: 1280, height: 800, border: 0, transform: `scale(${scale})`, transformOrigin: "0 0", pointerEvents: "none", background: "#fff" }} />
    </div>
  );
}
