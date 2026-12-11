// Auto repair for WordPress websites running the plugin. Each time one checks in:
//   - a virus check is asked for if the last one is over a day old;
//   - changed WordPress files are put back to the originals, and program files in the pictures folder are moved to
//     quarantine (both can be undone). Anything else is left for a person;
//   - the owner is emailed what was done and what needs a look.
import { emailProvider } from "./email-send.js";

const FIX = { changed: "repair", upload: "quarantine" };
const queue = (db, siteId, kind, args) => db.query("INSERT INTO wp_commands (site_id, kind, args, auto) VALUES ($1, $2, $3, true)", [siteId, kind, JSON.stringify(args)]);

export async function autoRepair(ctx, site, report, results) {
  const { db } = ctx;
  const lines = [];

  // What happened to the jobs it started itself.
  for (const r of results) {
    const { rows: [c] } = await db.query("SELECT kind, args FROM wp_commands WHERE id = $1 AND site_id = $2 AND auto AND kind <> 'scan'", [r.id, site.id]);
    if (!c) continue;
    const what = c.kind === "repair" ? "Put back the original WordPress file" : "Moved a virus-like file to quarantine";
    lines.push(r.ok ? `Done: ${what}: ${c.args.path}` : `Couldn't fix ${c.args.path}: ${r.detail}`);
  }

  if (site.auto) {
    const at = Date.parse(report.scan?.at ?? "");
    if (!(Date.now() - at < 24 * 3600_000)) {
      const { rows } = await db.query("SELECT 1 FROM wp_commands WHERE site_id = $1 AND kind = 'scan' AND created_at > now() - interval '20 hours'", [site.id]);
      if (!rows.length) await queue(db, site.id, "scan", {});
    }
    const person = [];
    for (const f of report.scan?.found ?? []) {
      if (site.keep.includes(f.path)) continue;
      const kind = FIX[f.type];
      if (!kind) { person.push(f); continue; }
      // Once a day for each file at most, so a fix that keeps failing doesn't repeat every few minutes.
      const { rows } = await db.query("SELECT 1 FROM wp_commands WHERE site_id = $1 AND kind = $2 AND args->>'path' = $3 AND (done_at IS NULL OR done_at > now() - interval '1 day') AND created_at > now() - interval '7 days'", [site.id, kind, f.path]);
      if (!rows.length) await queue(db, site.id, kind, { path: f.path });
    }
    const fresh = person.filter((f) => !site.told.includes(f.path));
    if (fresh.length) {
      lines.push(...fresh.map((f) => `Needs you to look: ${f.path} (${f.why})`));
      await db.query("UPDATE wp_sites SET told = $2 WHERE id = $1", [site.id, JSON.stringify([...site.told, ...fresh.map((f) => f.path)].slice(-300))]);
    }
  }

  if (!lines.length) return;
  const to = ctx.cfg.mail?.contactAddress || "info@royalmancloud.com";
  const sent = await (ctx.sendMail ?? emailProvider(ctx.cfg.mail).send)({ to, subject: `${site.domain}: website auto repair`,
    text: [`Auto repair on ${site.domain}:`, "", ...lines, "", "To undo a change or see more, open Admin → WordPress sites.", "If files were infected, ask the client to change their passwords and update WordPress and its plugins."].join("\n") });
  if (!sent.ok) ctx.log?.warn?.({ err: sent.error }, "wordpress auto repair email");
}
