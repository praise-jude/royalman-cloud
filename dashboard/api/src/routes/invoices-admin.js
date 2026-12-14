// Admin → Invoices: the owner bills any client for any service. Each invoice is a PDF that can be downloaded or emailed
// from the business address; once marked paid, the same PDF is the receipt.
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { naira } from "../lib/billing.js";
import { emailProvider } from "../lib/email-send.js";
import { invoicePdf } from "../lib/pdf.js";

const numberOf = (i) => `RDC-${String(i.seq).padStart(4, "0")}`;
const amount = (k) => (Number(k) / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 });

export default async function invoicesAdminRoutes(app, { ctx }) {
  const { db, cfg } = ctx;
  const contact = () => cfg.mail?.contactAddress || "info@royalmancloud.com";
  const send = (m) => (ctx.sendMail ?? emailProvider(cfg.mail).send)(m);
  const find = async (req, reply) => {
    const { rows: [i] } = await db.query("SELECT * FROM owner_invoices WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!i) reply.code(404).send({ error: "invoice not found" });
    return i;
  };
  const pdf = (i) => invoicePdf({
    title: i.paid_at ? "RECEIPT" : "INVOICE", number: numberOf(i), status: i.paid_at ? "paid" : "unpaid",
    issued: new Date(i.created_at).toDateString(), due: i.paid_at ? `Paid ${new Date(i.paid_at).toDateString()}` : "Due on receipt",
    seller: { line1: "Royalman Digital Concepts (BN 8040965)", line2: "Angwan Lamu Junction, vi und Ado, Karu, Nasarawa State, Nigeria", email: contact() },
    buyer: { name: i.client_name, email: i.client_email },
    lines: i.items.map((x) => ({ description: x.description, amount: amount(x.amount) })),
    subtotal: amount(i.total), tax: amount(0), total: `NGN ${amount(i.total)}`, reference: numberOf(i),
    footer: i.paid_at ? "Paid in full. Thank you for your business." : `${i.pay_note ? `How to pay:\n${i.pay_note.replaceAll("₦", "NGN ")}\n` : ""}Thank you for your business.`,
  });
  const fileName = (i) => `${i.paid_at ? "Receipt" : "Invoice"}-${numberOf(i)}.pdf`;
  const email = async (i) => {
    const paid = !!i.paid_at;
    const r = await send({
      to: i.client_email, replyTo: contact(),
      subject: `${paid ? "Receipt" : "Invoice"} ${numberOf(i)} from Royalman Cloud — ${naira(i.total)}`,
      text: [`Hello ${i.client_name},`, "",
        paid ? `Thank you, we received your payment of ${naira(i.total)}. Your receipt is attached.` : `Here is your invoice for ${naira(i.total)}. It is also attached as a PDF.`, "",
        ...i.items.map((x) => `• ${x.description}: ${naira(x.amount)}`), `Total: ${naira(i.total)}`,
        ...(!paid && i.pay_note ? ["", "How to pay:", i.pay_note, `Please use ${numberOf(i)} as the payment reference.`] : []),
        "", "Royalman Digital Concepts (BN 8040965)", contact()].join("\n"),
      attachments: [{ filename: fileName(i), content: pdf(i) }],
    });
    if (r.ok) await db.query("UPDATE owner_invoices SET sent_at = now() WHERE id = $1", [i.id]);
    return r;
  };

  app.get("/api/invoices-desk", { config: { perm: "billing.manage" } }, async () => {
    const { rows } = await db.query("SELECT * FROM owner_invoices ORDER BY seq DESC LIMIT 300");
    const { rows: packages } = await db.query("SELECT name, price FROM service_packages WHERE price > 0 ORDER BY sort, name");
    const { rows: plans } = await db.query("SELECT name, price_monthly FROM dev_products WHERE id IN ('doctor_basic','doctor_pro') ORDER BY sort");
    return {
      services: [...packages.map((p) => ({ name: p.name, price: Number(p.price) / 100 })), ...plans.map((p) => ({ name: `${p.name} (1 month)`, price: Number(p.price_monthly) / 100 }))],
      payNote: rows[0]?.pay_note ?? "", // the last one used, so it's typed only once
      invoices: rows.map((i) => ({ id: i.id, number: numberOf(i), client: i.client_name, email: i.client_email, total: Number(i.total) / 100, items: i.items.map((x) => x.description), at: i.created_at, sentAt: i.sent_at, paidAt: i.paid_at })),
    };
  });

  app.post("/api/invoices-desk", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const b = z.object({
      clientName: z.string().trim().min(2).max(120), clientEmail: z.string().trim().email().max(200), payNote: z.string().trim().max(400).default(""), send: z.boolean().default(false),
      items: z.array(z.object({ description: z.string().trim().min(2).max(80), amount: z.number().positive().max(1_000_000_000) })).min(1).max(15),
    }).parse(req.body);
    const items = b.items.map((x) => ({ description: x.description, amount: Math.round(x.amount * 100) }));
    const { rows: [i] } = await db.query("INSERT INTO owner_invoices (client_name, client_email, items, total, pay_note) VALUES ($1,$2,$3,$4,$5) RETURNING *",
      [b.clientName, b.clientEmail, JSON.stringify(items), items.reduce((n, x) => n + x.amount, 0), b.payNote]);
    await audit(db, req, "invoice.create", "owner_invoices", { number: numberOf(i), to: b.clientEmail, total: Number(i.total) });
    const r = b.send ? await email(i) : null;
    return reply.code(201).send({ id: i.id, number: numberOf(i), sent: !!r?.ok, error: r && !r.ok ? r.error : null });
  });

  app.post("/api/invoices-desk/:id/send", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const i = await find(req, reply); if (!i) return reply;
    const r = await email(i);
    if (!r.ok) return reply.code(502).send({ error: `The email wasn't sent: ${r.error}` });
    await audit(db, req, "invoice.send", "owner_invoices", { number: numberOf(i), to: i.client_email });
    return { ok: true };
  });

  app.post("/api/invoices-desk/:id/paid", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const i = await find(req, reply); if (!i) return reply;
    await db.query("UPDATE owner_invoices SET paid_at = COALESCE(paid_at, now()) WHERE id = $1", [i.id]);
    await audit(db, req, "invoice.paid", "owner_invoices", { number: numberOf(i) });
    return { ok: true };
  });

  app.get("/api/invoices-desk/:id/pdf", { config: { perm: "billing.manage" } }, async (req, reply) => {
    const i = await find(req, reply); if (!i) return reply;
    return reply.header("content-type", "application/pdf").header("content-disposition", `attachment; filename="${fileName(i)}"`).send(pdf(i));
  });
}
