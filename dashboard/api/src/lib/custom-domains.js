// Customers' own domains for Site Builder sites (Website Pro), via Cloudflare for SaaS "custom hostnames":
//   1. The customer types www.theirbusiness.com.ng; we ask Cloudflare to add it as a custom hostname on our zone.
//   2. They add ONE DNS record at their registrar:  CNAME  www  →  sites.<APPS_BASE_DOMAIN>  (SITES_CNAME_TARGET).
//   3. Cloudflare sees the record, issues the HTTPS certificate, and sends the traffic through our tunnel to the app
//      router, which finds the site by its custom_domain (runtime/site-host.js).
// Needs CF_ZONE_ID and CF_API_TOKEN (Zone → SSL and Certificates → Edit). Without them the feature is shown as
// "coming soon" and nothing is called.
const API = "https://api.cloudflare.com/client/v4";

// A hostname the customer may use: at least two labels, letters/digits/dashes, not ours, not an IP.
export function hostnameProblem(input, base) {
  const h = String(input || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  if (!h) return { problem: "type your domain, e.g. www.mybusiness.com.ng" };
  if (h.length > 200 || !/^(?=.{4,200}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(h)) return { problem: "that doesn't look like a domain, e.g. www.mybusiness.com.ng" };
  if (base && (h === base || h.endsWith(`.${base}`))) return { problem: `you already have a ${base} address — enter your own domain` };
  return { host: h };
}

export function createCustomDomains(cfg, { fetchImpl = fetch } = {}) {
  const zone = cfg.cloudflare?.zoneId, token = cfg.cloudflare?.apiToken;
  const target = cfg.cloudflare?.sitesTarget || `sites.${cfg.appsBaseDomain || "royalmancloud.com"}`;
  const configured = !!(zone && token);
  async function call(method, path, body) {
    const res = await fetchImpl(`${API}/zones/${zone}${path}`, {
      method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.success === false) {
      const msg = j.errors?.map((e) => e.message).join("; ") || `Cloudflare said ${res.status}`;
      throw Object.assign(new Error(msg), { statusCode: res.status === 409 ? 409 : 502 });
    }
    return j.result;
  }
  // Cloudflare's answer → what we store and show.
  const state = (r) => {
    const ssl = r.ssl?.status;
    const active = r.status === "active" && ssl === "active";
    const errors = [...(r.verification_errors ?? []), ...(r.ssl?.validation_errors ?? []).map((e) => e.message)].filter(Boolean);
    return { cfId: r.id, status: active ? "active" : r.status === "blocked" || r.status === "moved" ? "failed" : "pending", error: errors.join("; ") || null,
      ownership: r.ownership_verification ?? null };
  };
  return {
    configured, target,
    async add(host) { return state(await call("POST", "/custom_hostnames", { hostname: host, ssl: { method: "http", type: "dv", settings: { min_tls_version: "1.2" } } })); },
    async check(cfId) { return state(await call("GET", `/custom_hostnames/${cfId}`)); },
    async remove(cfId) { await call("DELETE", `/custom_hostnames/${cfId}`).catch((e) => { if (!/not found/i.test(e.message)) throw e; }); },
  };
}
