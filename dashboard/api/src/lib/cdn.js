// Global CDN for hosting websites (docs/HOSTING.md): Cloudflare, already in front of every site, also keeps the pages
// of sites that have the CDN on at its edge near the visitor. Two halves:
//   - one cache rule in the zone (ref royalman_hosting_cdn) listing exactly those sites' hostnames, in mode
//     "bypass_by_default": Cloudflare caches only what the origin marks — nginx adds Cloudflare-CDN-Cache-Control to
//     plain files of those sites (never to PHP, WordPress or app pages, which an app may mark itself).
//   - purge by hostname after every deploy and from the customer's "Clear cache" button.
// The owner's own rule for royalmancloud.com pages is never touched. Admin → Hosting can turn the CDN off for everyone.
import { CDN_TTLS } from "./hosting-config.js";
export { CDN_TTLS }; // 1 minute, 10 minutes, 1 hour, 1 day
const API = "https://api.cloudflare.com/client/v4";
export const CDN_REF = "royalman_hosting_cdn";
const MAX_HOSTS = 150; // the rule's expression stays well under Cloudflare's 4,096 characters

export function createCdn(cfg, { db, fetchImpl = fetch, log } = {}) {
  const { zoneId, apiToken } = cfg.cloudflare ?? {};
  const configured = !!(zoneId && apiToken);
  async function cf(method, path, body) {
    const res = await fetchImpl(`${API}/zones/${zoneId}${path}`, { method, headers: { authorization: `Bearer ${apiToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    const j = await res.json().catch(() => ({}));
    if (!j.success) throw new Error(`Cloudflare: ${j.errors?.[0]?.message || res.status}`);
    return j.result;
  }
  const globalOn = async () => (await db.query("SELECT value FROM settings WHERE key = 'hosting_cdn_enabled'")).rows[0]?.value !== false;
  const saveStatus = (s) => db.query("INSERT INTO settings (key, value) VALUES ('hosting_cdn_status', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ ...s, at: new Date().toISOString() })]).catch(() => {});

  // Hostnames that should be cached: CDN on, site online, account active.
  async function hosts() {
    const { rows } = await db.query(`SELECT unnest(array_prepend(h.domain, h.aliases)) AS domain FROM hosting_sites h JOIN hosting_services s ON s.id = h.service_id
      WHERE h.cdn AND h.status = 'active' AND s.status = 'active' AND (h.temporary OR h.cf_status = 'active') ORDER BY h.created_at LIMIT ${MAX_HOSTS}`);
    return rows.map((r) => r.domain.toLowerCase()).filter((d) => /^[a-z0-9.-]+$/.test(d));
  }

  // Makes the zone's rule match the list (or removes it when there's nothing to cache).
  async function sync() {
    if (!configured) return { ok: false, error: "Cloudflare isn't set up on this server" };
    try {
      const list = (await globalOn()) ? await hosts() : [];
      const entry = await cf("GET", "/rulesets/phases/http_request_cache_settings/entrypoint").catch((e) => { if (/could not find|not found|10003/i.test(e.message)) return null; throw e; });
      const mine = entry?.rules?.find((r) => r.ref === CDN_REF);
      const rule = { ref: CDN_REF, description: "Royalman hosting: global CDN (managed by Royalman — edit in the hosting panel)", enabled: true,
        expression: `(http.host in {${list.map((h) => `"${h}"`).join(" ")}})`, action: "set_cache_settings",
        action_parameters: { cache: true, edge_ttl: { mode: "bypass_by_default" }, browser_ttl: { mode: "respect_origin" } } };
      if (!list.length) { if (mine) await cf("DELETE", `/rulesets/${entry.id}/rules/${mine.id}`); }
      else if (!entry) await cf("PUT", "/rulesets/phases/http_request_cache_settings/entrypoint", { rules: [rule] });
      else if (!mine) await cf("POST", `/rulesets/${entry.id}/rules`, rule);
      else if (mine.expression !== rule.expression || !mine.enabled) await cf("PATCH", `/rulesets/${entry.id}/rules/${mine.id}`, rule);
      const status = { ok: true, hosts: list.length, error: null };
      await saveStatus(status);
      return status;
    } catch (e) {
      log?.warn({ err: e.message }, "CDN sync failed");
      const status = { ok: false, error: e.message };
      await saveStatus(status);
      return status;
    }
  }

  // Everything Cloudflare keeps for these hostnames goes; the next visitor gets a fresh copy.
  async function purge(list) {
    if (!configured || !list.length) return false;
    await cf("POST", "/purge_cache", { hosts: list.slice(0, 30) });
    return true;
  }
  const status = async () => ({ configured, enabled: await globalOn(), ...((await db.query("SELECT value FROM settings WHERE key = 'hosting_cdn_status'")).rows[0]?.value ?? {}) });
  return { configured, sync, purge, hosts, status, globalOn };
}
