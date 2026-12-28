// CodeFix does simple browser jobs itself when asked in plain words, instead of explaining how:
// "mute this tab", "unmute", "mute all other tabs", "open facebook", "go to royalmancloud.com", "search for cheap hosting",
// "close this tab", "reload", "go back", "zoom in", "pin this tab", "scroll down", "click Sign in",
// "type hello@x.com into email", "press enter". Several jobs can be joined with "then" ("open facebook then mute it").
// "Where do I clear my history?", "take me to my passwords", "I can't find pop-up settings": CodeFix opens that Chrome
// settings page for people who are lost (CHROME_PAGES, also listed in the panel's settings).
// Tab jobs need no extra permission. Clicking, typing and scrolling run inside the page, so they use the same
// "read pages" OK that the page buttons ask for. Nothing here talks to the server, so these jobs are free.
(function (root) {
  const SITES = {
    facebook: "https://www.facebook.com", youtube: "https://www.youtube.com", google: "https://www.google.com",
    gmail: "https://mail.google.com", whatsapp: "https://web.whatsapp.com", "whatsapp web": "https://web.whatsapp.com",
    instagram: "https://www.instagram.com", tiktok: "https://www.tiktok.com", twitter: "https://x.com", x: "https://x.com",
    linkedin: "https://www.linkedin.com", github: "https://github.com", chatgpt: "https://chatgpt.com", claude: "https://claude.ai",
    netflix: "https://www.netflix.com", amazon: "https://www.amazon.com", jumia: "https://www.jumia.com.ng",
    cnn: "https://www.cnn.com", bbc: "https://www.bbc.com", wikipedia: "https://www.wikipedia.org",
    royalman: "https://royalmancloud.com", "royalman cloud": "https://royalmancloud.com", royalmancloud: "https://royalmancloud.com",
    vidora: "https://vidora.royalmancloud.com", "google drive": "https://drive.google.com", maps: "https://maps.google.com",
  };
  // Chrome's own pages for the things people most often look for. [words that mean it, label, address, what to do there]
  const CHROME_PAGES = [
    [/clear|delete|wipe|remove|erase/, /history|cache|cookies|browsing data|data/, "Clear browsing data", "chrome://settings/clearBrowserData", "Choose the time range and what to delete, then press Delete data."],
    [null, /passwords?|saved logins?|password manager/, "Passwords", "chrome://password-manager/passwords", "Search for a website to see, change or delete its saved password."],
    [null, /history/, "History", "chrome://history", "Search the pages you visited, or delete them."],
    [null, /download (?:folder|location)|where (?:my )?(?:downloads?|files) (?:go|save|are saved)|save (?:my )?downloads/, "Download location", "chrome://settings/downloads", "Change where files are saved, or ask each time."],
    [null, /downloads?/, "Downloads", "chrome://downloads", "Open, show in folder or delete what you downloaded."],
    [null, /bookmarks?|favou?rites/, "Bookmarks", "chrome://bookmarks", "Find, edit or delete your bookmarks."],
    [null, /extensions?|add-?ons?|plugins?/, "Extensions", "chrome://extensions", "Turn extensions on or off, or remove them."],
    [null, /shortcuts?|hotkeys?|keyboard/, "Extension shortcuts", "chrome://extensions/shortcuts", "Set a keyboard shortcut to open CodeFix."],
    [null, /pop-?ups?|redirects?/, "Pop-ups and redirects", "chrome://settings/content/popups", "Allow or block pop-ups for all sites or one site."],
    [null, /notifications?/, "Notifications", "chrome://settings/content/notifications", "Stop or allow websites sending you notifications."],
    [null, /camera|webcam/, "Camera", "chrome://settings/content/camera", "Choose which websites can use your camera."],
    [null, /micro?phone|mic\b/, "Microphone", "chrome://settings/content/microphone", "Choose which websites can use your microphone."],
    [null, /location|gps/, "Location", "chrome://settings/content/location", "Choose which websites can see your location."],
    [null, /\bsound\b|auto-?play|mute (?:sites|websites)/, "Sound", "chrome://settings/content/sound", "Mute websites that play sound."],
    [null, /cookies?|third-party/, "Cookies", "chrome://settings/cookies", "Block third-party cookies or allow a site."],
    [null, /site settings|permissions?/, "Site settings", "chrome://settings/content", "What websites may do: camera, location, pop-ups and more."],
    [null, /privacy|security|safe browsing/, "Privacy and security", "chrome://settings/privacy", "Safe Browsing, cookies, site settings and more."],
    [null, /safety check|is my (?:browser|chrome) safe/, "Safety check", "chrome://settings/safetyCheck", "Press Check now to find weak passwords, updates and bad extensions."],
    [null, /search engine|default search|google search/, "Search engine", "chrome://settings/search", "Choose the search engine used in the address bar."],
    [null, /home ?page|start ?up|new tab page|opens? (?:with|on)/, "On start-up", "chrome://settings/onStartup", "Choose what Chrome opens when it starts."],
    [null, /appearance|theme|dark mode|font|text size|bookmarks bar/, "Appearance", "chrome://settings/appearance", "Theme, dark mode, font size and the bookmarks bar."],
    [null, /languages?|translat/, "Languages", "chrome://settings/languages", "Add a language, or turn Google Translate on or off."],
    [null, /addresses|autofill/, "Addresses", "chrome://settings/addresses", "Saved addresses that Chrome fills in for you."],
    [null, /payment|cards?|debit|credit/, "Payment methods", "chrome://settings/payments", "Saved cards: delete or add one."],
    [null, /default browser/, "Default browser", "chrome://settings/defaultBrowser", "Make Chrome the browser that opens links."],
    [null, /update|version|about chrome/, "About Chrome", "chrome://settings/help", "Chrome checks for updates here; press Relaunch when asked."],
    [null, /reset|restore (?:the )?(?:settings|defaults)/, "Reset settings", "chrome://settings/reset", "Puts Chrome's settings back to how they were at the start."],
    [null, /performance|memory saver|energy saver|battery|slow/, "Performance", "chrome://settings/performance", "Memory saver and energy saver make Chrome lighter."],
    [null, /accessibility|captions|screen reader/, "Accessibility", "chrome://settings/accessibility", "Live captions and other help."],
    [null, /sync|google account|profile|sign ?in to chrome/, "You and Google", "chrome://settings/syncSetup", "Sync, your Google account and profiles."],
    [null, /^(?:chrome |browser )?settings$/, "Chrome settings", "chrome://settings", "All of Chrome's settings, with a search box at the top."],
  ];
  // "where is / how do I / take me to / I can't find … settings" → the matching Chrome page; questions about their own
  // code or website go to the AI as before.
  function chromePage(text) {
    const t = String(text ?? "").toLowerCase().replace(/[?!.]+$/, "").trim();
    if (!t || t.length > 160 || /\b(?:my|our)\s+(?:code|app|project|website|site|function|component|api|server|database|users?)\b|\b(?:this|the)\s+(?:code|function|component|project|api|server|database)\b|\b(?:react|next\.?js|php|laravel|node|css|html|javascript|python)\b/.test(t)) return null;
    const asks = /^(?:where(?:'s| is| are| do i| can i)|how (?:do|can|to) i?|how to|take me to|bring me to|go to|open|show(?: me)?|i can(?:'t|not) find|i(?:'m| am) looking for|help me (?:find|open)|find)\b|settings?\b|\bin chrome\b|\bon chrome\b/;
    if (!asks.test(t)) return null;
    const words = t.replace(/^(?:where(?:'s| is| are| do i| can i)|how (?:do|can|to) i?|how to|take me to|bring me to|go to|open|show(?: me)?|i can(?:'t|not) find|i(?:'m| am) looking for|help me (?:find|open)|find)\s*/, "")
      .replace(/\b(?:my|the|chrome'?s?|browser'?s?|google|in|on|for|settings?|page|please)\b/g, " ").replace(/\s+/g, " ").trim();
    for (const [verb, what, label, url, tip] of CHROME_PAGES) {
      if (verb && !verb.test(t)) continue;
      if (words && (what.test(words) || what.test(t))) return { do: "chromePage", label, url, tip };
    }
    if (!words && /settings?$/.test(t)) { const [, , label, url, tip] = CHROME_PAGES.at(-1); return { do: "chromePage", label, url, tip }; }
    return null;
  }
  const POLITE = /^(?:(?:please|pls|plz|kindly|can you|could you|would you|will you|i want you to|help me|abeg|hey codefix|codefix)[,\s]+)+/i;
  const TAIL = /[\s,]*(?:for me|now|please|pls|thanks|thank you|asap)?[\s.!?]*$/i;
  const THIS = "(?:this|the|current|my|that)?\\s*(?:tab|page|site|website|video|sound|audio)?";

  function siteUrl(name) {
    const n = name.trim().replace(/^(?:the\s+)?/i, "").replace(/\s+(?:website|site|page|app)$/i, "").toLowerCase();
    if (!n) return null;
    if (SITES[n]) return SITES[n];
    if (/^https?:\/\/\S+$/i.test(n)) return n;
    if (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i.test(n)) return "https://" + n;
    return null;
  }

  // One plain-words job → an action, or null when it isn't a browser job (then the question goes to the AI as before).
  function parseOne(raw) {
    const t = raw.replace(POLITE, "").replace(TAIL, "").trim();
    let m;
    if (!t || t.length > 200) return null;
    if ((m = t.match(new RegExp(`^(un)?mute\\s+(?:all\\s+)?(?:the\\s+)?other\\s+tabs?$`, "i")))) return { do: "muteOthers", muted: !m[1] };
    if ((m = t.match(/^(un)?mute\s+(?:all|every)(?:\s+(?:the\s+)?tabs?)?$/i))) return { do: "muteAll", muted: !m[1] };
    if ((m = t.match(new RegExp(`^(un)?mute(?:\\s+${THIS}|\\s+it)?$`, "i")))) return { do: "mute", muted: !m[1] };
    if (/^(?:turn|switch)\s+(?:the\s+)?(?:sound|audio|volume)\s+off$|^(?:silence|stop the sound|no sound)(?:\s+(?:this|the)\s+(?:tab|page))?$/i.test(t)) return { do: "mute", muted: true };
    if (/^(?:turn|switch)\s+(?:the\s+)?(?:sound|audio|volume)\s+(?:back\s+)?on$/i.test(t)) return { do: "mute", muted: false };
    const cp = chromePage(t);
    if (cp) return cp;
    if ((m = t.match(/^(?:search|google|look up)(?:\s+(?:google|the web))?\s+(?:for\s+)?(.+)$/i))) {
      if (/\b(?:my|this|the)\s+(?:code|file|page|site|website|project|app)\b|\b(?:error|bug)s?\s+in\b/i.test(m[1])) return null; // a code question, not a web search
      return { do: "search", q: m[1] };
    }
    if ((m = t.match(/^(?:open|go to|visit|take me to|launch|load|navigate to|show me)\s+(.+?)(?:\s+in\s+(?:a\s+)?(new|this)\s+tab)?$/i))) {
      if (/^(?:a\s+)?new\s+tab$/i.test(m[1])) return { do: "newTab" };
      const url = siteUrl(m[1]);
      if (url) return { do: "open", url, newTab: m[2] ? m[2].toLowerCase() === "new" : true };
      return null;
    }
    if (/^(?:new tab|open (?:a )?new tab)$/i.test(t)) return { do: "newTab" };
    if (/^close\s+(?:all\s+)?(?:the\s+)?other\s+tabs$/i.test(t)) return { do: "closeOthers" };
    if (new RegExp(`^close(?:\\s+${THIS}|\\s+it)?$`, "i").test(t)) return { do: "close" };
    if (/^(?:reload|refresh)(?:\s+(?:this|the)\s+(?:tab|page))?$/i.test(t)) return { do: "reload" };
    if (/^go\s+back$|^back$|^previous page$/i.test(t)) return { do: "back" };
    if (/^go\s+forward$|^forward$|^next page$/i.test(t)) return { do: "forward" };
    if ((m = t.match(/^zoom\s+(in|out|reset)$|^(reset|normal)\s+zoom$/i))) return { do: "zoom", how: (m[1] || "reset").toLowerCase() };
    if ((m = t.match(/^(un)?pin(?:\s+(?:this|the)\s+tab)?$/i))) return { do: "pin", pinned: !m[1] };
    if (/^duplicate(?:\s+(?:this|the)\s+tab)?$/i.test(t)) return { do: "duplicate" };
    if ((m = t.match(/^scroll\s+(?:to\s+the\s+)?(up|down|top|bottom)$/i))) return { do: "scroll", where: m[1].toLowerCase() };
    if ((m = t.match(/^(?:click|press|tap)\s+(?:on\s+)?(?:the\s+)?["“']?(.+?)["”']?(?:\s+(?:button|link|tab))?$/i))) {
      if (/^enter$|^return$/i.test(m[1])) return { do: "enter" };
      return { do: "click", target: m[1] };
    }
    if ((m = t.match(/^(?:type|enter|write|fill(?:\s+in)?)\s+["“']?(.+?)["”']?\s+(?:in|into|inside)\s+(?:the\s+)?(.+?)(?:\s+(?:box|field|input))?$/i))) return { do: "type", text: m[1], target: m[2] };
    if ((m = t.match(/^fill\s+(?:the\s+)?(.+?)(?:\s+(?:box|field|input))?\s+with\s+["“']?(.+?)["”']?$/i))) return { do: "type", text: m[2], target: m[1] };
    return null;
  }

  // The whole message → a list of actions, or null when any part isn't a browser job (so nothing half-happens).
  function parseBrowserCommands(text) {
    const s = String(text ?? "").trim();
    if (!s || s.length > 400 || s.includes("\n") || /[{};<>]|=>/.test(s)) return null;
    const parts = s.split(/\s*(?:,?\s*and then\s+|,?\s*then\s+|;\s*)\s*/i).filter(Boolean);
    let acts = parts.map(parseOne);
    if (acts.some((a) => !a) && parts.length === 1 && /\s+and\s+/i.test(s)) acts = s.split(/\s+and\s+/i).map(parseOne);
    if (!acts.length || acts.some((a) => !a)) return null;
    return acts.slice(0, 6);
  }

  // ---- run inside the page (must be self-contained) ----
  function pageClick(target) {
    const want = String(target).toLowerCase().replace(/\s+/g, " ").trim();
    const seen = (el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none"; };
    const label = (el) => (el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") || "").toLowerCase().replace(/\s+/g, " ").trim();
    const els = [...document.querySelectorAll("a,button,[role=button],[role=link],[role=tab],[role=menuitem],input[type=submit],input[type=button],summary,label,[onclick]")].filter(seen);
    const pick = els.find((e) => label(e) === want) || els.find((e) => label(e).startsWith(want)) || els.find((e) => label(e).includes(want));
    if (!pick) return { ok: false, why: `I couldn't find "${target}" on this page.` };
    pick.scrollIntoView({ block: "center" });
    const old = pick.style.outline; pick.style.outline = "3px solid #19d3a2"; setTimeout(() => { pick.style.outline = old; }, 1200);
    pick.click();
    return { ok: true, what: label(pick).slice(0, 60) || want };
  }
  function pageType(text, target) {
    const want = String(target ?? "").toLowerCase().trim();
    const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const fields = [...document.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]),textarea,[contenteditable=true],[contenteditable='']")].filter(seen);
    const names = (el) => {
      const l = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.innerText ?? "" : "";
      return [el.getAttribute("aria-label"), el.placeholder, el.name, el.id, el.type, l, el.closest("label")?.innerText].filter(Boolean).join(" ").toLowerCase();
    };
    let el = want && fields.find((f) => names(f).includes(want));
    if (!el && /^(?:search|it|here|there|box|field)$/.test(want)) el = fields.find((f) => /search|query|\bq\b/.test(names(f))) || document.activeElement;
    if (!el || !fields.includes(el)) el = want ? null : fields[0];
    if (!el) return { ok: false, why: `I couldn't find a "${target}" box on this page.` };
    el.scrollIntoView({ block: "center" }); el.focus();
    if (el.isContentEditable) { el.textContent = text; }
    else { const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text); }
    el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true, what: (el.getAttribute("aria-label") || el.placeholder || el.name || "the box").slice(0, 40) };
  }
  function pageEnter() {
    const el = document.activeElement;
    if (!el || el === document.body) return { ok: false, why: "Nothing is selected on the page to press Enter in." };
    for (const type of ["keydown", "keypress", "keyup"]) el.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
    if (el.form) { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); }
    return { ok: true };
  }
  function pageScroll(where) {
    const h = document.scrollingElement || document.documentElement;
    if (where === "top") scrollTo({ top: 0, behavior: "smooth" });
    else if (where === "bottom") scrollTo({ top: h.scrollHeight, behavior: "smooth" });
    else scrollBy({ top: (where === "up" ? -0.8 : 0.8) * innerHeight, behavior: "smooth" });
    return { ok: true };
  }

  // ---- run the actions; returns lines to show ----
  // A short title for each job, shown on its card while it runs (Running → Done / Failed).
  function titleOf(a) {
    switch (a.do) {
      case "mute": return a.muted ? "Mute this tab" : "Unmute this tab";
      case "muteAll": return a.muted ? "Mute all tabs" : "Unmute all tabs";
      case "muteOthers": return a.muted ? "Mute the other tabs" : "Unmute the other tabs";
      case "open": return "Open " + a.url.replace(/^https?:\/\/(www\.)?/, "");
      case "search": return `Search Google: ${a.q}`;
      case "chromePage": return "Open " + a.label;
      case "newTab": return "Open a new tab";
      case "close": return "Close this tab";
      case "closeOthers": return "Close the other tabs";
      case "reload": return "Reload the page";
      case "back": return "Go back";
      case "forward": return "Go forward";
      case "zoom": return a.how === "in" ? "Zoom in" : a.how === "out" ? "Zoom out" : "Reset zoom";
      case "pin": return a.pinned ? "Pin this tab" : "Unpin this tab";
      case "duplicate": return "Duplicate this tab";
      case "scroll": return "Scroll " + a.where;
      case "click": return `Click “${a.target}”`;
      case "type": return `Type “${String(a.text).slice(0, 40)}”` + (a.target ? ` into ${a.target}` : "");
      case "enter": return "Press Enter";
      default: return "Browser job";
    }
  }

  // onStep(title) may return a card with done(text) and fail(text): each job then shows as its own card.
  async function runBrowserActions(acts, { pageAccess, onStep }) {
    const done = [];
    const current = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    const inTab = async (tab, func, args) => {
      if (!tab || !/^https?:/.test(tab.url ?? "")) throw new Error("This tab is one of Chrome's own pages, which extensions can't click or type in.");
      if (!(await pageAccess())) throw new Error("CodeFix needs your OK to work inside pages. Ask again and choose Allow.");
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args });
      if (!result?.ok) throw new Error(result?.why || "That didn't work on this page.");
      return result;
    };
    const settle = (tabId) => new Promise((res) => {
      const stop = setTimeout(() => { chrome.tabs.onUpdated.removeListener(on); res(); }, 15000);
      function on(id, info) { if (id === tabId && info.status === "complete") { clearTimeout(stop); chrome.tabs.onUpdated.removeListener(on); setTimeout(res, 400); } }
      chrome.tabs.onUpdated.addListener(on);
    });
    for (const a of acts) {
      const tab = await current();
      const card = onStep?.(titleOf(a)), was = done.length;
      try {
        switch (a.do) {
          case "mute": await chrome.tabs.update(tab.id, { muted: a.muted }); done.push(a.muted ? "🔇 Muted this tab." : "🔊 Unmuted this tab."); break;
          case "muteAll": case "muteOthers": {
            const tabs = await chrome.tabs.query({});
            const list = a.do === "muteOthers" ? tabs.filter((x) => x.id !== tab.id) : tabs;
            await Promise.all(list.map((x) => chrome.tabs.update(x.id, { muted: a.muted }).catch(() => {})));
            done.push(`${a.muted ? "🔇 Muted" : "🔊 Unmuted"} ${list.length} tab${list.length === 1 ? "" : "s"}.`); break;
          }
          case "open": {
            const t = a.newTab ? await chrome.tabs.create({ url: a.url }) : await chrome.tabs.update(tab.id, { url: a.url });
            done.push(`🌐 Opened ${a.url.replace(/^https?:\/\/(www\.)?/, "")}.`); await settle(t.id); break;
          }
          case "search": { const t = await chrome.tabs.create({ url: "https://www.google.com/search?q=" + encodeURIComponent(a.q) }); done.push(`🔎 Searched Google for “${a.q}”.`); await settle(t.id); break; }
          case "chromePage": { await chrome.tabs.create({ url: a.url }); done.push(`⚙ Opened ${a.label}. ${a.tip}`); break; }
          case "newTab": await chrome.tabs.create({}); done.push("➕ Opened a new tab."); break;
          case "close": await chrome.tabs.remove(tab.id); done.push("✖ Closed the tab."); break;
          case "closeOthers": {
            const others = (await chrome.tabs.query({ windowId: tab.windowId })).filter((x) => x.id !== tab.id && !x.pinned);
            if (others.length && !confirm(`Close ${others.length} other tab${others.length === 1 ? "" : "s"} in this window? Pinned tabs stay.`)) { done.push("Kept the other tabs open."); break; }
            await chrome.tabs.remove(others.map((x) => x.id)); done.push(`✖ Closed ${others.length} other tab${others.length === 1 ? "" : "s"}.`); break;
          }
          case "reload": await chrome.tabs.reload(tab.id); done.push("↻ Reloaded the page."); await settle(tab.id); break;
          case "back": await chrome.tabs.goBack(tab.id); done.push("← Went back."); await settle(tab.id); break;
          case "forward": await chrome.tabs.goForward(tab.id); done.push("→ Went forward."); await settle(tab.id); break;
          case "zoom": {
            const z = await chrome.tabs.getZoom(tab.id);
            const next = a.how === "in" ? Math.min(5, z + 0.1) : a.how === "out" ? Math.max(0.25, z - 0.1) : 0;
            await chrome.tabs.setZoom(tab.id, next); done.push(a.how === "reset" ? "🔍 Zoom back to normal." : `🔍 Zoom ${Math.round((next || 1) * 100)}%.`); break;
          }
          case "pin": await chrome.tabs.update(tab.id, { pinned: a.pinned }); done.push(a.pinned ? "📌 Pinned this tab." : "Unpinned this tab."); break;
          case "duplicate": await chrome.tabs.duplicate(tab.id); done.push("⧉ Duplicated this tab."); break;
          case "scroll": await inTab(tab, pageScroll, [a.where]); done.push(`↕ Scrolled ${a.where}.`); break;
          case "click": { const r = await inTab(tab, pageClick, [a.target]); done.push(`👆 Clicked “${r.what}”.`); await new Promise((res) => setTimeout(res, 800)); break; }
          case "type": { const r = await inTab(tab, pageType, [a.text, a.target]); done.push(`⌨ Typed into ${r.what}.`); break; }
          case "enter": await inTab(tab, pageEnter, []); done.push("⏎ Pressed Enter."); await new Promise((res) => setTimeout(res, 800)); break;
        }
        card?.done(done.slice(was).join(" "));
      } catch (e) {
        done.push("⚠ " + (e?.message || "That didn't work."));
        card?.fail(e?.message || "That didn't work.");
        return { done, failed: true };
      }
    }
    return { done, failed: false };
  }

  root.parseBrowserCommands = parseBrowserCommands;
  root.chromePages = CHROME_PAGES.map(([, , label, url, tip]) => ({ label, url, tip }));
  root.runBrowserActions = runBrowserActions;
  root.browserJobTitle = titleOf;
  root.codefixPageTools = { pageClick, pageType, pageEnter, pageScroll }; // for tests
})(typeof window !== "undefined" ? window : globalThis);
