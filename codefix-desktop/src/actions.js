// Royalman CodeFix desktop: does the steps Claude asks for (Claude's computer-use toolset) with the mouse and keyboard.
// Kept apart from Electron so it can be tested with a pretend mouse and keyboard.
//   input:   { send(line) → Promise<"ok ..."> } — the Windows helper (input.ps1)
//   capture: { shot() → { data, type, w, h }, zoom([x0,y0,x1,y1]) → { data, type } } — screenshots, already the right size
//   screen:  { w, h } — the size Claude sees (the screenshot size); the helper works in 0..65535 across the main screen
"use strict";

const EXT = 1;
const NAMED = {
  return: 0x0d, enter: 0x0d, tab: 0x09, escape: 0x1b, esc: 0x1b, backspace: 0x08, space: 0x20, " ": 0x20,
  delete: [0x2e, EXT], del: [0x2e, EXT], insert: [0x2d, EXT], home: [0x24, EXT], end: [0x23, EXT],
  page_up: [0x21, EXT], pageup: [0x21, EXT], prior: [0x21, EXT], page_down: [0x22, EXT], pagedown: [0x22, EXT], next: [0x22, EXT],
  left: [0x25, EXT], up: [0x26, EXT], right: [0x27, EXT], down: [0x28, EXT],
  ctrl: 0x11, control: 0x11, control_l: 0x11, control_r: [0xa3, EXT], shift: 0x10, shift_l: 0x10, shift_r: 0xa1, alt: 0x12, alt_l: 0x12, alt_r: [0xa5, EXT],
  super: [0x5b, EXT], super_l: [0x5b, EXT], win: [0x5b, EXT], windows: [0x5b, EXT], cmd: [0x5b, EXT], meta: [0x5b, EXT],
  menu: [0x5d, EXT], print: 0x2c, printscreen: 0x2c, capslock: 0x14, caps_lock: 0x14, pause: 0x13,
  minus: 0xbd, plus: 0xbb, equal: 0xbb, comma: 0xbc, period: 0xbe, slash: 0xbf, backslash: 0xdc, semicolon: 0xba,
  apostrophe: 0xde, grave: 0xc0, bracketleft: 0xdb, bracketright: 0xdd,
  ";": 0xba, "=": 0xbb, ",": 0xbc, "-": 0xbd, ".": 0xbe, "/": 0xbf, "`": 0xc0, "[": 0xdb, "\\": 0xdc, "]": 0xdd, "'": 0xde,
};
for (let i = 1; i <= 24; i++) NAMED[`f${i}`] = 0x6f + i;
for (let i = 0; i <= 9; i++) NAMED[`kp_${i}`] = 0x60 + i;

/** "ctrl+shift+t" → [{ vk, ext }] (modifiers first), or null for a name it doesn't know. */
function keysOf(combo) {
  const parts = String(combo).trim().split(/\s*\+\s*/).filter(Boolean);
  if (!parts.length) return null;
  const out = [];
  for (const raw of parts) {
    const k = raw.toLowerCase();
    let v = NAMED[k];
    if (v == null && /^[a-z0-9]$/.test(k)) v = k.toUpperCase().charCodeAt(0);
    if (v == null) return null;
    const [vk, ext] = Array.isArray(v) ? v : [v, 0];
    out.push({ vk, ext: !!ext });
  }
  return out;
}

// Numbers that look like a card or bank account are never typed, whatever the screen or the job says.
const PRIVATE = /(?:\d[ -]?){12,19}/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clampSec = (s, max) => Math.max(0, Math.min(max, Number(s) || 0));

function createRunner({ input, capture, screen, onKeyEscape = () => {} }) {
  const norm = ([x, y]) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= screen.w || y >= screen.h) throw new Error(`(${x}, ${y}) is outside the screen (${screen.w} × ${screen.h})`);
    return [Math.round(((x + 0.5) / screen.w) * 65535), Math.round(((y + 0.5) / screen.h) * 65535)];
  };
  const ok = async (line) => { const r = await input.send(line); if (!/^ok\b/.test(r)) throw new Error(String(r).replace(/^err\s*/, "") || "the step didn't work"); return r; };
  const move = async (c) => { const [x, y] = norm(c); await ok(`move ${x} ${y}`); };
  const press = async (keys, down) => {
    for (const k of down ? keys : [...keys].reverse()) {
      if (k.vk === 0x1b && down) onKeyEscape();
      await ok(`key ${k.vk} ${down ? "down" : "up"} ${k.ext ? 1 : 0}`);
    }
  };
  const mods = (text) => {
    if (!text) return [];
    const k = keysOf(text);
    if (!k) throw new Error(`I don't know the key "${text}"`);
    return k;
  };
  const click = async (inp, button, count) => {
    const held = mods(inp.text);
    if (inp.coordinate) await move(inp.coordinate);
    await press(held, true);
    try { for (let i = 0; i < count; i++) { await ok(`btn ${button} down`); await ok(`btn ${button} up`); if (i < count - 1) await sleep(40); } }
    finally { await press(held, false); }
  };
  const text = (t) => ({ type: "text", text: t });

  // One step → { ok, text?, image? }. A step it can't do is { ok: false, text: why }.
  async function run(name, inp = {}) {
    try {
      switch (name) {
        case "screenshot": { const s = await capture.shot(); return { ok: true, image: { data: s.data, type: s.type } }; }
        case "zoom": {
          const r = inp.region;
          if (!Array.isArray(r) || r.length !== 4 || !(r[2] > r[0] && r[3] > r[1])) throw new Error("zoom needs a region [x0, y0, x1, y1]");
          const z = await capture.zoom(r); return { ok: true, image: { data: z.data, type: z.type } };
        }
        case "left_click": await click(inp, "left", 1); break;
        case "right_click": await click(inp, "right", 1); break;
        case "middle_click": await click(inp, "middle", 1); break;
        case "double_click": await click(inp, "left", 2); break;
        case "triple_click": await click(inp, "left", 3); break;
        case "mouse_move": if (!inp.coordinate) throw new Error("mouse_move needs a coordinate"); await move(inp.coordinate); break;
        case "left_mouse_down": await ok("btn left down"); break;
        case "left_mouse_up": await ok("btn left up"); break;
        case "left_click_drag": {
          if (!inp.start_coordinate || !inp.coordinate) throw new Error("a drag needs a start and an end");
          const held = mods(inp.text);
          await move(inp.start_coordinate); await press(held, true);
          try {
            await ok("btn left down");
            const [x0, y0] = inp.start_coordinate, [x1, y1] = inp.coordinate;
            for (let i = 1; i <= 8; i++) { await move([x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8]); await sleep(15); }
            await ok("btn left up");
          } finally { await press(held, false); }
          break;
        }
        case "cursor_position": {
          const [, px, py] = (await ok("pos")).split(" ").map(Number);
          const [, sw, sh] = (await ok("size")).split(" ").map(Number);
          return { ok: true, text: `X=${Math.round((px / sw) * screen.w)}, Y=${Math.round((py / sh) * screen.h)}` };
        }
        case "scroll": {
          const dir = String(inp.scroll_direction ?? "down").toLowerCase();
          const n = Math.max(1, Math.min(30, Math.round(Number(inp.scroll_amount) || 3)));
          const held = mods(inp.text);
          if (inp.coordinate) await move(inp.coordinate);
          await press(held, true);
          try { await ok(`wheel ${dir === "up" || dir === "right" ? n : -n} ${dir === "left" || dir === "right" ? "h" : "v"}`); }
          finally { await press(held, false); }
          break;
        }
        case "type": {
          const t = String(inp.text ?? "");
          if (!t) throw new Error("nothing to type");
          if (PRIVATE.test(t)) return { ok: false, text: "CodeFix doesn't type card or bank numbers. Ask the customer to type this part themselves." };
          await ok(`text ${Buffer.from(t.slice(0, 5000), "utf8").toString("base64")}`);
          break;
        }
        case "key": {
          const keys = keysOf(inp.text);
          if (!keys) throw new Error(`I don't know the key "${inp.text}"`);
          const times = Math.max(1, Math.min(100, Math.round(Number(inp.repeat) || 1)));
          for (let i = 0; i < times; i++) { await press(keys, true); await press(keys, false); if (times > 1) await sleep(25); }
          break;
        }
        case "hold_key": {
          const keys = keysOf(inp.text);
          if (!keys) throw new Error(`I don't know the key "${inp.text}"`);
          await press(keys, true);
          try { await sleep(clampSec(inp.duration, 10) * 1000); } finally { await press(keys, false); }
          break;
        }
        case "wait": await sleep(clampSec(inp.duration, 30) * 1000); break;
        default: return { ok: false, text: `CodeFix can't do "${name}" yet.` };
      }
      return { ok: true, text: "OK" };
    } catch (e) { return { ok: false, text: e.message || "the step didn't work" }; }
  }

  // A turn's steps in order; after the first one that fails, the rest are left (the server marks them not done).
  // stopped() is checked before each step. The last step's result gets a fresh screenshot, so Claude sees what happened.
  async function runAll(actions, { stopped = () => false, onStep = () => {}, settle = 700 } = {}) {
    const results = [];
    for (const a of actions) {
      if (stopped()) break;
      onStep(a, "running");
      const r = await run(a.name, a.input);
      results.push({ id: a.id, ...r });
      onStep(a, r.ok ? "done" : "failed", r);
      if (!r.ok) break;
    }
    const last = results.at(-1);
    if (last && last.ok && !last.image && !stopped()) {
      await sleep(settle);
      try { const s = await capture.shot(); last.image = { data: s.data, type: s.type }; } catch { /* the text result is enough */ }
    }
    return results;
  }
  return { run, runAll };
}

/** A screenshot size Claude accepts: the long edge at most 2576 and at most 4784 tiles of 28 px; aimed at about 1366 × 768. */
function shotSize(w, h, target = 1366 * 768) {
  let s = Math.min(1, Math.sqrt(target / (w * h)), 2576 / Math.max(w, h));
  let W = Math.max(1, Math.round(w * s)), H = Math.max(1, Math.round(h * s));
  while (Math.ceil(W / 28) * Math.ceil(H / 28) > 4784) { s *= 0.97; W = Math.round(w * s); H = Math.round(h * s); }
  return { w: W, h: H };
}

// "super+e" → "Win+E", "ctrl+shift+t" → "Ctrl+Shift+T", "Return" → "Enter".
const LABEL = { super: "Win", super_l: "Win", win: "Win", windows: "Win", cmd: "Win", meta: "Win", ctrl: "Ctrl", control: "Ctrl", alt: "Alt", shift: "Shift", return: "Enter", escape: "Esc", page_up: "Page Up", page_down: "Page Down", backspace: "Backspace" };
const keyLabel = (combo) => String(combo ?? "").split("+").map((k) => LABEL[k.trim().toLowerCase()] ?? (k.trim().length === 1 ? k.trim().toUpperCase() : k.trim())).join("+");

/** Steps in plain words for the timeline. */
function describe(a) {
  const i = a.input ?? {}, at = i.coordinate ? ` at ${i.coordinate[0]}, ${i.coordinate[1]}` : "";
  switch (a.name) {
    case "screenshot": return "Look at the screen";
    case "zoom": return "Look closer at part of the screen";
    case "left_click": return `Click${at}`;
    case "right_click": return `Right-click${at}`;
    case "middle_click": return `Middle-click${at}`;
    case "double_click": return `Double-click${at}`;
    case "triple_click": return `Triple-click${at}`;
    case "left_click_drag": return "Drag";
    case "mouse_move": return `Move the mouse${at}`;
    case "left_mouse_down": return "Press the mouse button";
    case "left_mouse_up": return "Let go of the mouse button";
    case "cursor_position": return "Check where the mouse is";
    case "scroll": return `Scroll ${i.scroll_direction ?? "down"}`;
    case "type": { const t = String(i.text ?? ""); return `Type "${t.length > 40 ? t.slice(0, 40) + "…" : t}"`; }
    case "key": return `Press ${keyLabel(i.text)}${i.repeat > 1 ? ` × ${i.repeat}` : ""}`;
    case "hold_key": return `Hold ${keyLabel(i.text)}`;
    case "wait": return "Wait a moment";
    default: return a.name;
  }
}

module.exports = { keysOf, createRunner, shotSize, describe, PRIVATE };
