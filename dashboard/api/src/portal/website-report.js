// Website report (royalmancloud.com/website-report): the free SEO scan (Google, AI answers, data protection), WebGuard
// (security) and the Speed check run together on one website, with one overall score out of 100 and a "fix it for me"
// service per area. Read-only: the website is only visited, never changed. Same pattern as the SEO scan: scores and
// counts for everyone; the problems themselves open with the owner's key or once that area's fix has been ordered.
import { reportPdf } from "../lib/report-pdf.js";
import { finalAddress, pageSpeed, vitalsIssues } from "../lib/pagespeed.js";
import { z } from "zod";
import { sha256 } from "../lib/crypto.js";
import { runDoctor } from "../lib/doctors.js";
import { normaliseDomain, publicNet, runSeoScan } from "../lib/seo-scan.js";
import { leadKey, stopToken } from "../lib/report-followups.js";

// The areas, in the order shown, each with the service that fixes it.
export const AREAS = [
  { key: "seo", label: "Google, links & mobile (SEO)", fix: "seo-setup" },
  { key: "ai", label: "AI answers (GEO & AEO)", fix: "ai-visibility" },
  { key: "ndpa", label: "Data protection (NDPA)", fix: "ndpa-kit" },
  { key: "security", label: "Security", fix: "webguard-fix" },
  { key: "speed", label: "Speed", fix: "speed-booster-fix" },
  { key: "access", label: "Accessibility (blind & disabled visitors)", fix: "accessibility-fix" },
];
const LEVELS = ["critical", "important", "minor"];
const levelOf = (i) => (LEVELS.includes(i.level) ? i.level : i.severity === "critical" || i.severity === "high" ? "critical" : i.severity === "low" ? "minor" : "important");
const counts = (issues) => Object.fromEntries(LEVELS.map((l) => [l, issues.filter((i) => levelOf(i) === l).length]));
const clean = (i) => ({ code: i.code, level: levelOf(i), title: i.title ?? null, description: i.description ?? null, advice: i.advice ?? null });

// Runs the three checks at once (the SEO scan also gives AI answers, data protection and accessibility); an area whose check fails is left out of the overall score (and says why).
export async function runWebsiteReport(ctx, domain) {
  // Tests: ctx.websiteChecksFor(domain) or ctx.websiteChecks stand in for the real checks.
  const run = ctx.websiteChecksFor?.(domain) ?? ctx.websiteChecks ?? {
    seo: () => runSeoScan(domain, { net: ctx.seoScanNet }),
    security: () => runDoctor("security", domain, ctx),
    speed: () => runDoctor("speed", domain, ctx),
    vitals: async ({ timeoutMs } = {}) => pageSpeed(domain, { key: ctx.cfg.pageSpeed?.key, url: await finalAddress(domain, publicNet().fetch), timeoutMs }),
  };
  // Google's phone test runs after our own checks, not with them: the SEO crawl (up to 150 links) and the speed check
  // load the same website, and on a small server that slowed its answer to Google (1.7 s instead of 0.1 s) and lowered
  // the score the report gave. It gets the time left before the report's limit, at most 90 seconds.
  const started = Date.now();
  const [seo, security, speed] = await Promise.allSettled([run.seo(), run.security(), run.speed()]);
  const [vitalsRun] = await Promise.allSettled([run.vitals ? run.vitals({ timeoutMs: Math.max(20_000, Math.min(90_000, 225_000 - (Date.now() - started))) }) : Promise.resolve(null)]);
  // Core Web Vitals (Google PageSpeed): measured numbers join the Speed area; its score becomes the average of our
  // speed check and Google's phone score. If Google couldn't test the page, the Speed area is our check alone.
  const vitals = vitalsRun.status === "fulfilled" ? vitalsRun.value : null;
  if (speed.status === "fulfilled" && vitals) {
    speed.value = { ...speed.value, issues: [...speed.value.issues, ...vitalsIssues(vitals)],
      score: vitals.lab?.score != null ? Math.round((speed.value.score + vitals.lab.score) / 2) : speed.value.score };
  }
  const got = {
    seo: seo.status === "fulfilled" ? { score: seo.value.score, issues: seo.value.issues,
      ...(seo.value.areas ? { parts: { google: seo.value.areas.Google, mobile: seo.value.areas.Mobile, health: seo.value.areas.Website,
        ...(seo.value.areas.Images != null ? { images: seo.value.areas.Images } : {}), ...(seo.value.areas.Local != null ? { local: seo.value.areas.Local } : {}) } } : {}) } : null,
    ai: seo.status === "fulfilled" && seo.value.ai ? { score: seo.value.ai.score, issues: seo.value.ai.issues, parts: seo.value.ai.parts } : null,
    ndpa: seo.status === "fulfilled" && seo.value.ndpa ? { score: seo.value.ndpa.score, issues: seo.value.ndpa.issues } : null,
    access: seo.status === "fulfilled" && seo.value.access?.score != null ? { score: seo.value.access.score, issues: seo.value.access.issues } : null,
    security: security.status === "fulfilled" ? { score: security.value.score, issues: security.value.issues } : null,
    speed: speed.status === "fulfilled" ? { score: speed.value.score, issues: speed.value.issues, ...(vitals ? { vitals } : {}) } : null,
  };
  const why = { seo: seo.reason, ai: seo.reason, ndpa: seo.reason, access: seo.reason, security: security.reason, speed: speed.reason };
  const areas = AREAS.map((a) => got[a.key]
    ? { key: a.key, label: a.label, score: got[a.key].score, counts: counts(got[a.key].issues), issues: got[a.key].issues.map(clean), ...(got[a.key].parts ? { parts: got[a.key].parts } : {}), ...(got[a.key].vitals ? { vitals: got[a.key].vitals } : {}) }
    : { key: a.key, label: a.label, score: null, error: String(why[a.key]?.message ?? "not checked").slice(0, 200), counts: { critical: 0, important: 0, minor: 0 }, issues: [] });
  const scored = areas.filter((a) => a.score != null);
  if (!scored.length) throw new Error(String(seo.reason?.message ?? "We couldn't reach this website").slice(0, 300));
  const score = Math.round(scored.reduce((n, a) => n + a.score, 0) / scored.length);
  const total = counts(areas.flatMap((a) => a.issues));
  // What to fix first: areas with critical problems, then the lowest scores.
  const priorities = scored.filter((a) => a.issues.length).sort((x, y) => y.counts.critical - x.counts.critical || x.score - y.score).map((a) => a.key);
  return { domain, score, counts: total, areas, priorities };
}

export default async function websiteReportRoutes(app, { ctx }) {
  const { db } = ctx;
  const test = ctx.cfg.env === "test";

  const ownerSignedIn = async (req) => {
    const token = req.cookies?.[ctx.cfg.portalCookieName];
    if (!token || token.startsWith("mfa:")) return false;
    const { rows: [c] } = await db.query(`SELECT c.owner_free FROM customer_sessions s JOIN customers c ON c.id = s.customer_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND c.status <> 'closed'`, [sha256(token)]);
    return Boolean(c?.owner_free);
  };

  app.post("/api/public/website-check", { config: { public: true } }, async (req, reply) => {
    const { url } = z.object({ url: z.string().min(3).max(300) }).parse(req.body ?? {});
    const domain = normaliseDomain(url);
    if (!domain) return reply.code(400).send({ error: "Enter a website address, like mybusiness.com.ng" });
    const ip = sha256(`website-report:${req.ip}`);
    // The owner's account (customers.owner_free), when signed in, always gets a fresh check and no hourly limit.
    const owner = await ownerSignedIn(req);
    if (!owner) {
      const { rows: [fresh] } = await db.query("SELECT id FROM website_checks WHERE domain = $1 AND status IN ('running', 'done') AND created_at > now() - interval '30 minutes' ORDER BY created_at DESC LIMIT 1", [domain]);
      if (fresh) return { id: fresh.id };
    }
    const { rows: [n] } = await db.query(`SELECT count(*) FILTER (WHERE ip_hash = $1 AND created_at > now() - interval '1 hour')::int AS mine,
      min(created_at) FILTER (WHERE ip_hash = $1 AND created_at > now() - interval '1 hour') AS oldest,
      count(*) FILTER (WHERE status = 'running' AND created_at > now() - interval '5 minutes')::int AS running FROM website_checks`, [ip]);
    if (!owner && n.mine >= (ctx.websiteReportLimit ?? (test ? 1000 : 4))) {
      const retryAt = new Date(new Date(n.oldest).getTime() + 3_600_000).toISOString();
      return reply.code(429).send({ error: "You've checked 4 websites in the last hour, the most for one connection.", retryAt });
    }
    if (n.running >= (test ? 1000 : 3)) return reply.code(503).send({ error: "Our checker is busy right now. Please try again in a minute." });
    const { rows: [row] } = await db.query("INSERT INTO website_checks (domain, ip_hash) VALUES ($1, $2) RETURNING id", [domain, ip]);
    const job = (async () => {
      let timer;
      try {
        const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("The website took too long to check")), 240_000); timer.unref?.(); });
        const r = await Promise.race([runWebsiteReport(ctx, domain), late]);
        await db.query("UPDATE website_checks SET status = 'done', score = $2, result = $3, finished_at = now() WHERE id = $1", [row.id, r.score, JSON.stringify(r)]);
      } catch (e) {
        await db.query("UPDATE website_checks SET status = 'failed', error = $2, finished_at = now() WHERE id = $1", [row.id, String(e.message).slice(0, 300)]).catch(() => {});
      } finally { clearTimeout(timer); }
    })();
    if (test) ctx.websiteCheckJob = job;
    return reply.code(202).send({ id: row.id });
  });

  // A report as the visitor may see it: problems in an area open only with the key (whoever ran it) or once its fix is
  // ordered. Also its history: earlier checks of the same website (date and score only).
  async function viewOf(idParam, key) {
    const id = z.string().uuid().safeParse(idParam);
    if (!id.success) return null;
    const { rows: [s] } = await db.query("SELECT id, domain, status, score, result, error, lead_at, owner_key, created_at FROM website_checks WHERE id = $1", [id.data]);
    if (!s) return null;
    // A server restart can leave a check "running" for ever: after 5 minutes it counts as failed.
    if (s.status === "running" && Date.now() - new Date(s.created_at).getTime() > 300_000) { s.status = "failed"; s.error = "The check stopped before finishing"; }
    const base = { id: s.id, domain: s.domain, status: s.status, score: s.score, error: s.error, lead: Boolean(s.lead_at), createdAt: s.created_at };
    if (s.status !== "done") return { ...base, result: null };
    const owner = Boolean(key) && key === s.owner_key;
    const lead = !owner && Boolean(key) && key === leadKey(s.id, s.owner_key);
    const host = s.domain.replace(/^www\./, "");
    const { rows: ordered } = owner ? { rows: [] } : await db.query(`SELECT DISTINCT package_id FROM service_requests WHERE package_id = ANY($1) AND status <> 'cancelled'
      AND regexp_replace(lower(domain_name), '^www\\.', '') = $2`, [AREAS.map((a) => a.fix).concat(["seo-monthly", "ai-visibility-business"]), host]);
    const paid = new Set(ordered.map((r) => r.package_id));
    if (paid.has("seo-monthly")) paid.add("seo-setup");
    if (paid.has("ai-visibility-business")) paid.add("ai-visibility");
    const { rows: pk } = await db.query("SELECT id, name, tagline, description, features, price, billing, needs_domain, delivery_days, category FROM service_packages WHERE id = ANY($1) AND active", [AREAS.map((a) => a.fix)]);
    const fixes = Object.fromEntries(pk.map((p) => [p.id, { ...p, price: Number(p.price) }]));
    const areas = s.result.areas.map((a) => {
      const fix = AREAS.find((x) => x.key === a.key)?.fix;
      const open = owner || paid.has(fix);
      // Left their details: each problem is shown, without the how-to-fix (that comes with the fix).
      const issues = open ? a.issues : lead ? a.issues.map((i) => ({ ...i, advice: null }))
        : a.issues.map((i, n) => ({ code: `locked-${a.key}-${n}`, level: i.level, locked: true }));
      return { ...a, locked: !open && !lead, issues, fix: !open && a.issues.length && fixes[fix] ? fixes[fix] : null };
    });
    const { rows: history } = await db.query(`SELECT created_at AS at, score FROM website_checks WHERE regexp_replace(domain, '^www\\.', '') = $1
      AND status = 'done' AND score IS NOT NULL AND created_at < $2 ORDER BY created_at DESC LIMIT 6`, [host, s.created_at]);
    return { ...base, access: owner ? "full" : lead ? "details" : "locked", result: { ...s.result, areas }, history: history.map((h) => ({ at: h.at, score: Number(h.score) })) };
  }

  app.get("/api/public/website-check/:id", { config: { public: true } }, async (req, reply) => {
    const v = await viewOf(req.params.id, req.query?.key);
    return v ?? reply.code(404).send({ error: "Report not found" });
  });

  // The same report as a PDF to keep, print or send on: scores, problems (as open as on the page), what to fix first,
  // and how the score is worked out.
  app.get("/api/public/website-check/:id/pdf", { config: { public: true } }, async (req, reply) => {
    const v = await viewOf(req.params.id, req.query?.key);
    if (!v || v.status !== "done") return reply.code(404).send({ error: "Report not found" });
    reply.header("content-type", "application/pdf").header("content-disposition", `attachment; filename="website-report-${v.domain.replace(/[^a-z0-9.-]/gi, "")}.pdf"`).header("cache-control", "private, no-store");
    return reportPdf({ blocks: reportBlocks(v, ctx.cfg.portalUrl), footer: `Royalman Cloud Website Report for ${v.domain} - royalmancloud.com/website-report` });
  });

  // A badge a business can put on its own website: its latest Website Report score (last 90 days), linking back to the
  // report page. Plain SVG; any website may show it. No report yet: "check yours".
  app.get("/api/public/website-badge/:file", { config: { public: true } }, async (req, reply) => {
    const domain = normaliseDomain(String(req.params.file).replace(/\.svg$/i, ""));
    const { rows: [w] } = domain ? await db.query(`SELECT score FROM website_checks WHERE regexp_replace(domain, '^www\\.', '') = regexp_replace($1, '^www\\.', '')
      AND status = 'done' AND score IS NOT NULL AND created_at > now() - interval '90 days' ORDER BY created_at DESC LIMIT 1`, [domain]) : { rows: [] };
    reply.header("content-type", "image/svg+xml; charset=utf-8").header("cache-control", "public, max-age=3600").header("access-control-allow-origin", "*");
    return badgeSvg(w ? Number(w.score) : null);
  });

  // The stop link in a follow-up email: no more follow-ups to that email address.
  app.get("/api/public/website-check/:id/stop", { config: { public: true } }, async (req, reply) => {
    const id = z.string().uuid().safeParse(req.params.id);
    const { rows: [w] } = id.success ? await db.query("SELECT id, email, owner_key FROM website_checks WHERE id = $1", [id.data]) : { rows: [] };
    const ok = w && w.email && String(req.query?.t ?? "") === stopToken(w.id, w.owner_key);
    if (ok) await db.query("UPDATE website_checks SET followup_stop_at = now() WHERE email = $1 AND followup_stop_at IS NULL", [w.email]);
    reply.code(ok ? 200 : 404).type("text/html; charset=utf-8");
    return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Royalman Cloud</title><body style="font-family:system-ui,sans-serif;max-width:520px;margin:60px auto;padding:0 20px;line-height:1.5"><h1 style="font-size:22px">${ok ? "Done: no more emails about your Website Report." : "This link doesn't work."}</h1><p>${ok ? "You won't get any more follow-up emails from us about it." : "It may have been copied wrongly. Reply to our email and we'll stop them for you."}</p><p><a href="/">Royalman Cloud</a></p></body>`;
  });

  app.post("/api/public/website-check/:id/lead", { config: { public: true } }, async (req, reply) => {
    const id = z.string().uuid().parse(req.params.id);
    const b = z.object({ name: z.string().trim().min(2).max(80), email: z.string().trim().email().max(200), phone: z.string().trim().max(30).optional() }).parse(req.body ?? {});
    const { rows: [c] } = await db.query("UPDATE website_checks SET name = $2, email = lower($3), phone = $4, lead_at = now() WHERE id = $1 AND lead_at IS NULL AND status = 'done' RETURNING domain, score, owner_key", [id, b.name, b.email, b.phone || null]);
    if (!c) {
      // Someone already left details for this report: this visitor still gets the problems opened (the first person's
      // details are kept, and the team isn't told twice).
      const { rows: [w] } = await db.query("SELECT owner_key FROM website_checks WHERE id = $1 AND status = 'done'", [id]);
      return w ? { ok: true, key: leadKey(id, w.owner_key) } : reply.code(404).send({ error: "Report not found" });
    }
    const link = `${String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "")}/website-report?id=${id}&key=${c.owner_key}`;
    const line = `Website report lead: ${b.name} <${b.email}>${b.phone ? `, ${b.phone}` : ""} wants help with ${c.domain}, which scored ${c.score}/100. Full report: ${link}`;
    await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('doctor_lead', $1, $2, 'staff')", [`Website report lead: ${c.domain} (${c.score}/100)`, line]);
    await ctx.automation?.notify?.(`🟢 ${line}`)?.catch?.(() => {});
    return { ok: true, key: leadKey(id, c.owner_key) };
  });
}

// Two-part badge: "Website score · Royalman Cloud" | "95/100" (green 90+, amber 70+, red below; grey with no report).
export function badgeSvg(score) {
  const left = "Website score · Royalman Cloud", right = score == null ? "check yours" : `${score}/100`;
  const colour = score == null ? "#6b7280" : score >= 90 ? "#15803d" : score >= 70 ? "#b45309" : "#b91c1c";
  const w = (t) => Math.round(t.length * 6.6 + 16);
  const lw = w(left), rw = w(right), all = lw + rw;
  const label = score == null ? "Check your website score with Royalman Cloud" : `Website score ${score} out of 100, checked by Royalman Cloud`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${all}" height="22" role="img" aria-label="${label}"><title>${label}</title>`
    + `<rect width="${all}" height="22" rx="4" fill="#111827"/><rect x="${lw}" width="${rw}" height="22" rx="4" fill="${colour}"/><rect x="${lw}" width="4" height="22" fill="${colour}"/>`
    + `<g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11"><text x="8" y="15">${left}</text><text x="${lw + 8}" y="15" font-weight="bold">${right}</text></g></svg>`;
}

// How the score is worked out: shown on the page and printed in the PDF.
export const METHOD = [
  "Each area starts at 100 and loses points for every problem a real check found: more for critical problems, fewer for minor ones.",
  "The website score is the average of the areas that could be checked. An area we couldn't check is left out of the average and says why; it never counts as passed.",
  "Speed also uses Google PageSpeed when Google can test the page: real visitors' Core Web Vitals (if Google has enough of them) and a test load on a phone. Only numbers Google measured are shown.",
  "We look at the home page the way Google, AI assistants and a visitor's phone do, plus robots.txt, the sitemap, llms.txt, the security certificate and the links on the page. Nothing on the website is changed.",
  "AEO (answers): questions and answers, text that AI can read without JavaScript, and signs the page is current. GEO (AI recommendations): whether AI tools may read the website, business details in schema, contact details, an About page and llms.txt.",
  "A good score can't promise a place on Google or in AI answers; it means nothing we checked stands in the way.",
];
const PART_NAMES = { google: "Google", mobile: "Mobile", health: "Website health", images: "Images & sharing", local: "Local SEO", aeo: "AEO (answers)", geo: "GEO (AI recommendations)" };

// The report as PDF blocks (lib/report-pdf.js).
export function reportBlocks(v, portalUrl = "https://royalmancloud.com") {
  const r = v.result;
  const at = new Date(v.createdAt).toLocaleString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const n = (c) => `${c.critical} critical, ${c.important} important, ${c.minor} minor`;
  const out = [
    { type: "title", text: "Website Report" },
    { type: "h3", text: v.domain },
    { type: "p", text: `Checked ${at} (Nigeria time) by Royalman Cloud.` },
    { type: "h2", text: `Website score: ${r.score} / 100` },
    { type: "p", text: `Problems found: ${n(r.counts)}.` },
  ];
  for (const a of r.areas) out.push({ type: "li", text: a.score == null ? `${a.label}: not checked${a.error && a.error !== "not checked" ? ` (${a.error})` : ""}` : `${a.label}: ${a.score} / 100${a.parts ? ` (${Object.entries(a.parts).filter(([, s]) => s != null).map(([k, s]) => `${PART_NAMES[k] ?? k} ${s}`).join(", ")})` : ""}` });
  if (v.history?.length) {
    out.push({ type: "h2", text: "Earlier checks of this website" });
    for (const h of v.history) out.push({ type: "li", text: `${new Date(h.at).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric" })}: ${h.score} / 100` });
  }
  if (r.priorities?.length) {
    out.push({ type: "h2", text: "What to fix first" });
    for (const k of r.priorities) { const a = r.areas.find((x) => x.key === k); if (a) out.push({ type: "li", text: `${a.label}: ${n(a.counts)} (score ${a.score})` }); }
  }
  for (const a of r.areas) {
    out.push({ type: "h2", text: `${a.label}${a.score != null ? `: ${a.score} / 100` : ""}` });
    if (a.vitals) out.push(...vitalsBlocks(a.vitals));
    if (a.score == null) { out.push({ type: "p", text: `${a.error && a.error !== "not checked" ? `Not checked: ${a.error}.` : "This area couldn't be checked."} It is left out of the website score.` }); continue; }
    if (!a.issues.length) { out.push({ type: "p", text: "No problems found." }); continue; }
    if (a.locked) {
      out.push({ type: "p", text: `${a.issues.length} problem${a.issues.length === 1 ? "" : "s"} found (${n(a.counts)}). The details and how to fix them open with the fix${a.fix ? `, ${a.fix.name}` : ""}, or ask us to go through them with you.` });
      continue;
    }
    for (const i of a.issues) {
      out.push({ type: "h3", text: `${i.level[0].toUpperCase()}${i.level.slice(1)}: ${i.title ?? i.code}` });
      if (i.description) out.push({ type: "p", text: i.description });
      if (i.advice) out.push({ type: "p", text: `How to fix: ${i.advice}` });
    }
  }
  out.push({ type: "h2", text: "How the score works" });
  for (const m of METHOD) out.push({ type: "li", text: m });
  out.push({ type: "h2", text: "Get help" });
  out.push({ type: "p", text: `See this report online and order any fix: ${String(portalUrl ?? "").replace(/\/$/, "")}/website-report?id=${v.id}. WhatsApp and email support: royalmancloud.com/contact.` });
  return out;
}

const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
function vitalsBlocks(v) {
  const out = [{ type: "h3", text: "Core Web Vitals (Google PageSpeed, phone)" }];
  if (v.field) out.push({ type: "li", text: `Real visitors, last 28 days: ${[v.field.lcp != null && `LCP ${secs(v.field.lcp)}`, v.field.inp != null && `INP ${Math.round(v.field.inp)} ms`, v.field.cls != null && `CLS ${v.field.cls.toFixed(2)}`].filter(Boolean).join(", ")}${v.field.passed != null ? (v.field.passed ? " (passes)" : " (doesn't pass yet)") : ""}` });
  else out.push({ type: "li", text: "Real visitors: Google doesn't have enough visits to this website yet to measure it." });
  if (v.lab) out.push({ type: "li", text: `Test load: PageSpeed score ${v.lab.score} / 100${v.lab.lcp != null ? `, LCP ${secs(v.lab.lcp)}` : ""}${v.lab.cls != null ? `, CLS ${v.lab.cls.toFixed(2)}` : ""}${v.lab.tbt != null ? `, blocking time ${Math.round(v.lab.tbt)} ms` : ""}` });
  return out;
}
