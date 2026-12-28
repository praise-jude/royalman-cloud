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
function agentDo(action) {
  const el = action.id != null ? document.querySelector(`[data-cfx-id="${action.id}"]`) : null;
  const flash = (e) => { const o = e.style.outline, oo = e.style.outlineOffset; e.style.outline = "3px solid #d97757"; e.style.outlineOffset = "2px"; setTimeout(() => { e.style.outline = o; e.style.outlineOffset = oo; }, 1200); };
  const name = (e) => (e.getAttribute("aria-label") || (e.tagName !== "SELECT" && e.innerText) || (e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)?.innerText) || e.closest("label")?.innerText
    || e.getAttribute("placeholder") || e.getAttribute("name") || e.tagName.toLowerCase()).replace(/\s+/g, " ").trim().slice(0, 60);
  if (action.id != null && !el) return { ok: false, why: "that part isn't on the page any more" };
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
        const err = setValue(e, f.text);
        if (err) failed.push(`${name(e)}: ${err}`); else { filled.push(name(e)); flash(e); }
      }
      document.querySelector(`[data-cfx-id="${action.fields?.[0]?.id}"]`)?.scrollIntoView({ block: "center" });
      const parts = [filled.length && `filled ${filled.length} (${filled.join(", ").slice(0, 160)})`, skipped.length && `left for you to type: ${skipped.join(", ")}`, failed.length && `couldn't fill ${failed.join("; ")}`].filter(Boolean);
      return filled.length ? { ok: true, what: parts.join(" · ") } : { ok: false, why: parts.join(" · ") || "nothing to fill" };
    }
    case "click": {
      el.scrollIntoView({ block: "center", inline: "nearest" }); flash(el);
      for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup"]) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
      el.click();
      return { ok: true, what: name(el) };
    }
    case "type": {
      if (isPrivate(el)) return { ok: false, why: "CodeFix never types passwords, PINs, codes or card numbers — please type that part yourself" };
      el.scrollIntoView({ block: "center" }); el.focus(); flash(el);
      if (el.isContentEditable) { el.textContent = action.text; }
      else {
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? null : HTMLInputElement.prototype;
        if (!proto) return { ok: false, why: "that is a dropdown, not a box to type in" };
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, action.text);
      }
      el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, what: name(el) };
    }
    case "select": {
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
      const h = document.scrollingElement || document.documentElement;
      if (action.where === "top") scrollTo({ top: 0 }); else if (action.where === "bottom") scrollTo({ top: h.scrollHeight });
      else scrollBy({ top: (action.where === "up" ? -0.8 : 0.8) * innerHeight });
      return { ok: true };
    }
    default: return { ok: false, why: "unknown step" };
  }
}

// The orange "CodeFix is working here · Stop" bar and a glow around the page while CodeFix works (on = false removes it).
// Stop tells the side panel through the extension (chrome.runtime works in the isolated world).
function agentOverlay(on, label) {
  document.getElementById("cfx-agent-bar")?.remove(); document.getElementById("cfx-agent-glow")?.remove();
  if (!on) return true;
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
