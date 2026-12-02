// AI Website Doctor — the repairs. Only these exist: each is a fixed action through the root helper's validated jobs
// (scripts/linux/hostctl.mjs) or our own services — never a command written by AI. Every repair follows the same path:
// restore point → apply → verify with a real check → keep, or undo by itself if the check fails.
// mode: "auto" may run without asking (safe, undoable); "approval" needs the customer's (or owner's) OK first.
// Sensitive areas (DNS, billing, customer data, logins, payments, databases) have no repair here at all.
export const REPAIRS = {
  restart_app: { title: "Restart the website's app and PHP", mode: "auto", risk: "low", hosted: true,
    plan: "Restart the website's Node.js/Python app (if it has one) and its PHP, then check the site answers." },
  clear_cdn: { title: "Clear the CDN cache", mode: "auto", risk: "low", hosted: true, plan: "Empty Cloudflare's copy so visitors get the newest version." },
  block_sensitive_files: { title: "Block private files from download", mode: "auto", risk: "low", hosted: true,
    plan: "Tell the web server to refuse files like .env, .sql, .bak and backup archives, then check they're no longer downloadable." },
  security_headers: { title: "Add security headers", mode: "approval", risk: "low", hosted: true,
    plan: "Send HSTS, X-Content-Type-Options, X-Frame-Options (same site only), Referrer-Policy and Permissions-Policy. A site that's shown inside another website's frame would stop showing there." },
  enable_cdn: { title: "Turn on the global CDN", mode: "approval", risk: "low", hosted: true, plan: "Serve the website from Cloudflare servers near visitors (pages kept 10 minutes, cleared on every deploy)." },
  create_robots: { title: "Create robots.txt", mode: "approval", risk: "low", hosted: true, plan: "Add a robots.txt that lets search engines in and points them to the sitemap. Never replaces an existing file." },
  create_sitemap: { title: "Create sitemap.xml", mode: "approval", risk: "low", hosted: true, plan: "Add a sitemap listing the pages linked from the home page. Never replaces an existing file." },
  fix_permissions: { title: "Fix unsafe file permissions", mode: "approval", risk: "low", hosted: true, plan: "Remove 'anyone can write' from files and folders in the website (777 → 755/644)." },
  shrink_images: { title: "Shrink images", mode: "approval", risk: "medium", hosted: true, plan: "Take a backup, then save large JPG/PNG photos again smaller. The backup can bring the originals back." },
  rollback_deploy: { title: "Roll back to the previous working version", mode: "approval", risk: "medium", hosted: true,
    plan: "Put the version before the newest deploy back live (from GitHub history), then check the site works. The newest version stays kept and can be put back." },
};
export const REPAIR_CODES = Object.keys(REPAIRS);

// The steps of each repair. t = { site (doctor_sites row), hosting: { site, svc } , queue, jobs, cdn, db, check(quick|full) }.
// Each returns { backup?, verify: async () => boolean, undo?: async () => void, note }.
export const ACTIONS = {
  async restart_app(t) {
    const r = await t.queue.run({ action: "restart_apps", user: t.hosting.svc.account });
    return { note: `Restarted: ${r.restarted.join(", ")}`, verify: async () => (await t.check("quick")).status === "online" };
  },
  async clear_cdn(t) {
    await t.cdn.purge([t.hosting.site.domain]);
    await t.db.query("UPDATE hosting_sites SET cdn_purged_at = now() WHERE id = $1", [t.hosting.site.id]);
    return { note: "Cloudflare's copy cleared", verify: async () => (await t.check("quick")).status !== "offline" };
  },
  async block_sensitive_files(t) {
    await t.queue.run({ action: "doctor_site_option", user: t.hosting.svc.account, domain: t.hosting.site.domain, option: "blockSensitive", on: true });
    if (t.hosting.site.cdn) await t.cdn.purge([t.hosting.site.domain]).catch(() => {});
    return { backup: { option: "blockSensitive", was: false }, note: "The web server now refuses private files by name",
      verify: async () => !(await t.check("full")).issues.some((i) => i.code === "sensitive_exposed"),
      undo: () => t.queue.run({ action: "doctor_site_option", user: t.hosting.svc.account, domain: t.hosting.site.domain, option: "blockSensitive", on: false }) };
  },
  async security_headers(t) {
    await t.queue.run({ action: "doctor_site_option", user: t.hosting.svc.account, domain: t.hosting.site.domain, option: "headers", on: true });
    if (t.hosting.site.cdn) await t.cdn.purge([t.hosting.site.domain]).catch(() => {});
    return { backup: { option: "headers", was: false }, note: "Security headers added",
      verify: async () => { const r = await t.check("full"); return r.status !== "offline" && !r.issues.some((i) => i.code === "headers_missing"); },
      undo: () => t.queue.run({ action: "doctor_site_option", user: t.hosting.svc.account, domain: t.hosting.site.domain, option: "headers", on: false }) };
  },
  async enable_cdn(t) {
    await t.queue.run({ action: "set_site_cdn", user: t.hosting.svc.account, domain: t.hosting.site.domain, ttl: 600 });
    await t.db.query("UPDATE hosting_sites SET cdn = true, cdn_ttl = 600, cdn_applied = 600 WHERE id = $1", [t.hosting.site.id]);
    await t.cdn.sync?.();
    return { backup: { cdn: false }, note: "Global CDN on (pages kept 10 minutes)", verify: async () => (await t.check("quick")).status === "online",
      undo: async () => { await t.queue.run({ action: "set_site_cdn", user: t.hosting.svc.account, domain: t.hosting.site.domain, ttl: null }); await t.db.query("UPDATE hosting_sites SET cdn = false, cdn_applied = NULL WHERE id = $1", [t.hosting.site.id]); await t.cdn.sync?.(); } };
  },
  async create_robots(t) {
    const content = `User-agent: *\nAllow: /\n\nSitemap: https://${t.hosting.site.domain}/sitemap.xml\n`;
    await t.queue.run({ action: "doctor_write_file", user: t.hosting.svc.account, domain: t.hosting.site.domain, name: "robots.txt", content });
    return { backup: { created: "robots.txt", content }, note: "robots.txt created", verify: async () => !(await t.check("full")).issues.some((i) => i.code === "robots_missing"),
      undo: () => t.queue.run({ action: "doctor_remove_file", user: t.hosting.svc.account, domain: t.hosting.site.domain, name: "robots.txt", content }) };
  },
  async create_sitemap(t) {
    const pages = [...new Set(["/", ...(t.lastFacts?.links?.internal ?? [])])].filter((p) => !/\.(png|jpe?g|gif|webp|pdf|zip|css|js)$/i.test(p)).slice(0, 500);
    const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const content = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((p) => `  <url><loc>${esc(`https://${t.hosting.site.domain}${p}`)}</loc></url>`).join("\n")}\n</urlset>\n`;
    await t.queue.run({ action: "doctor_write_file", user: t.hosting.svc.account, domain: t.hosting.site.domain, name: "sitemap.xml", content });
    return { backup: { created: "sitemap.xml", content }, note: `sitemap.xml created with ${pages.length} page${pages.length > 1 ? "s" : ""}`,
      verify: async () => !(await t.check("full")).issues.some((i) => i.code === "sitemap_missing"),
      undo: () => t.queue.run({ action: "doctor_remove_file", user: t.hosting.svc.account, domain: t.hosting.site.domain, name: "sitemap.xml", content }) };
  },
  async fix_permissions(t) {
    const r = await t.queue.run({ action: "doctor_fix_perms", user: t.hosting.svc.account, domain: t.hosting.site.domain });
    return { backup: { files: r.files }, note: `Write-for-everyone removed from ${r.fixed} item${r.fixed === 1 ? "" : "s"}`,
      verify: async () => (await t.check("quick")).status !== "offline" };
  },
  async shrink_images(t) {
    const b = await t.jobs.backup(t.hosting.svc, "manual");
    await b.done;
    const { rows: [bk] } = await t.db.query("SELECT * FROM hosting_backups WHERE service_id = $1 ORDER BY created_at DESC LIMIT 1", [t.hosting.svc.id]);
    const s = await t.jobs.shrinkImages(t.hosting.svc, t.hosting.site);
    await s.done;
    return { backup: { hostingBackup: bk?.file ?? null, backupId: bk?.id ?? null }, note: s.result()?.log ?? "Images shrunk",
      verify: async () => (await t.check("quick")).status === "online",
      undo: bk ? async () => { const r = await t.jobs.restore(t.hosting.svc, bk, "files"); await r.done; } : null };
  },
  async rollback_deploy(t) {
    const { rows: [prev] } = await t.db.query(`SELECT * FROM hosting_deploys WHERE site_id = $1 AND status = 'ready' AND kind <> 'preview' AND release IS NOT NULL AND release <> $2
      ORDER BY created_at DESC LIMIT 1`, [t.hosting.site.id, t.hosting.site.git_release ?? ""]);
    if (!prev) throw new Error("there is no earlier working version kept to go back to");
    const { rows: [cur] } = await t.db.query("SELECT * FROM hosting_deploys WHERE site_id = $1 AND release = $2 AND status = 'ready' ORDER BY created_at DESC LIMIT 1", [t.hosting.site.id, t.hosting.site.git_release ?? ""]);
    const r = await t.jobs.rollback(t.hosting.svc, t.hosting.site, prev);
    await r.done;
    return { backup: { previousRelease: t.hosting.site.git_release, previousDeployId: cur?.id ?? null }, note: `Back on ${prev.sha?.slice(0, 7) ?? "the previous version"} (${prev.message ?? ""})`,
      verify: async () => (await t.check("quick")).status === "online",
      undo: cur ? async () => { const { rows: [site] } = await t.db.query("SELECT * FROM hosting_sites WHERE id = $1", [t.hosting.site.id]); const u = await t.jobs.rollback(t.hosting.svc, site, cur); await u.done; } : null };
  },
};

// "Roll back" on a finished repair, from the restore point it saved (restarts and cache clears change nothing to undo).
export const UNDO = {
  block_sensitive_files: (t) => t.queue.run({ action: "doctor_site_option", user: t.hosting.svc.account, domain: t.hosting.site.domain, option: "blockSensitive", on: false }),
  security_headers: (t) => t.queue.run({ action: "doctor_site_option", user: t.hosting.svc.account, domain: t.hosting.site.domain, option: "headers", on: false }),
  async enable_cdn(t) {
    await t.queue.run({ action: "set_site_cdn", user: t.hosting.svc.account, domain: t.hosting.site.domain, ttl: null });
    await t.db.query("UPDATE hosting_sites SET cdn = false, cdn_applied = NULL WHERE id = $1", [t.hosting.site.id]);
    await t.cdn?.sync?.();
  },
  create_robots: (t, b) => t.queue.run({ action: "doctor_remove_file", user: t.hosting.svc.account, domain: t.hosting.site.domain, name: "robots.txt", content: b.content ?? "" }),
  create_sitemap: (t, b) => t.queue.run({ action: "doctor_remove_file", user: t.hosting.svc.account, domain: t.hosting.site.domain, name: "sitemap.xml", content: b.content ?? "" }),
  async shrink_images(t, b) {
    const { rows: [bk] } = await t.db.query("SELECT * FROM hosting_backups WHERE id = $1 AND service_id = $2", [b.backupId ?? null, t.hosting.svc.id]);
    if (!bk) throw new Error("the backup taken before shrinking is no longer kept");
    const r = await t.jobs.restore(t.hosting.svc, bk, "files"); await r.done;
  },
  async rollback_deploy(t, b) {
    const { rows: [dep] } = await t.db.query("SELECT * FROM hosting_deploys WHERE id = $1 AND site_id = $2 AND release IS NOT NULL", [b.previousDeployId ?? null, t.hosting.site.id]);
    if (!dep) throw new Error("the newer version is no longer kept on the server");
    const r = await t.jobs.rollback(t.hosting.svc, t.hosting.site, dep); await r.done;
  },
};
