import { test } from "node:test";
import assert from "node:assert/strict";
import { crawlSite, localChecks, phonesIn, readPage } from "../src/lib/site-crawl.js";

// A fake website: pages by path → [status, html, headers].
function fakeNet(pages) {
  return { async fetch(url, opts = {}) {
    const u = new URL(url);
    const p = pages[u.pathname + u.search] ?? pages[u.pathname] ?? [404, "<html><title>Not found</title></html>"];
    const [status, body, headers = {}] = typeof p === "function" ? p(opts) : p;
    const h = new Map(Object.entries({ "content-type": "text/html", ...headers }).map(([k, v]) => [k.toLowerCase(), String(v)]));
    return { status, url, headers: { get: (k) => h.get(k.toLowerCase()) ?? null }, text: async () => body, body: { cancel: async () => {} } };
  } };
}
const page = (title, { desc = "", h1 = true, words = 300, extra = "" } = {}) =>
  `<html><head><title>${title}</title>${desc ? `<meta name="description" content="${desc}">` : ""}</head><body>${h1 ? `<h1>${title}</h1>` : ""}<p>${"useful words here ".repeat(Math.ceil(words / 3))}</p>${extra}</body></html>`;

test("crawl: every page checked; sitemap problems, duplicates, broken links on inner pages; same page with ?query counts once", async () => {
  const home = page("Ada Cakes Lagos", { desc: "Cakes in Lagos", extra: '<a href="/about">About</a><a href="/menu">Menu</a><a href="/contact?topic=x">x</a><link rel="icon" href="/i.png">' });
  const net = fakeNet({
    "/robots.txt": [200, "User-agent: *\nSitemap: https://ada.ng/sm.xml", { "content-type": "text/plain" }],
    "/sm.xml": [200, "<urlset><url><loc>https://ada.ng/about</loc></url><url><loc>https://ada.ng/menu</loc></url><url><loc>https://ada.ng/gone</loc></url><url><loc>https://ada.ng/hidden</loc></url><url><loc>https://ada.ng/old</loc></url><url><loc>https://ada.ng/old2</loc></url><url><loc>https://ada.ng/contact</loc></url></urlset>", { "content-type": "application/xml" }],
    "/about": [200, page("Ada Cakes Lagos", { desc: "Cakes in Lagos", extra: '<a href="/missing">bad</a><a href="/cdn-cgi/l/email-protection">e</a>' })],
    "/menu": [200, page("Menu", { h1: false })],
    "/contact": [200, page("Contact", { h1: false })],
    "/contact?topic=x": [200, page("Contact", { h1: false })],
    "/hidden": [200, page("Hidden").replace("<head>", '<head><meta name="robots" content="noindex">')],
    "/old": [301, "", { location: "/menu" }], "/old2": [301, "", { location: "/contact" }],
    "/gone": [410, "gone"],
  });
  const r = await crawlSite("ada.ng", { net, homeUrl: "https://ada.ng/", homeHtml: home });
  const codes = Object.fromEntries(r.issues.map((i) => [i.code, i]));
  assert.match(codes.sitemap_broken.description, /\/gone \(410\)/);
  assert.match(codes.pages_links_broken.description, /\/missing \(404, on \/about\)/);
  assert.ok(!/cdn-cgi/.test(codes.pages_links_broken.description), "Cloudflare's own links don't count");
  assert.equal(codes.sitemap_redirects.evidence.pages.length, 2);
  assert.match(codes.pages_noindex.description, /\/hidden/);
  assert.deepEqual(codes.pages_title_duplicate.evidence.groups[0].pages.sort(), ["/", "/about"]);
  assert.deepEqual(codes.pages_h1_missing.evidence.pages, ["/menu", "/contact"], "the ?topic copy counts once");
  assert.equal(codes.share_favicon_missing, undefined);
  assert.equal(r.facts.sitemap, 7);
});

test("crawl: at most the given number of pages", async () => {
  const links = Array.from({ length: 80 }, (_, i) => `<a href="/p${i}">p</a>`).join("");
  const net = fakeNet(Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`/p${i}`, [200, page(`Page ${i}`, { desc: `About page ${i}` })]])));
  const r = await crawlSite("big.ng", { net, homeUrl: "https://big.ng/", homeHtml: page("Big", { extra: links }), max: 30 });
  assert.equal(r.facts.pages, 30);
});

test("local SEO: only for a business people visit; address, phone, maps, WhatsApp", () => {
  assert.deepEqual(phonesIn("Call 0803 123 4567 or +234 809 765 4321, office 01 234 5678"), ["2348031234567", "2348097654321", "2341234 5678".replace(" ", "")]);
  const online = localChecks([{ html: '<script type="application/ld+json">{"@type":"Organization","address":{"streetAddress":"1 Road","addressLocality":"Karu"}}</script> Call 08031234567' }]);
  assert.equal(online.facts.local, false, "an online company with an office isn't checked as a shop");
  const shop = localChecks([{ html: '<script type="application/ld+json">{"@type":"Bakery","address":{"streetAddress":"12 Allen Avenue","addressLocality":"Ikeja"},"telephone":"+2348099999999"}</script><p>Visit us at 12 Allen Avenue, Ikeja, Lagos. Call 0803 123 4567</p>' }]);
  const codes = shop.issues.map((i) => i.code);
  assert.deepEqual(codes, ["local_schema_incomplete", "local_phone_mismatch", "local_maps_missing", "local_phone_not_tappable", "local_whatsapp_missing"]);
  const good = localChecks([{ html: '<script type="application/ld+json">{"@type":"Bakery","address":{"streetAddress":"12 Allen Avenue"},"telephone":"08031234567","openingHours":"Mo-Sa 08:00-18:00"}</script><p>12 Allen Avenue, Ikeja, Lagos</p><a href="tel:+2348031234567">0803 123 4567</a><a href="https://maps.app.goo.gl/x">Map</a><a href="https://wa.me/2348031234567">WhatsApp</a>' }]);
  assert.deepEqual(good.issues, []);
  const textOnly = localChecks([{ html: "<p>Shop 5, Plot 12 Wuse Market, Abuja</p>" }]);
  assert.equal(textOnly.facts.local, true);
  assert.ok(textOnly.issues.some((i) => i.code === "local_schema_address"));
});

test("images: very large pictures, old formats, pictures without a size, a share picture that doesn't load", async () => {
  const html = `<html><head><meta property="og:image" content="/share.png"></head><body>${["a.jpg", "b.jpg", "c.png", "d.webp"].map((f) => `<img src="/${f}" alt="">`).join("")}</body></html>`;
  const size = (kb, type) => [200, "", { "content-type": type, "content-length": kb * 1024 }];
  const net = fakeNet({ "/a.jpg": size(800, "image/jpeg"), "/b.jpg": size(300, "image/jpeg"), "/c.png": size(200, "image/png"), "/d.webp": size(90, "image/webp"), "/favicon.ico": size(2, "image/x-icon") });
  const r = await crawlSite("pics.ng", { net, homeUrl: "https://pics.ng/", homeHtml: html });
  const codes = Object.fromEntries(r.issues.map((i) => [i.code, i]));
  assert.match(codes.img_heavy.description, /\/a\.jpg \(800 KB\)/);
  assert.equal(codes.img_old_format.evidence.pictures.length, 2);
  assert.ok(codes.img_no_size);
  assert.ok(codes.share_image_broken);
  assert.equal(codes.share_favicon_missing, undefined, "favicon.ico is there");
  assert.deepEqual(readPage('<img src="x.jpg" width="10" height="10">', "https://x.ng/").imgs[0].width, "10");
});
