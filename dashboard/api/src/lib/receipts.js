// Invoices and receipts: one source for the PDF (download / email attachment), the printable page and the receipt
// email. A paid invoice is a receipt: it says RECEIPT · PAID with the payment date and reference.
import { invoicePdf } from "./pdf.js";
import { naira } from "./billing.js";

const SELLER = { name: "Royalman Digital Concepts", registration: "BN 8040965", location: "Angwan Lamu Junction, vi und Ado, Karu, Nasarawa State, Nigeria", web: "royalmancloud.com" };

export async function receiptData(db, invoiceId, customerId = null) {
  const { rows: [inv] } = await db.query("SELECT * FROM invoices WHERE id = $1 AND ($2::uuid IS NULL OR customer_id = $2)", [invoiceId, customerId]).catch(() => ({ rows: [] }));
  if (!inv) return null;
  const { rows: [customer] } = await db.query("SELECT name, email, company, phone FROM customers WHERE id = $1", [inv.customer_id]);
  const { rows: [order] } = inv.order_id ? await db.query("SELECT number FROM orders WHERE id = $1", [inv.order_id]) : { rows: [] };
  const { rows: items } = inv.order_id ? await db.query("SELECT description, amount FROM order_items WHERE order_id = $1 ORDER BY description", [inv.order_id]) : { rows: [] };
  return {
    invoice: { id: inv.id, number: inv.number, status: inv.status, reference: inv.reference, created_at: inv.created_at, due_at: inv.due_at, paid_at: inv.paid_at,
      amount: Number(inv.amount_kobo), tax: Number(inv.tax_kobo), subtotal: Number(inv.amount_kobo) - Number(inv.tax_kobo), order_id: inv.order_id, order_number: order?.number ?? null },
    customer, items: items.map((i) => ({ description: i.description, amount: Number(i.amount) })), seller: SELLER,
  };
}

export function receiptPdf(d, contactEmail) {
  const n = (k) => (Number(k) / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 });
  const paid = d.invoice.status === "paid";
  return invoicePdf({
    title: paid ? "RECEIPT" : "INVOICE",
    number: d.invoice.number, status: d.invoice.status, issued: new Date(d.invoice.created_at).toDateString(), due: paid ? `Paid ${new Date(d.invoice.paid_at).toDateString()}` : d.invoice.due_at ? `Due ${new Date(d.invoice.due_at).toDateString()}` : "",
    seller: { line1: `${d.seller.name} (${d.seller.registration})`, line2: d.seller.location, email: contactEmail || "info@royalmancloud.com" },
    buyer: { name: d.customer.name, email: d.customer.email, company: d.customer.company },
    lines: d.items.map((i) => ({ description: i.description, amount: n(i.amount) })), subtotal: n(d.invoice.subtotal), tax: n(d.invoice.tax), total: `NGN ${n(d.invoice.amount)}`,
    reference: d.invoice.reference,
    footer: paid ? `PAID in full on ${new Date(d.invoice.paid_at).toDateString()} via Korapay${d.invoice.order_number ? ` · Order ${d.invoice.order_number}` : ""}. Thank you for your business.` : "Pay online from your Royalman Cloud account.",
  });
}

export function receiptEmail(d, portalUrl) {
  const base = (portalUrl || "https://royalmancloud.com").replace(/\/$/, "");
  const lines = d.items.map((i) => `  • ${i.description} — ${naira(i.amount)}`).join("\n");
  return [
    `Hello ${d.customer.name},`,
    "",
    `Thank you — we received your payment of ${naira(d.invoice.amount)}.`,
    "",
    `Receipt: ${d.invoice.number}${d.invoice.order_number ? `  ·  Order: ${d.invoice.order_number}` : ""}`,
    `Paid: ${new Date(d.invoice.paid_at).toUTCString().replace(" GMT", " UTC")}`,
    `Payment reference: ${d.invoice.reference}`,
    "",
    "What you paid for:",
    lines,
    d.invoice.tax ? `  Tax: ${naira(d.invoice.tax)}` : null,
    `  Total paid: ${naira(d.invoice.amount)}`,
    "",
    "Your receipt is attached as a PDF. You can also view and print it any time:",
    `${base}/account/invoices/${d.invoice.id}`,
    "",
    "We're now setting up your order and will email you when each item is ready.",
    "",
    `${d.seller.name} (${d.seller.registration}), ${d.seller.location}`,
  ].filter((l) => l !== null).join("\n");
}
