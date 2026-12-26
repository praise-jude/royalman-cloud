// Royalman CodeFix app (installed on a phone): nothing is cached, so answers and code never stay on the phone.
// With no internet, opening the app shows a short note instead of the browser's error page.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CodeFix</title>'
    + '<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1530;color:#fff;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px">'
    + '<div><img src="/icon-192.png" width="72" height="72" alt=""><h2 style="margin:12px 0 4px">You\'re offline</h2><p style="opacity:.8">CodeFix needs the internet to fix code. Check your data or Wi-Fi, then try again.</p>'
    + '<button onclick="location.reload()" style="font:inherit;padding:10px 20px;border:0;border-radius:10px;background:#f5b301;color:#0b1530;font-weight:700">Try again</button></div>',
    { headers: { "content-type": "text/html; charset=utf-8" } })));
});
