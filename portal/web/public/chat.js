/* Royalman Cloud website chat bubble. A business pastes this on its own website:
 *   <script src="https://royalmancloud.com/chat.js" data-shop="your-shop" async></script>
 * Optional: data-color="#1f6feb" (bubble colour), data-label="Chat with us", data-position="left".
 * It shows a round button; tapping it opens the business's Royalman chat assistant in a small window (an iframe from
 * royalmancloud.com), so nothing on the business's own website is read or changed. */
(function () {
  var me = document.currentScript || document.querySelector('script[src*="/chat.js"][data-shop]');
  if (!me || window.__royalmanChat) return;
  var shop = (me.getAttribute("data-shop") || "").toLowerCase();
  if (!/^[a-z0-9-]{3,40}$/.test(shop)) { if (window.console) console.warn("Royalman chat: add data-shop=\"your-shop\" to the script tag"); return; }
  window.__royalmanChat = true;
  var origin = new URL(me.src, location.href).origin;
  var color = /^#[0-9a-fA-F]{3,8}$/.test(me.getAttribute("data-color") || "") ? me.getAttribute("data-color") : "#1f6feb";
  var label = (me.getAttribute("data-label") || "Chat with us").slice(0, 40);
  var side = me.getAttribute("data-position") === "left" ? "left" : "right";

  var btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("aria-label", label);
  btn.title = label;
  btn.style.cssText = "position:fixed;bottom:20px;" + side + ":20px;z-index:2147483000;width:58px;height:58px;border-radius:50%;border:0;cursor:pointer;" +
    "background:" + color + ";color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center;padding:0";
  var chatIcon = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  var closeIcon = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  btn.innerHTML = chatIcon;

  var frame = null, open = false;
  function place() {
    if (!frame) return;
    var small = window.innerWidth < 520;
    frame.style.cssText = "position:fixed;z-index:2147483001;border:0;background:#fff;box-shadow:0 12px 40px rgba(0,0,0,.3);" +
      (small ? "left:0;right:0;bottom:0;width:100%;height:calc(100% - 90px);border-radius:16px 16px 0 0;"
             : "bottom:90px;" + side + ":20px;width:380px;height:min(600px,calc(100% - 120px));border-radius:16px;") +
      (open ? "" : "display:none;");
  }
  btn.addEventListener("click", function () {
    open = !open;
    if (open && !frame) {
      frame = document.createElement("iframe");
      frame.title = label;
      frame.src = origin + "/embed/chat.html#shop=" + encodeURIComponent(shop) + "&color=" + encodeURIComponent(color);
      frame.setAttribute("allow", "clipboard-write");
      document.body.appendChild(frame);
    }
    place();
    btn.innerHTML = open ? closeIcon : chatIcon;
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  });
  window.addEventListener("resize", place);
  function mount() { document.body.appendChild(btn); }
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount);
})();
