// CodeFix works the page for the customer (like Claude in Chrome). These functions run INSIDE the web page, in the
// extension's own isolated world (chrome.scripting.executeScript sends their source), only while the customer has asked
// CodeFix to do something and allowed this website. Each must be self-contained: no outside variables or helpers.

// The parts of the page CodeFix can use, each numbered (data-cfx-id), plus the page's words. Password boxes are
// listed so CodeFix can ask the customer to fill them, but their contents are never read.
function agentRead() {
  const seen = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 2 && r.height > 2 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05; };
  // The words a person sees for it: its label first, the code name only when there is nothing else.
  const label = (el) => (el.getAttribute("aria-label") || (el.tagName !== "SELECT" && el.innerText)
    || (/submit|button|reset/.test(el.type) && el.value)
    || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.innerText) || el.closest("label")?.innerText
    || el.getAttribute("placeholder") || el.getAttribute("title") || el.querySelector?.("img[alt]")?.alt || el.getAttribute("name") || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const kindOf = (el) => {
    const t = el.tagName.toLowerCase(), role = el.getAttribute("role");
    if (t === "a") return "link";
    if (t === "select") return "dropdown";
    if (t === "textarea" || el.isContentEditable) return "text box";
    if (t === "input") return el.type === "password" ? "password box" : /checkbox|radio/.test(el.type) ? el.type : /submit|button|reset|image/.test(el.type) ? "button" : `${el.type || "text"} box`;
    return role || (t === "summary" ? "toggle" : "button");
  };
  document.querySelectorAll("[data-cfx-id]").forEach((e) => e.removeAttribute("data-cfx-id"));
  const all = [...document.querySelectorAll("a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=option],[role=switch],[contenteditable=true],[onclick],[tabindex='0']")].filter((el) => !el.closest("#cfx-agent-bar") && seen(el));
  const vh = innerHeight;
  // What is on the screen first, then the rest of the page.
  all.sort((a, b) => { const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); const ia = ra.bottom > 0 && ra.top < vh, ib = rb.bottom > 0 && rb.top < vh; return ia === ib ? ra.top - rb.top : ia ? -1 : 1; });
  const elements = [];
  for (const el of all.slice(0, 250)) {
    const id = elements.length + 1;
    el.setAttribute("data-cfx-id", String(id));
    const r = el.getBoundingClientRect(), kind = kindOf(el);
    const e = { id, kind, label: label(el) };
    if (el.tagName === "A") { try { const u = new URL(el.href); e.href = (u.origin === location.origin ? u.pathname + u.search : u.href).slice(0, 200); } catch {} }
    if (kind === "dropdown") e.value = (el.selectedOptions?.[0]?.text || "").slice(0, 80) + ` (options: ${[...el.options].slice(0, 15).map((o) => o.text.trim()).join(", ")})`.slice(0, 120);
    else if (/checkbox|radio/.test(kind)) e.value = el.checked ? "checked" : "not checked";
    else if (/box$/.test(kind) && kind !== "password box") e.value = String(el.value ?? el.textContent ?? "").slice(0, 80);
    if (!(r.bottom > 0 && r.top < vh)) e.off = true;
    if (!e.value) delete e.value;
    elements.push(e);
  }
  const text = (document.body?.innerText || "").replace(/\n{3,}/g, "\n\n").slice(0, 6000);
  return { url: location.href, title: document.title.slice(0, 200), text, elements };
}

// One step on the page. → { ok, what } or { ok: false, why }.
async function agentDo(action) {
  const el = action.id != null ? document.querySelector(`[data-cfx-id="${action.id}"]`) : null;
  const flash = (e) => { const o = e.style.outline, oo = e.style.outlineOffset; e.style.outline = "3px solid #d97757"; e.style.outlineOffset = "2px"; setTimeout(() => { e.style.outline = o; e.style.outlineOffset = oo; }, 1200); };
  const name = (e) => (e.getAttribute("aria-label") || (e.tagName !== "SELECT" && e.innerText) || (e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)?.innerText) || e.closest("label")?.innerText
    || e.getAttribute("placeholder") || e.getAttribute("name") || e.tagName.toLowerCase()).replace(/\s+/g, " ").trim().slice(0, 60);
  window.__cfxLook = 0; // the look-around sweep stops: CodeFix knows what to use now
  if (action.id != null && !el) return { ok: false, why: "that part isn't on the page any more" };
  // A visible cursor that glides to each part before CodeFix uses it, with the part's name beside it, so a learner can follow along.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const cursor = () => {
    let c = document.getElementById("cfx-cursor");
    if (c) return c;
    c = document.createElement("div"); c.id = "cfx-cursor"; c.setAttribute("aria-hidden", "true");
    c.style.cssText = `position:fixed;left:${innerWidth / 2}px;top:${innerHeight / 2}px;z-index:2147483647;pointer-events:none;transition:left .7s cubic-bezier(.4,0,.2,1),top .7s cubic-bezier(.4,0,.2,1)`;
    const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
    for (const [k, v] of Object.entries({ width: 26, height: 30, viewBox: "0 0 26 30" })) svg.setAttribute(k, v);
    svg.style.cssText = "display:block;filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))";
    for (const [k, v] of Object.entries({ d: "M2 2 L2 24 L8 18.5 L12.5 28 L16.5 26.2 L12 17 L20 17 Z", fill: "#d97757", stroke: "#fff", "stroke-width": 2, "stroke-linejoin": "round" })) path.setAttribute(k, v);
    svg.append(path);
    const tag = document.createElement("span");
    tag.style.cssText = "position:absolute;left:24px;top:22px;white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis;background:#1f1e1c;color:#fff;padding:4px 9px;border-radius:7px;font:600 13px/1.2 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;box-shadow:0 3px 10px rgba(0,0,0,.3)";
    c.append(svg, tag);
    document.documentElement.append(c);
    return c;
  };
  const say = (c, label) => { c.lastChild.textContent = label || ""; c.lastChild.style.display = label ? "" : "none"; };
  // Step by step, like a person: "Found: Sign up" while it goes there, then "Clicking: Sign up" when it arrives.
  const moveTo = async (e, label) => {
    const c = cursor();
    c.style.transition = "left .7s cubic-bezier(.4,0,.2,1),top .7s cubic-bezier(.4,0,.2,1)";
    const off = (() => { const r = e.getBoundingClientRect(); return r.bottom < 0 || r.top > innerHeight; })();
    if (off) { say(c, `Scrolling to: ${name(e)}`); await wait(300); }
    e.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
    await wait(off ? 650 : 300);
    const r = e.getBoundingClientRect();
    say(c, `Found: ${name(e)}`);
    c.style.left = `${Math.round(r.left + Math.min(r.width / 2, 40))}px`; c.style.top = `${Math.round(r.top + r.height / 2)}px`;
    await wait(750);
    say(c, label); await wait(350);
  };
  const ripple = () => {
    const c = document.getElementById("cfx-cursor"); if (!c) return;
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;border:3px solid #d97757;pointer-events:none;z-index:2147483646;transition:transform .5s ease-out,opacity .5s ease-out";
    d.style.left = c.style.left; d.style.top = c.style.top;
    document.documentElement.append(d);
    requestAnimationFrame(() => { d.style.transform = "scale(4)"; d.style.opacity = "0"; });
    setTimeout(() => d.remove(), 600);
  };
  // Boxes CodeFix never fills, whatever it was told: passwords, PINs, one-time codes, card and bank numbers, ID numbers.
  const PRIVATE = /pass(word)?|pwd|\bpin\b|otp|one.?time|verification code|security code|cvv|cvc|card.?(number|no)|cc-|iban|account.?(number|no)|routing|sort.?code|\bbvn\b|\bnin\b|\bssn\b|national.?id|tax.?id/i;
  const isPrivate = (e) => e.type === "password" || /^cc-|one-time-code|new-password|current-password/.test(e.autocomplete || "")
    || PRIVATE.test([e.name, e.id, e.getAttribute("aria-label"), e.placeholder, e.autocomplete, e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)?.innerText, e.closest("label")?.innerText].filter(Boolean).join(" "));
  const setValue = (e, text) => {
    if (e.tagName === "SELECT") {
      const want = String(text).toLowerCase().trim();
      const o = [...e.options].find((x) => x.text.trim().toLowerCase() === want || x.value.toLowerCase() === want) || [...e.options].find((x) => x.text.toLowerCase().includes(want));
      if (!o) return `"${text}" isn't one of the choices`;
      e.value = o.value;
    } else if (e.isContentEditable) e.textContent = text;
    else if (/checkbox|radio/.test(e.type)) return "a tick box is clicked, not filled";
    else Object.getOwnPropertyDescriptor(e.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value").set.call(e, text);
    e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); e.dispatchEvent(new Event("blur", { bubbles: true }));
    return null;
  };
  switch (action.do) {
    case "fill": {
      const filled = [], skipped = [], failed = [];
      for (const f of action.fields ?? []) {
        const e = document.querySelector(`[data-cfx-id="${f.id}"]`);
        if (!e) { failed.push(`#${f.id} isn't on the page`); continue; }
        if (isPrivate(e)) { skipped.push(name(e)); continue; }
        await moveTo(e, `Filling: ${name(e)}`); ripple();
        const err = setValue(e, f.text);
        if (err) failed.push(`${name(e)}: ${err}`); else { filled.push(name(e)); flash(e); }
      }
      const parts = [filled.length && `filled ${filled.length} (${filled.join(", ").slice(0, 160)})`, skipped.length && `left for you to type: ${skipped.join(", ")}`, failed.length && `couldn't fill ${failed.join("; ")}`].filter(Boolean);
      return filled.length ? { ok: true, what: parts.join(" · ") } : { ok: false, why: parts.join(" · ") || "nothing to fill" };
    }
    case "click": {
      await moveTo(el, `Clicking: ${name(el)}`); ripple(); flash(el); await wait(250);
      for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup"]) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
      el.click();
      return { ok: true, what: name(el) };
    }
    case "type": {
      if (isPrivate(el)) return { ok: false, why: "CodeFix never types passwords, PINs, codes or card numbers — please type that part yourself" };
      await moveTo(el, `Typing: ${name(el)}`); ripple(); el.focus(); flash(el);
      if (el.isContentEditable) { el.textContent = action.text; }
      else {
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? null : HTMLInputElement.prototype;
        if (!proto) return { ok: false, why: "that is a dropdown, not a box to type in" };
        const set = Object.getOwnPropertyDescriptor(proto, "value").set, text = String(action.text ?? "");
        // Short text appears letter by letter so it can be followed; long text goes in at once.
        if (text.length <= 60) for (let i = 1; i < text.length; i++) { set.call(el, text.slice(0, i)); el.dispatchEvent(new Event("input", { bubbles: true })); await wait(35); }
        set.call(el, text);
      }
      el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, what: name(el) };
    }
    case "select": {
      await moveTo(el, `Choosing: ${name(el)}`); ripple();
      if (el.tagName !== "SELECT") { el.click(); return { ok: true, what: name(el) }; }
      const want = String(action.text).toLowerCase().trim();
      const o = [...el.options].find((x) => x.text.trim().toLowerCase() === want || x.value.toLowerCase() === want) || [...el.options].find((x) => x.text.toLowerCase().includes(want));
      if (!o) return { ok: false, why: `"${action.text}" isn't one of the choices` };
      el.value = o.value; flash(el);
      el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, what: o.text.trim() };
    }
    case "enter": {
      const e = document.activeElement;
      if (!e || e === document.body) return { ok: false, why: "nothing is selected to press Enter in" };
      for (const t of ["keydown", "keypress", "keyup"]) e.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
      if (e.form) { if (e.form.requestSubmit) e.form.requestSubmit(); else e.form.submit(); }
      return { ok: true };
    }
    case "scroll": {
      const h = document.scrollingElement || document.documentElement, c = cursor();
      c.style.transition = "left .5s ease,top .5s ease";
      c.style.left = `${Math.round(innerWidth / 2)}px`; c.style.top = `${Math.round(action.where === "up" || action.where === "top" ? innerHeight * 0.2 : innerHeight * 0.8)}px`;
      say(c, action.where === "up" || action.where === "top" ? "Scrolling up to look" : "Scrolling down to look further"); await wait(600);
      if (action.where === "top") scrollTo({ top: 0 }); else if (action.where === "bottom") scrollTo({ top: h.scrollHeight });
      else scrollBy({ top: (action.where === "up" ? -0.8 : 0.8) * innerHeight, behavior: "smooth" });
      await wait(700);
      return { ok: true };
    }
    default: return { ok: false, why: "unknown step" };
  }
}

// While CodeFix decides what to do, the cursor looks around the screen step by step, like a person searching: it goes
// over the buttons, links and boxes in view, top to bottom, with "Looking: …" beside it and a light outline on each.
// It stops as soon as CodeFix acts (agentDo), the job stops, or after a while. Runs after the screenshot is taken.
async function agentLook() {
  const id = Date.now(); window.__cfxLook = id;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const going = () => window.__cfxLook === id && document.getElementById("cfx-agent-bar");
  if (!going()) return false;
  let c = document.getElementById("cfx-cursor");
  if (!c) {
    c = document.createElement("div"); c.id = "cfx-cursor"; c.setAttribute("aria-hidden", "true");
    c.style.cssText = `position:fixed;left:${innerWidth / 2}px;top:${innerHeight / 2}px;z-index:2147483647;pointer-events:none`;
    const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
    for (const [k, v] of Object.entries({ width: 26, height: 30, viewBox: "0 0 26 30" })) svg.setAttribute(k, v);
    svg.style.cssText = "display:block;filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))";
    for (const [k, v] of Object.entries({ d: "M2 2 L2 24 L8 18.5 L12.5 28 L16.5 26.2 L12 17 L20 17 Z", fill: "#d97757", stroke: "#fff", "stroke-width": 2, "stroke-linejoin": "round" })) path.setAttribute(k, v);
    svg.append(path);
    const tag = document.createElement("span");
    tag.style.cssText = "position:absolute;left:24px;top:22px;white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis;background:#1f1e1c;color:#fff;padding:4px 9px;border-radius:7px;font:600 13px/1.2 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;box-shadow:0 3px 10px rgba(0,0,0,.3)";
    c.append(svg, tag); document.documentElement.append(c);
  }
  const say = (t) => { c.lastChild.textContent = t; c.lastChild.style.display = ""; };
  c.style.transition = "left .45s cubic-bezier(.4,0,.2,1),top .45s cubic-bezier(.4,0,.2,1)";
  say("Looking at the page…"); await wait(500);
  // The parts in view, top to bottom, at most 10, spread over the screen.
  const inView = [...document.querySelectorAll("[data-cfx-id]")].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 2; })
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top || a.getBoundingClientRect().left - b.getBoundingClientRect().left);
  const step = Math.max(1, Math.ceil(inView.length / 10)), pick = inView.filter((_, i) => i % step === 0).slice(0, 10);
  const name = (e) => (e.getAttribute("aria-label") || (e.tagName !== "SELECT" && e.innerText) || e.getAttribute("placeholder") || e.getAttribute("name") || e.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 50);
  for (let round = 0; round < 3 && going(); round++) {
    for (const e of pick) {
      if (!going()) return true;
      const r = e.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) continue;
      c.style.left = `${Math.round(r.left + Math.min(r.width / 2, 40))}px`; c.style.top = `${Math.round(r.top + r.height / 2)}px`;
      say(`Looking: ${name(e) || "this part"}`);
      const o = e.style.outline, oo = e.style.outlineOffset; e.style.outline = "2px dashed rgba(217,119,87,.8)"; e.style.outlineOffset = "2px";
      for (let t = 0; t < 11 && going(); t++) await wait(50); // stops at once when CodeFix acts, so no outline is left behind
      e.style.outline = o; e.style.outlineOffset = oo;
    }
    if (going()) { say("Thinking about the next step…"); await wait(900); }
  }
  return true;
}

// The orange "CodeFix is working here · Stop" bar and a glow around the page while CodeFix works (on = false removes it).
// Stop tells the side panel through the extension (chrome.runtime works in the isolated world).
function agentOverlay(on, label) {
  document.getElementById("cfx-agent-bar")?.remove(); document.getElementById("cfx-agent-glow")?.remove();
  if (!on) { window.__cfxLook = 0; document.getElementById("cfx-cursor")?.remove(); return true; }
  const glow = document.createElement("div"); glow.id = "cfx-agent-glow";
  glow.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483646;box-shadow:inset 0 0 0 3px #d97757,inset 0 0 22px rgba(217,119,87,.55);border-radius:2px";
  const bar = document.createElement("div"); bar.id = "cfx-agent-bar";
  bar.setAttribute("role", "status");
  bar.style.cssText = "position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:12px;padding:8px 8px 8px 16px;background:#c4643f;color:#fff;border-radius:12px;font:600 15px/1.2 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35)";
  const star = document.createElement("span"); star.textContent = "✳"; star.style.cssText = "font-size:18px;display:inline-block;animation:cfxspin 2.4s linear infinite";
  const text = document.createElement("span"); text.textContent = label || "CodeFix is working here";
  const stop = document.createElement("button"); stop.type = "button"; stop.textContent = "■  Stop";
  stop.style.cssText = "all:unset;cursor:pointer;background:#1f1e1c;color:#fff;padding:7px 14px;border-radius:8px;font:600 14px system-ui,sans-serif";
  stop.onclick = () => { try { chrome.runtime.sendMessage({ type: "codefix-agent-stop" }); } catch {} bar.remove(); glow.remove(); };
  const style = document.createElement("style"); style.textContent = "@keyframes cfxspin{to{transform:rotate(360deg)}}";
  bar.append(style, star, text, stop);
  document.documentElement.append(glow, bar);
  return true;
}
