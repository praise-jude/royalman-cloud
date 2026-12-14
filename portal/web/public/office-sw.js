// Royal Office works without internet: keeps a copy of the app in the browser. Scope is /office only.
// The newest version is used whenever the network answers; your files and account data are never cached here.
const CACHE = "royal-office-v2";
const FILES = ["/office", "/office/office.css", "/office/app.js", "/office/docs.js", "/office/docs-more.js", "/office/sheets.js", "/office/slides.js", "/office/cloud.js", "/office/start.js", "/office/together.js", "/office/files.js", "/office/sheets-more.js", "/office/pdftools.js",
  "/office/lib/pdf-lib.min.js", "/office/lib/pdf.min.js", "/office/lib/pdf.worker.min.js",
  "/office/lib/purify.min.js", "/office/lib/jszip.min.js", "/office/lib/exceljs.min.js", "/office/lib/mammoth.browser.min.js", "/office/lib/pptxgen.bundle.js", "/logo-icon.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || !FILES.includes(url.pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), saved = await cache.match(url.pathname);
    const fresh = fetch(e.request).then((r) => { if (r.ok) cache.put(url.pathname, r.clone()); return r; });
    if (!saved) return fresh;
    // a very slow connection gets the saved copy after 4 seconds
    const slow = new Promise((ok) => setTimeout(() => ok(saved), 4000));
    return Promise.race([fresh.then((r) => (r.ok ? r : saved), () => saved), slow]);
  })());
});
