// Functions that run INSIDE the web page (chrome.scripting.executeScript sends their source to the tab), only when the
// customer presses a CodeFix button. Each must be self-contained: no outside variables or helpers.

// 📄 The page's HTML (big scripts and icons trimmed), broken images, failed files, JavaScript errors.
// Starts catching errors the first time, so a second read also shows what broke when the customer clicked something.
function readThePage(maxChars) {
  const w = window;
  const firstLook = !w.__codefix;
  if (firstLook) {
    w.__codefix = [];
    const keep = (t) => { if (w.__codefix.length < 30) w.__codefix.push(String(t).slice(0, 400)); };
    w.addEventListener("error", (e) => keep(e.message ? `${e.message} (${e.filename || ""}:${e.lineno || ""})` : `could not load ${e.target?.src || e.target?.href || "a file"}`), true);
    w.addEventListener("unhandledrejection", (e) => keep(`unhandled promise: ${e.reason?.message || e.reason}`));
    const ce = console.error.bind(console);
    console.error = (...a) => { keep(a.map((x) => (x && x.message) || String(x)).join(" ")); ce(...a); };
  }
  const clone = document.documentElement.cloneNode(true);
  clone.querySelectorAll("[data-codefix]").forEach((n) => n.remove());
  clone.querySelectorAll("script").forEach((s) => { if (s.textContent.length > 3000) s.textContent = s.textContent.slice(0, 3000) + "\n/* …the rest of this script was left out… */"; });
  clone.querySelectorAll("svg").forEach((s) => { if (s.outerHTML.length > 1500) s.innerHTML = "<!-- icon -->"; });
  let html = "<!DOCTYPE html>\n" + clone.outerHTML.replace(/data:[^"')\s]{200,}/g, "data:…");
  if (html.length > maxChars) html = html.slice(0, maxChars) + "\n<!-- …the page was cut here (too long) -->";
  const notes = [];
  const broken = [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.currentSrc || i.src).slice(0, 10);
  if (broken.length) notes.push("Images that don't load: " + broken.join(", "));
  const failed = performance.getEntriesByType("resource").filter((r) => r.responseStatus >= 400).map((r) => `${r.responseStatus} ${r.name}`).slice(0, 10);
  if (failed.length) notes.push("Files that failed to load: " + failed.join(", "));
  const noAlt = [...document.images].filter((i) => !i.hasAttribute("alt")).length;
  if (noAlt) notes.push(`${noAlt} images have no alt text`);
  if (!document.querySelector('meta[name="viewport"]')) notes.push("No viewport meta tag (the page may not fit phones)");
  if (w.__codefix.length) notes.push("JavaScript errors on the page:\n" + w.__codefix.join("\n"));
  notes.push(`Screen: ${innerWidth}×${innerHeight}`);
  const links = [...document.querySelectorAll("a[href]")].map((a) => a.href).slice(0, 400);
  return { url: location.href, title: document.title, html, notes: notes.join("\n").slice(0, 2000), firstLook, links };
}

// 🎯 The customer clicks one part of the page; it comes back with its HTML, a CSS selector and its current styles.
// Esc (or two minutes) cancels. Clicks while picking don't reach the page.
function pickOnPage() {
  return new Promise((resolve) => {
    if (window.__cfxPickDone) window.__cfxPickDone(null);
    const box = document.createElement("div"), tip = document.createElement("div");
    box.setAttribute("data-codefix", ""); tip.setAttribute("data-codefix", "");
    box.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #f5b301;background:rgba(245,179,1,.18);border-radius:3px;left:0;top:0;width:0;height:0";
    tip.style.cssText = "position:fixed;z-index:2147483647;left:50%;top:10px;transform:translateX(-50%);background:#0b1530;color:#fff;font:600 13px/1.4 system-ui,sans-serif;padding:8px 14px;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.35);pointer-events:none;white-space:nowrap";
    tip.textContent = "CodeFix: click the part you want fixed (Esc to cancel)";
    document.documentElement.append(box, tip);
    let cur = null, over = false;
    const describe = (el) => {
      const parts = [];
      for (let n = el; n && n.nodeType === 1 && n !== document.documentElement && parts.length < 5; n = n.parentElement) {
        if (n.id && /^[A-Za-z][\w-]*$/.test(n.id)) { parts.unshift("#" + n.id); break; }
        let s = n.tagName.toLowerCase();
        const cls = [...n.classList].filter((c) => /^[A-Za-z_-][\w-]*$/.test(c)).slice(0, 2);
        if (cls.length) s += "." + cls.join(".");
        const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [];
        if (same.length > 1 && !cls.length) s += `:nth-of-type(${same.indexOf(n) + 1})`;
        parts.unshift(s);
        if (n.tagName === "BODY") break;
      }
      return parts.join(" > ");
    };
    const move = (e) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (!el || el === box || el === tip || el === document.documentElement) return;
      cur = el;
      const r = el.getBoundingClientRect();
      Object.assign(box.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    };
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    const done = (v) => {
      if (over) return; over = true;
      for (const [t, f] of handlers) window.removeEventListener(t, f, true);
      box.remove(); tip.remove(); window.__cfxPickDone = null; clearTimeout(timer);
      resolve(v);
    };
    const click = (e) => {
      stop(e);
      if (!cur) move(e);
      const el = cur; if (!el) return;
      const cs = getComputedStyle(el), r = el.getBoundingClientRect();
      let html = el.outerHTML;
      if (html.length > 8000) html = html.slice(0, 8000) + "\n<!-- …cut here (too long) -->";
      const props = ["display", "position", "width", "height", "margin", "padding", "font-family", "font-size", "font-weight", "line-height", "color", "background-color", "background-image", "border", "border-radius", "box-shadow", "text-align", "flex-direction", "justify-content", "align-items", "gap", "overflow", "z-index", "opacity", "cursor"];
      const parent = el.parentElement && el.parentElement !== document.body ? el.parentElement.cloneNode(false).outerHTML : "";
      done({ selector: describe(el), tag: el.tagName.toLowerCase(), text: (el.innerText || el.getAttribute("alt") || "").trim().replace(/\s+/g, " ").slice(0, 60),
        html, parent, styles: props.map((p) => `${p}: ${cs.getPropertyValue(p)}`).join("; "), size: `${Math.round(r.width)}×${Math.round(r.height)}`,
        url: location.href, screen: `${innerWidth}×${innerHeight}` });
    };
    const key = (e) => { if (e.key === "Escape") { stop(e); done(null); } };
    const handlers = [["mousemove", move], ["click", click], ["keydown", key], ["mousedown", stop], ["mouseup", stop], ["pointerdown", stop], ["pointerup", stop], ["touchstart", stop]];
    for (const [t, f] of handlers) window.addEventListener(t, f, true);
    window.__cfxPickDone = done;
    const timer = setTimeout(() => done(null), 120_000);
  });
}

// 📱 Run in the phone-size window: what sticks out sideways, text too small to read, buttons too small to tap.
function phoneCheck() {
  const W = document.documentElement.clientWidth;
  const out = [`Phone screen: ${innerWidth}×${innerHeight} CSS pixels`];
  const vp = document.querySelector('meta[name="viewport"]');
  if (!vp) out.push("No viewport meta tag: phones show the desktop page shrunk down");
  else if (!/width\s*=\s*device-width/i.test(vp.content)) out.push(`The viewport tag is "${vp.content}" (it should have width=device-width)`);
  const sw = document.documentElement.scrollWidth;
  if (sw > W + 2) out.push(`The page is ${sw}px wide on a ${W}px screen, so it scrolls sideways`);
  const name = (el) => el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + ([...el.classList].slice(0, 2).map((c) => "." + c).join("")) + ((el.innerText || "").trim() ? ` "${el.innerText.trim().replace(/\s+/g, " ").slice(0, 30)}"` : "");
  const wide = [], small = [], taps = [];
  for (const el of document.body ? document.body.querySelectorAll("*") : []) {
    if (el.closest("[data-codefix]")) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.position === "fixed") continue;
    if (r.right > W + 2 && r.width > 40 && wide.length < 12) {
      const p = el.parentElement?.getBoundingClientRect();
      if (!p || p.right <= W + 2 || el.parentElement === document.body) wide.push(`${name(el)} is ${Math.round(r.width)}px wide and ends at ${Math.round(r.right)}px`);
    }
    if (small.length < 10 && parseFloat(cs.fontSize) < 12 && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 2)) small.push(`${name(el)}: text is ${cs.fontSize}`);
    if (taps.length < 10 && el.matches("a[href],button,input:not([type=hidden]),select,textarea,[role=button]") && (r.width < 32 || r.height < 32) && r.top < 4000) taps.push(`${name(el)}: ${Math.round(r.width)}×${Math.round(r.height)}px`);
  }
  if (wide.length) out.push("Sticks out past the screen edge:\n" + wide.join("\n"));
  if (small.length) out.push("Text too small to read on a phone (under 12px):\n" + small.join("\n"));
  if (taps.length) out.push("Too small to tap with a finger (under 32px):\n" + taps.join("\n"));
  if (out.length === 1) out.push("No layout problems found by measuring: the page fits the phone screen.");
  return out.join("\n").slice(0, 3500);
}

// ⚡ How the page loaded: timings, biggest and slowest files, oversized pictures, scripts that block the page.
function speedRead() {
  return new Promise((resolve) => {
    let lcp = null;
    try { new PerformanceObserver((l) => { const e = l.getEntries().at(-1); if (e) lcp = e; }).observe({ type: "largest-contentful-paint", buffered: true }); } catch {}
    setTimeout(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const res = performance.getEntriesByType("resource");
      const size = (r) => r.transferSize || r.encodedBodySize || 0;
      const kb = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.round(b / 1024) + " KB");
      const short = (u) => String(u).slice(0, 140);
      const lines = [];
      if (nav) lines.push(`Server answered in ${Math.round(nav.responseStart - nav.requestStart)} ms; page usable (DOMContentLoaded) at ${Math.round(nav.domContentLoadedEventEnd)} ms; fully loaded at ${Math.round(nav.loadEventEnd)} ms`);
      if (lcp) {
        const el = lcp.element;
        const what = lcp.url ? short(lcp.url) : el ? `<${el.tagName.toLowerCase()}> "${(el.innerText || "").trim().slice(0, 40)}"` : "the main content";
        lines.push(`Main content (LCP) showed at ${Math.round(lcp.startTime)} ms: ${what}`);
      }
      const total = res.reduce((n, r) => n + size(r), 0) + (nav ? size(nav) : 0);
      const types = {};
      for (const r of res) { const t = r.initiatorType || "other"; (types[t] ??= { n: 0, b: 0 }); types[t].n++; types[t].b += size(r); }
      lines.push(`${res.length + 1} files, ${kb(total)} in all (files from other websites may show 0 KB): ` + Object.entries(types).map(([t, v]) => `${t} ${v.n} (${kb(v.b)})`).join(", "));
      const big = [...res].filter((r) => size(r) > 50 * 1024).sort((a, b) => size(b) - size(a)).slice(0, 10).map((r) => `${kb(size(r))} ${r.initiatorType} ${short(r.name)} (${Math.round(r.duration)} ms)`);
      if (big.length) lines.push("Biggest files:\n" + big.join("\n"));
      const slow = [...res].filter((r) => r.duration > 800).sort((a, b) => b.duration - a.duration).slice(0, 6).map((r) => `${Math.round(r.duration)} ms ${short(r.name)}`);
      if (slow.length) lines.push("Slowest files:\n" + slow.join("\n"));
      const imgs = [...document.images];
      const oversized = imgs.filter((i) => i.naturalWidth > 600 && i.clientWidth && i.naturalWidth > i.clientWidth * 2).slice(0, 8).map((i) => `${short(i.currentSrc || i.src)} is ${i.naturalWidth}×${i.naturalHeight} but shown at ${i.clientWidth}×${i.clientHeight}`);
      if (oversized.length) lines.push("Pictures much bigger than they are shown:\n" + oversized.join("\n"));
      const lazy = imgs.filter((i) => i.getBoundingClientRect().top > innerHeight && i.loading !== "lazy").length;
      if (lazy) lines.push(`${lazy} pictures below the first screen load straight away (no loading="lazy")`);
      const unsized = imgs.filter((i) => !i.getAttribute("width") || !i.getAttribute("height")).length;
      if (unsized) lines.push(`${unsized} pictures have no width/height (the page jumps while loading)`);
      const blocking = [...document.querySelectorAll("head script[src]:not([async]):not([defer]):not([type=module])")].map((s) => short(s.src)).slice(0, 8);
      if (blocking.length) lines.push("Scripts in <head> that stop the page showing until they load (no defer/async):\n" + blocking.join("\n"));
      const css = document.querySelectorAll('link[rel="stylesheet"]').length;
      if (css > 4) lines.push(`${css} separate stylesheet files`);
      const fonts = res.filter((r) => /\.(woff2?|ttf|otf|eot)(\?|$)/i.test(r.name)).length;
      if (fonts > 4) lines.push(`${fonts} font files`);
      resolve(lines.join("\n").slice(0, 4000));
    }, 400);
  });
}

// 🔎 Look around the website, like VS Code 0.8.0 does in a project: list the page's own files (scripts, styles, links),
// read one of them, or search the page and its own scripts and styles. Same website only, read-only, never secret files.
async function siteLook(asks) {
  const SECRET = /(^|\/)(\.env[\w.-]*|[^/]*\.(?:pem|key|p12|pfx)|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.json)?|secrets?\.(?:json|ya?ml|toml)|\.git(?:\/|$)|\.npmrc|\.htpasswd|wp-config\.php)$/i;
  const here = location.origin;
  const own = (u) => { try { const x = new URL(u, location.href); return x.origin === here ? x : null; } catch { return null; } };
  const files = () => {
    const seen = new Map();
    const put = (u, kind) => { const x = own(u); if (x && !seen.has(x.pathname)) seen.set(x.pathname, kind); };
    document.querySelectorAll("script[src]").forEach((s) => put(s.getAttribute("src"), "script"));
    document.querySelectorAll("link[rel~=stylesheet][href]").forEach((l) => put(l.getAttribute("href"), "style"));
    document.querySelectorAll("a[href]").forEach((a) => put(a.getAttribute("href"), "page"));
    return [...seen.entries()].map(([path, kind]) => ({ path, kind }));
  };
  const get = async (path) => {
    const x = own(path); if (!x) throw new Error("only files on this website can be read");
    if (SECRET.test(x.pathname)) throw new Error("it can hold passwords or keys");
    const r = await fetch(x.href, { credentials: "same-origin", signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`the website answered ${r.status}`);
    const type = r.headers.get("content-type") || "";
    if (!/text|javascript|json|xml|css|html/i.test(type)) throw new Error("not a text file");
    return { url: x.pathname + x.search, text: (await r.text()).slice(0, 400000) };
  };
  const out = [], steps = [];
  for (const a of (asks || []).slice(0, 6)) {
    const arg = String(a.arg || "").trim();
    try {
      if (a.op === "list") {
        const dir = arg === "." || arg === "/" ? "" : "/" + arg.replace(/^\.?\/+|\/+$/g, "");
        const list = files().filter((f) => !dir || f.path.startsWith(dir + "/") || f.path === dir).slice(0, 200);
        steps.push({ what: `Listed this website's ${dir ? dir + " " : ""}files`, n: list.length, miss: !list.length });
        out.push(`list: ${arg || "."}\n(the files this page uses, and its links, on ${here})\n` + (list.length ? list.map((f) => `${f.path} (${f.kind})`).join("\n") : "(nothing)"));
      } else if (a.op === "read") {
        const m = /^(.+?)(?::(\d+)(?:-(\d+))?)?$/.exec(arg);
        const f = await get(m[1]);
        const lines = f.text.split(/\r?\n/);
        const from = m[2] ? Math.max(1, Number(m[2])) : 1, to = Math.min(lines.length, m[3] ? Number(m[3]) : m[2] ? from + 80 : 600);
        steps.push({ what: `Read ${f.url}${m[2] || lines.length > 600 ? ` (lines ${from}–${to})` : ""}`, n: to - from + 1 });
        out.push(`read: ${f.url} (lines ${from}-${to} of ${lines.length}, as the website sends it)\n` + lines.slice(from - 1, to).map((l, i) => `${from + i}| ${l.slice(0, 400)}`).join("\n").slice(0, 40000));
      } else if (a.op === "search") {
        const q = arg.slice(0, 120), low = q.toLowerCase(), hits = [];
        const scan = (name, text) => text.split(/\r?\n/).forEach((line, i) => { if (hits.length < 40 && line.toLowerCase().includes(low)) hits.push(`${name}:${i + 1}: ${line.trim().slice(0, 200)}`); });
        scan(location.pathname || "/", document.documentElement.outerHTML);
        for (const f of files().filter((x) => x.kind !== "page").slice(0, 15)) {
          if (hits.length >= 40) break;
          try { const g = await get(f.path); if (g.text.toLowerCase().includes(low)) scan(g.url, g.text); } catch {}
        }
        steps.push({ what: `Searched this page and its files for “${q}”`, n: hits.length });
        out.push(`search: ${q}\n${hits.length ? hits.join("\n") : "(nothing found)"}`);
      }
    } catch (e) {
      steps.push({ what: `Couldn't ${a.op} ${arg} (${e.message})`, n: 0, miss: true });
      out.push(`${a.op}: ${arg}\n(${e.message})`);
    }
  }
  return { text: out.join("\n\n"), steps };
}
