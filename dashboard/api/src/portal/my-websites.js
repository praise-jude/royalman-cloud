// Account → My websites: one card per website address, bringing together what each service already knows — hosting,
// the website builder, uptime monitors, the AI Website Doctor, the in-depth audits and the free Website Report. Read
// only: nothing is checked or changed here, it only reads what the other services stored.
const hostOf = (s) => { try { return new URL(/^https?:\/\//.test(s) ? s : `https://${s}`).host.toLowerCase().replace(/^www\./, ""); } catch { return null; } };

export default async function myWebsitesRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const base = cfg.appsBaseDomain || "royalmancloud.com";

  app.get("/api/account/my-websites", { config: { customer: true } }, async (req) => {
    const me = req.customer.id;
    const sites = new Map();
    const site = (h) => { if (!sites.has(h)) sites.set(h, { host: h, sources: [], hosting: null, builder: null, uptime: null, doctor: null, audit: null, report: null }); return sites.get(h); };

    const { rows: hosted } = await db.query(`SELECT h.domain, h.status, h.temporary, h.cf_status, s.id AS service_id FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id
      WHERE s.customer_id = $1 AND s.status NOT IN ('terminated', 'failed') ORDER BY h.created_at`, [me]);
    for (const h of hosted) { const x = site(hostOf(h.domain)); x.sources.push("hosting"); x.hosting = { status: h.status, temporary: h.temporary, sslReady: h.temporary || h.cf_status === "active" }; }

    const { rows: built } = await db.query("SELECT id, slug, status, custom_domain, domain_status FROM sites WHERE customer_id = $1 ORDER BY created_at", [me]);
    for (const b of built) {
      const x = site(hostOf(b.custom_domain && b.domain_status === "active" ? b.custom_domain : `${b.slug}.${base}`));
      x.sources.push("builder"); x.builder = { id: b.id, status: b.status, ownDomain: b.custom_domain ?? null };
    }

    const { rows: mons } = await db.query(`SELECT m.id, m.url, m.status, m.last_checked_at, m.last_ms,
        (SELECT round(100.0 * count(*) FILTER (WHERE ok) / NULLIF(count(*), 0), 2) FROM uptime_checks c WHERE c.monitor_id = m.id AND c.at > now() - interval '30 days')::float AS pct30,
        (SELECT count(*) FROM uptime_incidents i WHERE i.monitor_id = m.id AND i.started_at > now() - interval '30 days')::int AS outages30
      FROM uptime_monitors m WHERE m.customer_id = $1 ORDER BY m.created_at`, [me]);
    for (const m of mons) {
      const h = hostOf(m.url); if (!h) continue;
      const x = site(h);
      if (!x.uptime) { x.sources.push("monitoring"); x.uptime = { status: m.status, pct30: m.pct30, outages30: m.outages30, responseMs: m.last_ms, checkedAt: m.last_checked_at }; }
    }

    const { rows: docs } = await db.query("SELECT id, domain, status, health, response_ms, last_full_at FROM doctor_sites WHERE customer_id = $1", [me]);
    for (const d of docs) {
      const x = site(hostOf(d.domain));
      const { rows: [open] } = await db.query("SELECT count(*)::int AS n FROM doctor_issues WHERE site_id = $1 AND status = 'open'", [d.id]);
      x.sources.push("doctor"); x.doctor = { id: d.id, status: d.status, health: d.health, openIssues: open?.n ?? null, checkedAt: d.last_full_at };
    }

    const hosts = [...sites.keys()];
    if (hosts.length) {
      const { rows: audits } = await db.query(`SELECT DISTINCT ON (regexp_replace(lower(domain), '^www\\.', '')) regexp_replace(lower(domain), '^www\\.', '') AS host, id, score, created_at
        FROM website_audits WHERE customer_id = $1 AND status = 'done' ORDER BY regexp_replace(lower(domain), '^www\\.', ''), created_at DESC`, [me]).catch(() => ({ rows: [] }));
      for (const a of audits) if (sites.has(a.host)) sites.get(a.host).audit = { id: a.id, score: a.score, at: a.created_at };
      // The free Website Report: scores are public for any address; the latest finished one per website.
      const { rows: reps } = await db.query(`SELECT DISTINCT ON (domain) domain, id, score, created_at FROM website_checks
        WHERE domain = ANY($1) AND status = 'done' ORDER BY domain, created_at DESC`, [hosts]);
      for (const r of reps) sites.get(r.domain).report = { id: r.id, score: r.score, at: r.created_at };
    }

    // What needs a look first: down, open Doctor problems, a low score, uptime under 99%.
    const attention = (x) => {
      const why = [];
      if (x.uptime?.status === "down" || x.doctor?.status === "offline") why.push("down right now");
      if (x.doctor?.openIssues) why.push(`${x.doctor.openIssues} problem${x.doctor.openIssues === 1 ? "" : "s"} found by the Website Doctor`);
      if (x.uptime?.pct30 != null && x.uptime.pct30 < 99) why.push(`uptime ${x.uptime.pct30}% in 30 days`);
      const score = x.audit?.score ?? x.report?.score;
      if (score != null && score < 60) why.push(`website score ${score}/100`);
      if (x.hosting && !x.hosting.sslReady) why.push("HTTPS not ready yet");
      return why;
    };
    const list = [...sites.values()].map((x) => ({ ...x, attention: attention(x) }))
      .sort((a, b) => b.attention.length - a.attention.length || a.host.localeCompare(b.host));
    return { sites: list };
  });
}
