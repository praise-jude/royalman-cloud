// Accessibility check of one page's HTML: can blind, low-vision and keyboard-only visitors use it? Read-only, from
// the HTML the scan already fetched. Colour contrast and real keyboard use need a browser and a person, so they are
// left to the paid fix and never guessed here.
import { levelOf, scoreOf } from "./seo-scan.js";

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[2] ?? m[3] ?? m[4] ?? "") : null;
};
const strip = (html) => html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<template[\s\S]*?<\/template>/gi, " ");
const textOf = (inner) => inner.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/\s+/g, " ").trim();
// An element is named by its text, aria-label, a title, or a picture inside it with a description.
const named = (open, inner) => Boolean(textOf(inner) || attr(open, "aria-label")?.trim() || attr(open, "aria-labelledby")?.trim() || attr(open, "title")?.trim()
  || (inner.match(/<img\b[^>]*>/gi) ?? []).some((i) => attr(i, "alt")?.trim()) || (inner.match(/<svg\b[\s\S]*?<\/svg>/gi) ?? []).some((s) => /<title>[^<]+<\/title>|aria-label\s*=\s*["'][^"']+/i.test(s)));
const hidden = (open) => /\baria-hidden\s*=\s*["']?true/i.test(open) || /\shidden(\s|>|\/|=\s*["']?hidden)/i.test(open);

export function checkAccessibility(raw) {
  const out = [];
  const add = (code, severity, title, description, advice) => out.push({ code, severity, level: levelOf(severity), area: "Accessibility", title, description, advice });
  if (!raw) return { score: null, issues: [] };
  const html = strip(raw);

  if (!/<html\b[^>]*\blang\s*=\s*["']?[a-z]/i.test(html)) add("a11y_lang", "medium", "The page doesn't say its language",
    "Screen readers use the page language to pronounce the words. Without it, English can be read out with the wrong accent or not at all.", "Add lang=\"en\" (or en-NG) to the <html> tag.");

  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim();
  if (!title) add("a11y_title", "medium", "The page has no title", "The title is the first thing a screen reader says, and it names the browser tab.", "Give every page a title that says what it is.");

  const vp = (html.match(/<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*>/i) ?? [""])[0];
  const content = attr(vp, "content") ?? "";
  const maxScale = Number(content.match(/maximum-scale\s*=\s*([\d.]+)/i)?.[1] ?? 10);
  if (/user-scalable\s*=\s*(no|0)/i.test(content) || maxScale < 2) add("a11y_zoom", "high", "Visitors can't zoom in",
    "The page stops phones from zooming, so people with weak eyesight can't make the text bigger.", "Remove user-scalable=no and maximum-scale from the viewport meta tag.");

  const imgs = (html.match(/<img\b[^>]*>/gi) ?? []).filter((i) => !hidden(i) && attr(i, "role") !== "presentation");
  const noAlt = imgs.filter((i) => attr(i, "alt") == null).length;
  if (noAlt) add("a11y_img_alt", noAlt >= 5 ? "high" : "medium", `${noAlt} picture${noAlt === 1 ? " has" : "s have"} no description`,
    "Blind visitors hear nothing (or the file name) for pictures without alt text, and miss what they show.", "Add a short alt description to each picture; use alt=\"\" only for pictures that are pure decoration.");

  // Form fields: labelled by <label for>, by being inside a <label>, or by aria-label / aria-labelledby / title.
  const labelled = new Set((html.match(/<label\b[^>]*>/gi) ?? []).map((l) => attr(l, "for")).filter(Boolean));
  const outside = html.replace(/<label\b[\s\S]*?<\/label>/gi, " ");
  const fields = (outside.match(/<(input|select|textarea)\b[^>]*>/gi) ?? []).filter((f) => {
    const type = (attr(f, "type") ?? "text").toLowerCase();
    if (["hidden", "submit", "button", "reset", "image"].includes(type) || hidden(f)) return false;
    const id = attr(f, "id");
    return !(id && labelled.has(id)) && !attr(f, "aria-label")?.trim() && !attr(f, "aria-labelledby")?.trim() && !attr(f, "title")?.trim();
  }).length;
  if (fields) add("a11y_form_labels", "high", `${fields} form field${fields === 1 ? " has" : "s have"} no label`,
    "A screen reader can't tell the visitor what to type, so forms (contact, order, newsletter) can't be filled in. A placeholder alone disappears when typing starts.", "Give every field a <label> (it can be visually hidden) or an aria-label.");

  let emptyLinks = 0, emptyButtons = 0;
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) if (/\bhref\s*=/i.test(m[1]) && !hidden(`<a${m[1]}>`) && !named(`<a${m[1]}>`, m[2])) emptyLinks++;
  for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) if (!hidden(`<button${m[1]}>`) && !named(`<button${m[1]}>`, m[2])) emptyButtons++;
  if (emptyLinks) add("a11y_link_names", emptyLinks >= 3 ? "medium" : "low", `${emptyLinks} link${emptyLinks === 1 ? " has" : "s have"} no name`,
    "Icon-only links (social media, WhatsApp, logo) are read out as just \"link\", so blind visitors don't know where they go.", "Add an aria-label such as \"WhatsApp us\" or a description on the icon.");
  if (emptyButtons) add("a11y_button_names", emptyButtons >= 3 ? "medium" : "low", `${emptyButtons} button${emptyButtons === 1 ? " has" : "s have"} no name`,
    "Buttons with only an icon (menu, close, search) are read out as just \"button\".", "Add an aria-label such as \"Open menu\".");

  const heads = [...html.matchAll(/<h([1-6])\b/gi)].map((m) => Number(m[1]));
  if (!heads.includes(1)) add("a11y_h1", "low", "No main heading", "Screen reader users jump between headings to find their way; the page has no main (h1) heading to start from.", "Add one h1 heading that says what the page is about.");
  if (heads.some((h, n) => n > 0 && h > heads[n - 1] + 1)) add("a11y_heading_order", "low", "Headings skip levels",
    "Headings jump (for example from h1 to h4), which makes the page's outline confusing when listened to.", "Use heading levels in order: h1, then h2, then h3.");

  if (!/<main\b|role\s*=\s*["']main["']/i.test(html)) add("a11y_landmarks", "low", "The main content isn't marked",
    "Without a <main> area, keyboard and screen reader users can't skip the menu and go straight to the content.", "Wrap the page's main content in a <main> element.");

  const frames = (html.match(/<iframe\b[^>]*>/gi) ?? []).filter((f) => !attr(f, "title")?.trim() && !hidden(f)).length;
  if (frames) add("a11y_iframe_title", "low", `${frames} embedded frame${frames === 1 ? " has" : "s have"} no title`,
    "Embedded maps and videos are read out without saying what they are.", "Give each iframe a title, such as \"Map to our office\".");

  if ((html.match(/\btabindex\s*=\s*["']?[1-9]/gi) ?? []).length) add("a11y_tabindex", "low", "The keyboard order is forced",
    "Some items have a positive tabindex, so keyboard users jump around the page in a confusing order.", "Remove positive tabindex values and let the page order decide.");

  if ((html.match(/<(video|audio)\b[^>]*\bautoplay\b[^>]*>/gi) ?? []).some((v) => !/\bmuted\b/i.test(v))) add("a11y_autoplay", "medium", "Sound plays by itself",
    "Audio that starts on its own talks over screen readers and startles visitors.", "Don't autoplay sound; if a video must start by itself, mute it.");

  return { score: scoreOf(out), issues: out };
}
