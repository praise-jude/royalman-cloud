// Website report (royalmancloud.com/website-report): the free SEO scan (Google, AI answers, data protection), WebGuard
// (security) and the Speed check run together on one website, with one overall score out of 100 and a "fix it for me"
// service per area. Read-only: the website is only visited, never changed. Same pattern as the SEO scan: scores and
// counts for everyone; the problems themselves open with the owner's key or once that area's fix has been ordered.
import { z } from "zod";
import { sha256 } from "../lib/crypto.js";
import { runDoctor } from "../lib/doctors.js";
import { normaliseDomain, runSeoScan } from "../lib/seo-scan.js";
import { stopToken } from "../lib/report-followups.js";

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
  };
  const [seo, security, speed] = await Promise.allSettled([run.seo(), run.security(), run.speed()]);
  const got = {
    seo: seo.status === "fulfilled" ? { score: seo.value.score, issues: seo.value.issues } : null,
    ai: seo.status === "fulfilled" && seo.value.ai ? { score: seo.value.ai.score, issues: seo.value.ai.issues } : null,
    ndpa: seo.status === "fulfilled" && seo.value.ndpa ? { score: seo.value.ndpa.score, issues: seo.value.ndpa.issues } : null,
    access: seo.status === "fulfilled" && seo.value.access?.score != null ? { score: seo.value.access.score, issues: seo.value.access.issues } : null,
    security: security.status === "fulfilled" ? { score: security.value.score, issues: security.value.issues } : null,
    speed: speed.status === "fulfilled" ? { score: speed.value.score, issues: speed.value.issues } : null,
  };
  const why = { seo: seo.reason, ai: seo.reason, ndpa: seo.reason, access: seo.reason, security: security.reason, speed: speed.reason };
  const areas = AREAS.map((a) => got[a.key]
    ? { key: a.key, label: a.label, score: got[a.key].score, counts: counts(got[a.key].issues), issues: got[a.key].issues.map(clean) }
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
        const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("The website took too long to check")), 170_000); timer.unref?.(); });
        const r = await Promise.race([runWebsiteReport(ctx, domain), late]);
        await db.query("UPDATE website_checks SET status = 'done', score = $2, result = $3, finished_at = now() WHERE id = $1", [row.id, r.score, JSON.stringify(r)]);
      } catch (e) {
        await db.query("UPDATE website_checks SET status = 'failed', error = $2, finished_at = now() WHERE id = $1", [row.id, String(e.message).slice(0, 300)]).catch(() => {});
      } finally { clearTimeout(timer); }
    })();
    if (test) ctx.websiteCheckJob = job;
    return reply.code(202).send({ id: row.id });
  });

  app.get("/api/public/website-check/:id", { config: { public: true } }, async (req, reply) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return reply.code(404).send({ error: "Report not found" });
    const { rows: [s] } = await db.query("SELECT id, domain, status, score, result, error, lead_at, owner_key, created_at FROM website_checks WHERE id = $1", [id.data]);
    if (!s) return reply.code(404).send({ error: "Report not found" });
    // A server restart can leave a check "running" for ever: after 5 minutes it counts as failed.
    if (s.status === "running" && Date.now() - new Date(s.created_at).getTime() > 300_000) { s.status = "failed"; s.error = "The check stopped before finishing"; }
    const base = { id: s.id, domain: s.domain, status: s.status, score: s.score, error: s.error, lead: Boolean(s.lead_at), createdAt: s.created_at };
    if (s.status !== "done") return { ...base, result: null };
    const owner = req.query?.key === s.owner_key;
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
      return { ...a, locked: !open, issues: open ? a.issues : a.issues.map((i, n) => ({ code: `locked-${a.key}-${n}`, level: i.level, locked: true })),
        fix: !open && a.issues.length && fixes[fix] ? fixes[fix] : null };
    });
    return { ...base, result: { ...s.result, areas } };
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
    if (!c) return reply.code(404).send({ error: "Report not found, or details already sent" });
    const link = `${String(ctx.cfg.portalUrl ?? "").replace(/\/$/, "")}/website-report?id=${id}&key=${c.owner_key}`;
    const line = `Website report lead: ${b.name} <${b.email}>${b.phone ? `, ${b.phone}` : ""} wants help with ${c.domain}, which scored ${c.score}/100. Full report: ${link}`;
    await db.query("INSERT INTO notifications (kind, subject, body, channel) VALUES ('doctor_lead', $1, $2, 'staff')", [`Website report lead: ${c.domain} (${c.score}/100)`, line]);
    await ctx.automation?.notify?.(`🟢 ${line}`)?.catch?.(() => {});
    return { ok: true };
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
