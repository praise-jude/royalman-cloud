// Account → SSL certificates (lib/ssl-orders.js): status, how to prove the domain, and downloads.
import { z } from "zod";
import { SSL_PRODUCTS } from "../lib/gogetssl.js";

export default async function sslRoutes(app, { ctx }) {
  const { db } = ctx;
  const view = (o) => ({
    id: o.id, domain: o.domain, product: SSL_PRODUCTS[o.package_id]?.name ?? o.package_id, wildcard: !!SSL_PRODUCTS[o.package_id]?.wildcard, status: o.status,
    method: o.dcv_method, approverEmail: o.approver_email, hosted: !!o.hosted_account, error: o.status === "failed" ? "Something went wrong with this order — our team has been told and will contact you." : null,
    dns: o.dcv_method === "dns" ? o.validation?.dns?.record ?? null : null, http: o.dcv_method === "http" && !o.hosted_account ? o.validation?.http ?? null : null,
    validFrom: o.valid_from, validTill: o.valid_till, createdAt: o.created_at,
  });
  const own = async (req, reply) => {
    const { rows: [o] } = await db.query("SELECT * FROM ssl_orders WHERE id = $1 AND customer_id = $2", [req.params.id, req.customer.id]).catch(() => ({ rows: [] }));
    return o ?? (reply.code(404).send({ error: "certificate not found" }), null);
  };
  app.get("/api/account/ssl", { config: { customer: true } }, async (req) => {
    const { rows } = await db.query("SELECT * FROM ssl_orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100", [req.customer.id]);
    return rows.map(view);
  });
  // The email addresses the certificate authority accepts for this domain (admin@, webmaster@… and WHOIS).
  app.get("/api/account/ssl/:id/emails", { config: { customer: true } }, async (req, reply) => {
    const o = await own(req, reply); if (!o) return;
    try { return { emails: await ctx.ssl.gogetssl.approverEmails(o.domain) }; }
    catch { return { emails: ["admin", "administrator", "hostmaster", "postmaster", "webmaster"].map((u) => `${u}@${o.domain}`) }; }
  });
  app.post("/api/account/ssl/:id/method", { config: { customer: true } }, async (req, reply) => {
    const o = await own(req, reply); if (!o) return;
    if (o.status !== "needs_details") return reply.code(409).send({ error: "this certificate has already been ordered" });
    const b = z.object({ method: z.enum(["email", "dns", "http"]), email: z.string().trim().toLowerCase().email().optional() }).parse(req.body);
    if (b.method === "email" && (!b.email || !b.email.endsWith(`@${o.domain}`))) return reply.code(400).send({ error: `choose an address at ${o.domain}` });
    if (b.method === "http" && SSL_PRODUCTS[o.package_id]?.wildcard) return reply.code(400).send({ error: "wildcard certificates are proved by email or DNS" });
    await db.query("UPDATE ssl_orders SET dcv_method = $2, approver_email = $3, status = 'ready', updated_at = now() WHERE id = $1 AND status = 'needs_details'", [o.id, b.method, b.method === "email" ? b.email : null]);
    return view((await db.query("SELECT * FROM ssl_orders WHERE id = $1", [o.id])).rows[0]);
  });
  // Downloads: crt, ca (bundle), key (opened only for the owner), or all three as one .pem.
  app.get("/api/account/ssl/:id/download/:part", { config: { customer: true } }, async (req, reply) => {
    const o = await own(req, reply); if (!o) return;
    if (o.status !== "issued") return reply.code(409).send({ error: "the certificate isn't issued yet" });
    const part = String(req.params.part);
    const key = part === "key" || part === "pem" ? await ctx.sealer.open(o.key_enc) : null;
    const body = part === "crt" ? o.crt : part === "ca" ? o.ca : part === "key" ? key : part === "pem" ? `${key}\n${o.crt}\n${o.ca ?? ""}` : null;
    if (!body) return reply.code(404).send({ error: "unknown file" });
    const ext = { crt: "crt", ca: "ca-bundle", key: "key", pem: "pem" }[part];
    return reply.header("content-type", "application/x-pem-file").header("cache-control", "no-store").header("content-disposition", `attachment; filename="${o.domain}.${ext}"`).send(body);
  });
}
