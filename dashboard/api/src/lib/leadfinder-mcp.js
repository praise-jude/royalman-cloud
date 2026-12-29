// LeadFinder as an MCP server, so AI assistants (Claude, Cursor, …) can use it with the developer's API key:
// POST /api/v1/leadfinder/mcp with Authorization: Bearer rc_live_… (portal/devapi.js). Stateless JSON-RPC over HTTP
// ("Streamable HTTP" transport, JSON answers only). The same rules as the website apply: approved developers only,
// business details only after claiming, claims charged from the wallet only as the website would.
import { ACTIVE, STAGES, band, claimLead, createLeadfinderAI, developer, leadView, lfSettings, planOf, priceFor, monthUse } from "./leadfinder.js";
import { matchLead, parseQuery } from "./leadfinder-search.js";
import { stopSequence } from "./leadfinder-autopilot.js";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const TOOLS = [
  { name: "search_leads", description: "Search the open LeadFinder leads in plain English, e.g. \"law firms in Lekki without SSL, with phone\". Returns what each business needs (never who it is — that shows after claiming), its score and lead id.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "Plain-English search; empty for the newest leads" }, limit: { type: "integer", minimum: 1, maximum: 50 } } } },
  { name: "claim_lead", description: "Claim an open lead by id. Free within the monthly plan; beyond it the lead price is taken from the Royalman wallet (the price is in the answer of my_account). Returns the business's name, website, email and phone.",
    inputSchema: { type: "object", properties: { lead_id: { type: "string" } }, required: ["lead_id"] } },
  { name: "my_leads", description: "The leads this developer has claimed, with stage, contact details and emails sent.", inputSchema: { type: "object", properties: { status: { type: "string", enum: STAGES } } } },
  { name: "update_lead", description: "Record progress on a claimed lead: stage, notes, what the client said, next follow-up date (YYYY-MM-DD), final value in naira when won.",
    inputSchema: { type: "object", properties: { claim_id: { type: "string" }, status: { type: "string", enum: STAGES.filter((s) => s !== "claimed") }, notes: { type: "string" }, client_response: { type: "string" }, next_follow_up: { type: "string" }, final_value_naira: { type: "number" } }, required: ["claim_id"] } },
  { name: "draft_message", description: "Write a WhatsApp message, email, follow-up or proposal for a claimed lead, from what our check found. It is not sent.",
    inputSchema: { type: "object", properties: { claim_id: { type: "string" }, kind: { type: "string", enum: ["whatsapp", "email", "followup", "proposal"] } }, required: ["claim_id", "kind"] } },
  { name: "my_account", description: "Plan, leads and autopilot emails used this month, the price of the next lead, and wallet balance.", inputSchema: { type: "object", properties: {} } },
];

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ok = (id, result) => ({ jsonrpc: "2.0", id, result });
const err = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const text = (v, isError = false) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }], ...(isError ? { isError: true } : {}) });

async function call(ctx, customer, name, a = {}) {
  const { db } = ctx;
  const s = await lfSettings(db);
  const d = await developer(db, customer.id);
  if (!s.open) return text("LeadFinder isn't open yet.", true);
  if (d?.status !== "approved") return text("This account isn't an approved LeadFinder developer. Apply at /account/leadfinder.", true);
  if (name === "search_leads") {
    const { rows: pool } = await db.query(`SELECT l.* FROM lf_leads l WHERE l.status = 'released' AND NOT EXISTS (SELECT 1 FROM lf_claims c WHERE c.lead_id = l.id AND c.customer_id = $1)
      AND (SELECT count(*) FROM lf_claims c WHERE c.lead_id = l.id AND c.status = ANY($2::text[])) < CASE WHEN l.exclusive THEN 1 ELSE $3::int END
      ORDER BY l.released_at DESC, l.score DESC LIMIT 2000`, [customer.id, ACTIVE, s.shared_max]);
    const f = parseQuery(String(a.query ?? ""), pool);
    const hits = pool.filter((l) => matchLead(l, f));
    const limit = Math.min(50, Math.max(1, Number(a.limit) || 10));
    return text({ understood: f.understood, matches: hits.length, leads: hits.slice(0, limit).map((l) => {
      const v = leadView(l);
      return { lead_id: v.id, industry: v.industry, city: v.city, state: v.state, country: v.countryName, score: v.score, band: band(v.score), needs: v.findings.map((x) => x.title), suggested: v.opportunities, has_email: v.hasEmail, has_phone: v.hasPhone };
    }) });
  }
  if (name === "claim_lead") {
    if (!uuid.test(String(a.lead_id ?? ""))) return text("lead_id must be a lead id from search_leads", true);
    try {
      const c = await claimLead(ctx, customer.id, a.lead_id);
      const { rows: [l] } = await db.query("SELECT * FROM lf_leads WHERE id = $1", [a.lead_id]);
      const v = leadView(l, { claimed: true });
      return text({ claim_id: c.id, paid_naira: Number(c.price) / 100, contact_by: c.expires_at, business: { name: v.name, website: v.website, email: v.email, phone: v.phone, whatsapp: v.whatsapp ? `https://wa.me/${v.whatsapp}` : null, maps: v.maps }, needs: v.findings.map((x) => x.title) });
    } catch (e) { return text(e.message, true); }
  }
  if (name === "my_leads") {
    const { rows } = await db.query(`SELECT c.id AS claim_id, c.status, c.claimed_at, c.notes, c.next_follow_up, l.*,
      (SELECT count(*)::int FROM lf_outreach o WHERE o.claim_id = c.id AND o.status = 'sent') AS emails_sent
      FROM lf_claims c JOIN lf_leads l ON l.id = c.lead_id WHERE c.customer_id = $1 AND ($2::text IS NULL OR c.status = $2) ORDER BY c.updated_at DESC LIMIT 100`, [customer.id, a.status ?? null]);
    return text(rows.map((r) => { const v = leadView(r, { claimed: true }); return { claim_id: r.claim_id, status: r.status, claimed_at: r.claimed_at, next_follow_up: r.next_follow_up, notes: r.notes, emails_sent: r.emails_sent, business: { name: v.name, industry: v.industry, city: v.city, website: v.website, email: v.email, phone: v.phone } }; }));
  }
  if (name === "update_lead") {
    if (!uuid.test(String(a.claim_id ?? ""))) return text("claim_id must come from my_leads or claim_lead", true);
    const { rows: [c] } = await db.query("SELECT * FROM lf_claims WHERE id = $1 AND customer_id = $2", [a.claim_id, customer.id]);
    if (!c) return text("claim not found", true);
    if (["returned", "expired"].includes(c.status)) return text("this claim has ended", true);
    if (a.status !== undefined && (!STAGES.includes(a.status) || a.status === "claimed")) return text("status must be one of: " + STAGES.filter((x) => x !== "claimed").join(", "), true);
    if (a.next_follow_up !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(a.next_follow_up))) return text("next_follow_up must be YYYY-MM-DD", true);
    await db.query(`UPDATE lf_claims SET status = COALESCE($2, status), notes = COALESCE($3, notes), client_response = COALESCE($4, client_response), next_follow_up = COALESCE($5::date, next_follow_up),
      final_value = COALESCE($6, final_value), contacted_at = CASE WHEN $2 IS NOT NULL AND contacted_at IS NULL THEN now() ELSE contacted_at END, updated_at = now() WHERE id = $1`,
      [c.id, a.status ?? null, a.notes == null ? null : String(a.notes).slice(0, 2000), a.client_response == null ? null : String(a.client_response).slice(0, 1000), a.next_follow_up ?? null,
        a.final_value_naira == null ? null : Math.round(Number(a.final_value_naira) * 100)]);
    if (a.status && a.status !== "contacted") await stopSequence(db, c.id, `lead moved to ${a.status}`);
    return text("saved");
  }
  if (name === "draft_message") {
    const { rows: [c] } = await db.query("SELECT c.*, l.* FROM lf_claims c JOIN lf_leads l ON l.id = c.lead_id WHERE c.id = $1 AND c.customer_id = $2", [a.claim_id, customer.id]).catch(() => ({ rows: [] }));
    if (!c) return text("claim not found", true);
    try {
      const r = await (ctx.leadfinderAi ?? createLeadfinderAI(ctx.cfg ?? {})).draft(c, { name: d.sender_name || customer.name || "", skills: d.skills ?? [], portfolio: d.portfolio ?? "" }, String(a.kind ?? ""));
      return text(r.text);
    } catch (e) { return text(e.message, true); }
  }
  if (name === "my_account") {
    const plan = planOf(d, s), use = await monthUse(db, customer.id), next = await priceFor(db, d, s);
    const bal = Number((await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [customer.id])).rows[0]?.balance ?? 0);
    return text({ plan: plan.name, leads_this_month: `${use.leads} of ${plan.leads}`, autopilot_emails_this_month: `${use.emails} of ${plan.emails}`, next_lead_naira: next == null ? "none left this month — upgrade" : next / 100, wallet_naira: bal / 100, autopilot: d.autopilot ? `on: ${d.autopilot_query}` : "off" });
  }
  return null;
}

// One JSON-RPC message in, one answer out (null for notifications, which get no answer).
export async function mcpHandle(ctx, customer, msg) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return err(msg?.id, -32600, "invalid request");
  const { id, method, params = {} } = msg;
  if (id === undefined) return null; // notifications/initialized and the like
  if (method === "initialize") {
    const v = VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[1];
    return ok(id, { protocolVersion: v, capabilities: { tools: {} }, serverInfo: { name: "royalman-leadfinder", title: "Royalman LeadFinder", version: "1.0.0" },
      instructions: "Find business clients in Nigeria and across Africa. search_leads, then claim_lead to see who the business is, then draft_message and update_lead as you go." });
  }
  if (method === "ping") return ok(id, {});
  if (method === "tools/list") return ok(id, { tools: TOOLS });
  if (method === "tools/call") {
    const r = await call(ctx, customer, params.name, params.arguments ?? {});
    return r ? ok(id, r) : err(id, -32602, `unknown tool: ${params.name}`);
  }
  return err(id, -32601, `method not found: ${method}`);
}
