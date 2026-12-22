// Account → NDPA kit (lib/ndpa.js): the questionnaire, the documents it writes, the hosted privacy policy and cookie
// banner, the NDPC tier, and the deadlines added to business reminders. Public: the free tier calculator.
import crypto from "node:crypto";
import { z } from "zod";
import { DATA_KINDS, PURPOSES, SECTORS, SENSITIVE, THIRD, bannerJs, documents, tierOf } from "../lib/ndpa.js";
import { addMonths, today } from "../lib/reminders.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const newCode = () => crypto.randomBytes(8).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10).padEnd(10, "0");

// "# " headings, "- " bullets and paragraphs to HTML; everything escaped. The first heading is the page title.
export function toHtml(text) {
  const out = [];
  let inList = false, first = true;
  for (const line of String(text).split("\n")) {
    if (line.startsWith("- ")) { if (!inList) { out.push("<ul>"); inList = true; } out.push(`<li>${esc(line.slice(2))}</li>`); continue; }
    if (inList) { out.push("</ul>"); inList = false; }
    if (line.startsWith("# ")) { const h = first ? "h1" : "h2"; first = false; out.push(`<${h}>${esc(line.slice(2))}</${h}>`); }
    else if (line.trim()) out.push(`<p>${esc(line)}</p>`);
  }
  if (inList) out.push("</ul>");
  return out.join("\n");
}

// Paid kits appear as soon as the order is paid (a service request exists for it).
export async function syncKits(db, customerId) {
  const { rows } = await db.query(`SELECT r.id, r.details FROM service_requests r LEFT JOIN ndpa_kits k ON k.request_id = r.id
    WHERE r.customer_id = $1 AND r.package_id = 'ndpa-kit' AND r.status <> 'cancelled' AND k.id IS NULL`, [customerId]);
  for (const r of rows) {
    const d = r.details ?? {};
    const answers = { name: String(d.business ?? "").slice(0, 120), website: String(d.website ?? "").slice(0, 200) };
    await db.query("INSERT INTO ndpa_kits (customer_id, request_id, code, answers) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [customerId, r.id, newCode(), JSON.stringify(answers)]);
  }
}

const keys = (o) => z.array(z.enum(Object.keys(o))).max(Object.keys(o).length).default([]);
const answersSchema = z.object({
  name: z.string().trim().min(2, "enter the business name").max(120),
  website: z.string().trim().max(200).default(""),
  address: z.string().trim().max(200).default(""),
  phone: z.string().trim().max(30).regex(/^[0-9+()\s-]*$/, "phone: numbers only").default(""),
  email: z.string().trim().email("enter a privacy contact email").max(120),
  dpoName: z.string().trim().max(80).default(""),
  sector: z.enum(Object.keys(SECTORS)).default("other"),
  people: z.coerce.number().int().min(0).max(100_000_000).default(0),
  staff: z.coerce.number().int().min(0).max(1_000_000).default(0),
  before2023: z.boolean().default(true),
  started: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default(""),
  registeredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default(""),
  data: keys(DATA_KINDS), purposes: keys(PURPOSES), thirdParties: keys(THIRD),
  abroad: z.boolean().default(false),
  otherTrackers: z.string().trim().max(200).default(""),
  retention: z.string().trim().max(300).default(""),
});

// The yearly NDPC deadlines for this tier, as business reminders (replaced each time the answers change).
export function deadlines(a, tier, now = today()) {
  const out = [];
  const next = (mmdd) => { const d = `${now.slice(0, 4)}-${mmdd}`; return d > now ? d : `${Number(now.slice(0, 4)) + 1}-${mmdd}`; };
  const later = (months) => addMonths(now, months);
  if (tier.majorImportance) {
    if (!a.registeredOn) out.push({ title: `Register with the NDPC (${tier.tier})`, due: later(1), repeat: "none", notes: `Register on ndpc.gov.ng. Fee: ₦${(tier.registration.fee / 100).toLocaleString("en-NG")}.` });
    if (tier.registration.renewYearly) {
      let due = a.registeredOn ? addMonths(a.registeredOn, 12) : later(13);
      while (due <= now) due = addMonths(due, 12);
      out.push({ title: "Renew NDPC registration (OHL)", due, repeat: "yearly", notes: "Renew your registration on ndpc.gov.ng every year. Fee: ₦10,000." });
    }
    if (tier.car) {
      let due = a.before2023 || !a.started ? next("03-31") : addMonths(a.started, 15);
      while (due <= now) due = addMonths(due, 12);
      out.push({ title: "File NDPA Compliance Audit Return (CAR)", due, repeat: "yearly",
        notes: `File through a licensed DPCO. Fee: ₦${(tier.car.fee / 100).toLocaleString("en-NG")}; filing late adds 50%. Start the audit at least 6 weeks before.` });
    }
    out.push({ title: "Semi-annual data protection report", due: later(6), repeat: "yearly", notes: "GAID Art. 7(e): a report on your data processing every 6 months." });
    out.push({ title: "Semi-annual data protection report", due: later(12), repeat: "yearly", notes: "GAID Art. 7(e): a report on your data processing every 6 months." });
  }
  out.push({ title: "Review privacy policy and train staff on data privacy", due: later(12), repeat: "yearly", notes: "Check the NDPA kit answers are still true, update the privacy policy and go through the staff privacy checklist." });
  return out;
}

export default async function ndpaRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const mine = async (req, id) => (z.string().uuid().safeParse(id).success ? (await db.query("SELECT * FROM ndpa_kits WHERE id = $1 AND customer_id = $2", [id, req.customer.id])).rows[0] : null);
  const base = () => String(cfg.portalUrl || "https://royalmancloud.com").replace(/\/+$/, "");
  const links = (k) => ({ privacy: `${base()}/api/public/ndpa/${k.code}/privacy`, banner: `<script src="${base()}/api/public/ndpa/${k.code}/banner.js" async></script>` });
  const options = { data: DATA_KINDS, purposes: Object.fromEntries(Object.entries(PURPOSES).map(([k, v]) => [k, v[0]])), thirdParties: Object.fromEntries(Object.entries(THIRD).map(([k, v]) => [k, v[0]])), sectors: Object.fromEntries(Object.entries(SECTORS).map(([k, v]) => [k, v[0]])) };

  app.get("/api/account/ndpa", { config: { customer: true } }, async (req) => {
    await syncKits(db, req.customer.id);
    const { rows } = await db.query("SELECT id, code, answers->>'name' AS name, completed_at, created_at FROM ndpa_kits WHERE customer_id = $1 ORDER BY created_at", [req.customer.id]);
    const { rows: [pk] } = await db.query("SELECT id, name, tagline, description, features, price, billing, needs_domain, delivery_days, category FROM service_packages WHERE id = 'ndpa-kit' AND active");
    return { kits: rows, package: pk ? { ...pk, price: Number(pk.price) } : null };
  });

  app.get("/api/account/ndpa/:id", { config: { customer: true } }, async (req, reply) => {
    const k = await mine(req, req.params.id);
    if (!k) return bad(reply, 404, "kit not found");
    const l = links(k);
    const out = k.completed_at ? documents(k.answers, { privacyUrl: l.privacy }) : null;
    return { id: k.id, answers: k.answers, completedAt: k.completed_at, options, links: l, tier: out?.tier ?? null, usesCookies: out?.usesCookies ?? false, docs: out?.docs ?? [] };
  });

  app.put("/api/account/ndpa/:id", { config: { customer: true } }, async (req, reply) => {
    const k = await mine(req, req.params.id);
    if (!k) return bad(reply, 404, "kit not found");
    const p = answersSchema.safeParse(req.body ?? {});
    if (!p.success) return bad(reply, 400, p.error.issues[0]?.message ?? "check your answers");
    const a = p.data;
    const tier = tierOf({ sector: a.sector, people: a.people, staff: a.staff, sensitive: a.data.some((d) => SENSITIVE.includes(d)), before2023: a.before2023 });
    const list = deadlines(a, tier);
    await db.tx(async (t) => {
      await t.query("UPDATE ndpa_kits SET answers = $2, completed_at = now(), reminders_at = now(), updated_at = now() WHERE id = $1", [k.id, JSON.stringify(a)]);
      // Earlier kit reminders are replaced, so changing the answers never leaves old deadlines behind.
      await t.query("DELETE FROM customer_reminders WHERE customer_id = $1 AND kind = 'ndpa'", [req.customer.id]);
      for (const r of list) await t.query("INSERT INTO customer_reminders (customer_id, kind, title, due_date, repeat, notes) VALUES ($1, 'ndpa', $2, $3, $4, $5)", [req.customer.id, r.title, r.due, r.repeat, r.notes]);
      if (k.request_id) await t.query("UPDATE service_requests SET status = 'done', completed_at = COALESCE(completed_at, now()), updated_at = now() WHERE id = $1 AND status <> 'cancelled'", [k.request_id]);
    });
    return { ok: true, tier, reminders: list.length };
  });

  // Free: "Do I need to register with the NDPC?"
  app.get("/api/public/ndpa/tier", { config: { public: true } }, async (req, reply) => {
    const r = await limiter.take(`ndpatier:${req.ip}`, cfg.env === "test" ? 1000 : 60);
    if (!r.ok) return bad(reply, 429, "too many tries — wait a little");
    const q = req.query ?? {};
    return tierOf({ sector: SECTORS[q.sector] ? q.sector : "other", people: Number(q.people) || 0, staff: Number(q.staff) || 0, sensitive: q.sensitive === "1", before2023: q.before2023 !== "0" });
  });

  const byCode = async (code) => (/^[a-z0-9]{10}$/.test(String(code)) ? (await db.query("SELECT * FROM ndpa_kits WHERE code = $1 AND completed_at IS NOT NULL", [code])).rows[0] : null);

  // The hosted privacy policy: plain HTML, no scripts.
  app.get("/api/public/ndpa/:code/privacy", { config: { public: true } }, async (req, reply) => {
    const k = await byCode(req.params.code);
    if (!k) return reply.code(404).type("text/plain; charset=utf-8").send("Privacy policy not found");
    const doc = documents(k.answers, { today: new Date(k.updated_at).toISOString().slice(0, 10) }).docs.find((d) => d.id === "privacy");
    const body = toHtml(doc.body);
    reply.header("cache-control", "public, max-age=600").header("x-robots-tag", "noindex").header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors *");
    return reply.type("text/html; charset=utf-8").send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(`Privacy policy — ${k.answers.name ?? ""}`)}</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:0 auto;padding:24px 18px;color:#111}h1{font-size:26px}h2{font-size:19px;margin-top:28px}footer{margin-top:40px;font-size:12px;color:#666}</style></head><body>
${body}
<footer>Prepared with the Royalman Cloud NDPA kit.</footer></body></html>`);
  });

  app.get("/api/public/ndpa/:code/banner.js", { config: { public: true } }, async (req, reply) => {
    const k = await byCode(req.params.code);
    reply.header("cache-control", "public, max-age=600").header("access-control-allow-origin", "*").header("cross-origin-resource-policy", "cross-origin");
    if (!k) return reply.type("application/javascript; charset=utf-8").send("/* NDPA kit: not set up yet */");
    const t = k.answers.thirdParties ?? [];
    const categories = [t.includes("analytics") || k.answers.otherTrackers ? "analytics" : null, t.includes("ads") ? "ads" : null].filter(Boolean);
    return reply.type("application/javascript; charset=utf-8").send(bannerJs({ code: k.code, name: k.answers.name, policyUrl: `${base()}/api/public/ndpa/${k.code}/privacy`, categories: categories.length ? categories : ["analytics"] }));
  });
}
