// GoGetSSL reseller API v1 (https://my.gogetssl.com/api/). Every field name GoGetSSL uses lives in this file, so
// if the first real order shows a difference, this is the only place to change. Responses are read defensively
// and kept raw on the ssl_orders row for checking. Auth: POST /auth/ with user + pass gives a key that is then sent as
// ?auth_key=…; it's re-fetched when GoGetSSL refuses it.
const BASE = "https://my.gogetssl.com/api";

// Which GoGetSSL product each of our SSL packages orders (owner, 2026-11-30: Sectigo for DV/OV/EV, GoGetSSL wildcard).
export const SSL_PRODUCTS = {
  "ssl-dv": { productId: 45, name: "Sectigo PositiveSSL", validation: "dv", wildcard: false, costUsd: 8.03 },
  "ssl-wildcard": { productId: 67, name: "GoGetSSL Wildcard", validation: "dv", wildcard: true, costUsd: 60.0 },
  "ssl-ov": { productId: 47, name: "Sectigo InstantSSL (OV)", validation: "ov", wildcard: false, costUsd: 37.45 },
  "ssl-ev": { productId: 118, name: "Sectigo PositiveSSL EV", validation: "ev", wildcard: false, costUsd: 99.98 },
};

export function createGoGetSSL(cfg, { fetchImpl = fetch } = {}) {
  const { user, pass } = cfg.gogetssl ?? {};
  const configured = !!(user && pass);
  let key = null;
  const form = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]));
  async function raw(method, path, params, auth = true) {
    const qs = auth ? `?auth_key=${encodeURIComponent(key)}` : "";
    const res = await fetchImpl(`${BASE}${path}${qs}`, { method, headers: method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}, body: method === "POST" ? form(params ?? {}) : undefined, signal: AbortSignal.timeout(30000) });
    const j = await res.json().catch(() => ({}));
    return { ok: res.ok && j.success !== false && !j.error, status: res.status, j };
  }
  async function login() {
    const r = await raw("POST", "/auth/", { user, pass }, false);
    if (!r.j.key) throw new Error(`GoGetSSL login failed: ${r.j.message || r.j.description || r.status}`);
    key = r.j.key;
  }
  async function call(method, path, params) {
    if (!configured) throw new Error("GoGetSSL isn't set up on this server");
    if (!key) await login();
    let r = await raw(method, path, params);
    if (!r.ok && (r.status === 401 || /auth|key/i.test(String(r.j.message || r.j.description || "")))) { await login(); r = await raw(method, path, params); }
    if (!r.ok) throw Object.assign(new Error(`GoGetSSL: ${r.j.message || r.j.description || r.j.error || r.status}`), { raw: r.j });
    return r.j;
  }
  return {
    configured,
    async balance() { const j = await call("GET", "/account/balance/"); return { usd: Number(j.balance ?? j.sum ?? 0), currency: j.currency || "USD" }; },
    async approverEmails(domain) {
      const j = await call("POST", "/tools/domain/emails/", { domain });
      return [...new Set([...(j.ComodoApprovalEmails ?? []), ...(j.GeotrustApprovalEmails ?? []), ...(j.emails ?? [])].filter((e) => /@/.test(e)))];
    },
    // order: { productId, csr, domain, dcvMethod: "email"|"http"|"dns", approverEmail, admin: {firstname,lastname,email,phone,title}, org: {...} }
    async addOrder(o) {
      const a = o.admin, org = o.org ?? {};
      const contact = (p) => ({ [`${p}_firstname`]: a.firstname, [`${p}_lastname`]: a.lastname, [`${p}_phone`]: a.phone, [`${p}_title`]: a.title || "Owner", [`${p}_email`]: a.email,
        [`${p}_organization`]: org.name, [`${p}_city`]: org.city, [`${p}_country`]: org.country || "NG", [`${p}_addressline1`]: org.address });
      const j = await call("POST", "/orders/add_ssl_order/", {
        product_id: o.productId, period: 12, csr: o.csr, server_count: -1, webserver_type: -1,
        dcv_method: o.dcvMethod, approver_email: o.dcvMethod === "email" ? o.approverEmail : o.dcvMethod,
        ...contact("admin"), ...contact("tech"),
        ...(org.name ? { org_name: org.name, org_division: org.division || "IT", org_addressline1: org.address, org_city: org.city, org_country: org.country || "NG", org_phone: a.phone, org_postalcode: org.postcode || "100001", org_region: org.region || org.city } : {}),
      });
      return { supplierOrderId: String(j.order_id ?? j.id ?? ""), validation: readValidation(j), raw: j };
    },
    async status(supplierOrderId) {
      const j = await call("GET", `/orders/status/${encodeURIComponent(supplierOrderId)}/`);
      return { status: String(j.status || "").toLowerCase(), crt: j.crt_code || null, ca: j.ca_code || null, validFrom: j.valid_from || null, validTill: j.valid_till || null, validation: readValidation(j), raw: j };
    },
  };
}

// HTTP file / DNS record / email the certificate authority checks, from whichever shape GoGetSSL answers with.
export function readValidation(j) {
  const am = j.approver_method ?? j.validation ?? {};
  const http = am.http ?? am.https ?? null, dns = am.dns ?? null;
  const httpLink = http?.link ?? http?.http_link ?? null;
  return {
    http: http ? { path: httpLink ? new URL(httpLink, "http://x").pathname : (http.filename ? `/.well-known/pki-validation/${http.filename}` : null), content: http.content ?? http.http_content ?? null, link: httpLink } : null,
    dns: dns ? { record: dns.record ?? dns.dns_record ?? null } : null,
    email: am.email ?? j.approver_email ?? null,
  };
}
