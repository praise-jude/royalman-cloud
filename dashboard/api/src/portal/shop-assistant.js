// Account → Shop assistant, and the public chat page's API (lib/shop-assistant.js).
import { z } from "zod";
import { isSlug, linkSettings, newSlug, ngn, startPayment } from "../lib/payment-links.js";
import { assistantSettings, orderText, priceOrder, shopReply } from "../lib/shop-assistant.js";
import { today } from "../lib/reminders.js";
import { activePlan } from "../lib/dev-plans.js";

// The website chat bubble: free up to this many messages a month; Chatbot Pro (dev_products 'chatbot_pro') lifts it.
export const FREE_WEBSITE_MONTHLY = 300;
export async function chatbotPlan(db, customerId) {
  const pro = await activePlan(db, customerId, "chatbot_pro");
  return pro ? { pro: true, paidUntil: pro.paidUntil, websiteMonthly: Number(pro.limits.websiteMonthly ?? 1000000), dailyCap: Number(pro.limits.dailyCap ?? 1000), badge: false }
    : { pro: false, paidUntil: null, websiteMonthly: FREE_WEBSITE_MONTHLY, dailyCap: null, badge: true };
}

export default async function shopAssistantRoutes(app, { ctx }) {
  const { db, cfg, limiter } = ctx;
  const bad = (reply, code, error) => reply.code(code).send({ error });
  const take = async (reply, key, n) => { const r = await limiter.take(key, cfg.env === "test" ? n * 100 : n); if (!r.ok) { reply.code(429).send({ error: "too many messages — wait a minute" }); return false; } return true; };
  const ai = () => ctx.shopAI ?? ctx.supportAi;
  const one = async (sql, args) => (await db.query(sql, args)).rows[0];
  const url = (slug) => `${cfg.portalUrl}/shop/${slug}`;
  const used = async (id) => (await one("SELECT messages FROM shop_assistant_usage WHERE assistant_id = $1 AND day = $2", [id, today()]))?.messages ?? 0;
  const month = () => today().slice(0, 7);
  const websiteUsed = async (id) => Number((await one("SELECT COALESCE(sum(website), 0) AS n FROM shop_assistant_usage WHERE assistant_id = $1 AND to_char(day, 'YYYY-MM') = $2", [id, month()])).n);

  app.get("/api/account/shop", { config: { customer: true } }, async (req) => {
    const s = await assistantSettings(db), pay = await linkSettings(db);
    const a = await one("SELECT * FROM shop_assistants WHERE customer_id = $1", [req.customer.id]);
    const orders = a ? (await db.query("SELECT payer_name, payer_email, payer_phone, note, amount, fee, paid_at FROM payment_link_payments WHERE link_id = $1 AND status = 'paid' ORDER BY paid_at DESC LIMIT 30", [a.link_id])).rows : [];
    const plan = await chatbotPlan(db, req.customer.id);
    return {
      chatbot: { ...plan, websiteUsed: a ? await websiteUsed(a.id) : 0 },
      onSale: !!s.on_sale, paymentsOn: !!pay.on_sale, ready: !!ai()?.configured, dailyCap: Number(s.daily_cap), emailVerified: !!req.customer.email_verified_at,
      assistant: a ? { name: a.name, slug: a.slug, url: url(a.slug), about: a.about, whatsapp: a.whatsapp, active: a.active, used: await used(a.id),
        products: a.products.map((p) => ({ name: p.name, priceNaira: p.price / 100, note: p.note ?? "" })) } : null,
      orders: orders.map((o) => ({ name: o.payer_name, email: o.payer_email, phone: o.payer_phone, order: o.note, amount: Number(o.amount), fee: Number(o.fee), at: o.paid_at })),
    };
  });
  app.put("/api/account/shop", { config: { customer: true } }, async (req, reply) => {
    if (!(await take(reply, `shop-save:${req.customer.id}`, 20))) return;
    if (!(await assistantSettings(db)).on_sale) return bad(reply, 503, "the shop assistant isn't open yet");
    if (!req.customer.email_verified_at) return bad(reply, 403, "confirm your account email first");
    const b = z.object({ name: z.string().trim().min(2).max(60), slug: z.string().trim().toLowerCase().max(40).optional(), about: z.string().trim().max(3000).default(""),
      whatsapp: z.string().trim().max(20).regex(/^[0-9+ ]*$/).default(""), active: z.boolean().default(true),
      products: z.array(z.object({ name: z.string().trim().min(1).max(80), priceNaira: z.number().int().min(100).max(10_000_000), note: z.string().trim().max(120).default("") })).max(100) }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "give your shop a name, and each product a name and a price of ₦100 or more");
    const v = b.data;
    const names = v.products.map((p) => p.name.toLowerCase());
    if (new Set(names).size !== names.length) return bad(reply, 400, "two products have the same name");
    const products = JSON.stringify(v.products.map((p) => ({ name: p.name, price: p.priceNaira * 100, note: p.note })));
    const a = await one("SELECT * FROM shop_assistants WHERE customer_id = $1", [req.customer.id]);
    const slug = v.slug || a?.slug || newSlug(v.name);
    if (!isSlug(slug)) return bad(reply, 400, "the web address can use small letters, numbers and dashes (3–40)");
    if (await one("SELECT 1 FROM shop_assistants WHERE slug = $1 AND customer_id <> $2", [slug, req.customer.id])) return bad(reply, 409, `the address /shop/${slug} is taken — choose another`);
    if (a) await db.query("UPDATE shop_assistants SET slug = $2, name = $3, about = $4, products = $5, whatsapp = $6, active = $7 WHERE id = $1", [a.id, slug, v.name, v.about, products, v.whatsapp, v.active]);
    else await db.tx(async (t) => {
      const { rows: [l] } = await t.query("INSERT INTO payment_links (customer_id, slug, title, description) VALUES ($1,$2,$3,$4) RETURNING id",
        [req.customer.id, newSlug(v.name), `Orders · ${v.name}`, "Orders from your shop assistant page"]);
      await t.query("INSERT INTO shop_assistants (customer_id, link_id, slug, name, about, products, whatsapp, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [req.customer.id, l.id, slug, v.name, v.about, products, v.whatsapp, v.active]);
    });
    return { url: url(slug) };
  });

  // ---------- buyers (public) ----------
  const shop = (slug) => (isSlug(slug) ? one("SELECT * FROM shop_assistants WHERE slug = $1 AND active", [slug]) : null);
  const canPay = async (a) => !!ctx.payments && !!(await linkSettings(db)).on_sale && !!(await one("SELECT 1 FROM payment_links WHERE id = $1 AND active", [a.link_id]));
  const open = async (a) => !!a && !!(await assistantSettings(db)).on_sale;

  app.get("/api/public/shop/:slug", { config: { public: true } }, async (req, reply) => {
    const a = await shop(req.params.slug);
    if (!(await open(a))) return bad(reply, 404, "this shop page isn't available");
    return { name: a.name, whatsapp: a.whatsapp, products: a.products.map((p) => ({ name: p.name, price: p.price, note: p.note })), canPay: await canPay(a), badge: (await chatbotPlan(db, a.customer_id)).badge };
  });
  app.post("/api/public/shop/:slug/chat", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `shop-chat:${req.headers["cf-connecting-ip"] || req.ip}`, 8))) return;
    const a = await shop(req.params.slug);
    if (!(await open(a))) return bad(reply, 404, "this shop page isn't available");
    const b = z.object({ place: z.enum(["page", "website"]).default("page"), messages: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().trim().min(1).max(2000) })).min(1).max(40) }).safeParse(req.body ?? {});
    if (!b.success || b.data.messages.at(-1).role !== "user" || b.data.messages.at(-1).text.length > 600) return bad(reply, 400, "write a short message");
    const offline = `I can't chat right now.${a.whatsapp ? ` Please message the shop on WhatsApp: ${a.whatsapp}.` : " Please try again later."}`;
    if (!ai()?.configured) return { text: offline, order: null };
    // The count goes up before the model is asked, so many buyers at once can't pass the day's limit.
    const s = await assistantSettings(db);
    const plan = await chatbotPlan(db, a.customer_id);
    const site = b.data.place === "website" ? 1 : 0;
    const u = await one(`INSERT INTO shop_assistant_usage (assistant_id, day, messages, website) VALUES ($1,$2,1,$3)
      ON CONFLICT (assistant_id, day) DO UPDATE SET messages = shop_assistant_usage.messages + 1, website = shop_assistant_usage.website + $3 RETURNING messages`, [a.id, today(), site]);
    if (u.messages > (plan.dailyCap ?? Number(s.daily_cap))) return { text: offline, order: null };
    // The free website chatbot stops at its monthly limit; the owner is told once a month how to lift it.
    if (site && (await websiteUsed(a.id)) > plan.websiteMonthly) {
      const { rowCount } = await db.query("UPDATE shop_assistants SET limit_told = $2 WHERE id = $1 AND limit_told IS DISTINCT FROM $2", [a.id, month()]);
      if (rowCount) {
        const { rows: [n] } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,'chatbot_limit',$2,$3,$4) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id",
          [a.customer_id, "Your website chatbot has used this month's free messages",
            `The chatbot on your website has answered ${plan.websiteMonthly} messages this month, the free limit, so it now asks visitors to message you on WhatsApp instead. Chatbot Pro (₦5,000 a month) keeps it answering without a limit and removes the "Powered by Royalman Cloud" line: ${cfg.portalUrl}/account/shop`, `chatbot_limit:${a.id}:${month()}`]);
        if (n) await ctx.mailer?.deliver?.(n.id)?.catch?.(() => {});
      }
      return { text: offline, order: null };
    }
    try { return await shopReply(ai(), a, b.data.messages.slice(-12), { canPay: await canPay(a), place: b.data.place }); }
    catch (e) { req.log.warn({ err: e.message }, "shop assistant failed"); return { text: offline, order: null }; }
  });
  app.post("/api/public/shop/:slug/checkout", { config: { public: true } }, async (req, reply) => {
    if (!(await take(reply, `pay:${req.ip}`, 10))) return;
    const a = await shop(req.params.slug);
    if (!(await open(a))) return bad(reply, 404, "this shop page isn't available");
    const b = z.object({ items: z.array(z.object({ name: z.string().max(80), quantity: z.number().int().min(1).max(1000) })).min(1).max(50),
      name: z.string().trim().min(2).max(80), email: z.string().trim().email().max(160), phone: z.string().trim().min(7).max(30), address: z.string().trim().max(200).default("") }).safeParse(req.body ?? {});
    if (!b.success) return bad(reply, 400, "enter your name, email and phone number");
    let order;
    try { order = priceOrder(a.products, b.data.items); } catch (e) { return bad(reply, 409, `${e.message} — the price list may have changed, ask again`); }
    const link = await one("SELECT * FROM payment_links WHERE id = $1", [a.link_id]);
    try {
      const r = await startPayment(ctx, link, { amount: order.total, name: b.data.name, email: b.data.email.toLowerCase(), phone: b.data.phone,
        note: `${orderText(order)}${b.data.address ? ` · ${b.data.address}` : ""}`.slice(0, 500), callbackUrl: `${cfg.portalUrl}/pay/${link.slug}/done` });
      return { checkoutUrl: r.checkoutUrl, reference: r.reference, total: order.total, totalText: ngn(order.total) };
    } catch (e) { return bad(reply, e.statusCode ?? 500, e.message); }
  });
}
