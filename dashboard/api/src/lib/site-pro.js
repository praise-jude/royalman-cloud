// Website Pro reminders (migration 013_site_pro.sql) and own-domain checks. Every 10 minutes: one email 7 days before a site's Pro ends and one
// when it has ended (the site keeps working as a free site: badge back, extras hidden — nothing is deleted).
// Each email is sent once per end date (dedupe key), so renewing early or late never repeats or skips one.
export function createSitePro({ db, mailer, cfg, log, domains, now = () => Date.now() }) {
  const base = cfg.appsBaseDomain || "royalmancloud.com";
  const portal = cfg.portalUrl || "";
  const fmt = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

  async function send(s, kind, subject, body) {
    const key = `${kind}:${s.id}:${new Date(s.pro_until).toISOString().slice(0, 10)}`;
    const { rows } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id",
      [s.customer_id, kind, subject, body, key]);
    const m = typeof mailer === "function" ? mailer() : mailer;
    if (rows.length) await m?.deliver(rows[0].id).catch((e) => log?.warn({ err: e.message }, "site pro email failed"));
    return rows.length > 0;
  }

  // Own domains waiting for the customer's DNS record: ask Cloudflare again; email the owner once it's live.
  async function checkDomains() {
    if (!domains?.configured) return;
    const { rows } = await db.query("SELECT id, slug, customer_id, custom_domain, domain_cf_id, domain_status FROM sites WHERE domain_status = 'pending' AND domain_cf_id IS NOT NULL LIMIT 100");
    for (const s of rows) {
      const st = await domains.check(s.domain_cf_id).catch(() => null);
      if (!st) continue;
      await db.query("UPDATE sites SET domain_status = $2, domain_error = $3, domain_checked_at = now() WHERE id = $1", [s.id, st.status, st.error]);
      if (st.status === "active") {
        const { rows: n } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,'site_domain',$2,$3,$4) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id",
          [s.customer_id, `${s.custom_domain} is live`, `Your website now opens at https://${s.custom_domain} with a secure HTTPS address. Your old ${s.slug}.${base} address forwards there automatically.`, `site_domain:${s.id}:${s.custom_domain}`]);
        const m = typeof mailer === "function" ? mailer() : mailer;
        if (n.length) await m?.deliver(n[0].id).catch(() => {});
      }
    }
  }

  async function tick() {
    await checkDomains().catch((e) => log?.warn({ err: e.message }, "domain check failed"));
    const at = new Date(now()).toISOString();
    let sent = 0;
    const { rows: soon } = await db.query(
      `SELECT id, slug, customer_id, pro_until FROM sites WHERE status <> 'suspended'
       AND pro_until > $1::timestamptz AND pro_until <= $1::timestamptz + interval '7 days'`, [at]);
    for (const s of soon) {
      if (await send(s, "site_pro_soon", `Website Pro for ${s.slug}.${base} ends on ${fmt(s.pro_until)}`,
        `Your Website Pro for ${s.slug}.${base} ends on ${fmt(s.pro_until)}. Renew to keep your extra pages, the bigger gallery, item photos and no badge: ${portal}/account/sites\n\nIf you don't renew, your website stays online as a free site.`)) sent++;
    }
    const { rows: ended } = await db.query(
      `SELECT id, slug, customer_id, pro_until FROM sites WHERE status <> 'suspended'
       AND pro_until <= $1::timestamptz AND pro_until > $1::timestamptz - interval '3 days'`, [at]);
    for (const s of ended) {
      if (await send(s, "site_pro_ended", `Website Pro for ${s.slug}.${base} has ended`,
        `Website Pro for ${s.slug}.${base} ended on ${fmt(s.pro_until)}. Your website is still online as a free site: extra pages, item photos and photos after the first 8 are hidden (not deleted), and the "Made with Royalman Cloud" badge is back.\n\nRenew any time to bring everything back at once: ${portal}/account/sites`)) sent++;
    }
    return sent;
  }

  let timer = null;
  return {
    tick, checkDomains,
    start(intervalMs = 10 * 60 * 1000) { tick().catch(() => {}); timer = setInterval(() => tick().catch((e) => log?.warn({ err: e.message }, "site pro tick failed")), intervalMs); timer.unref?.(); },
    stop() { clearInterval(timer); },
  };
}
