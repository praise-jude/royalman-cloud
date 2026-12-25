// Quotations on support tickets (migration 112). Amounts in kobo. Paying takes the total from the customer's wallet
// in one transaction (the quote row is locked, so it can't be paid twice); a paid quote the team cancels is refunded
// to the wallet. Expired: a "sent" quote past valid_until can't be paid (the team sends a new one).
import { walletMove } from "./vtu.js";
import { notifier } from "./virtual-accounts.js";

export const STATUS = {
  sent: "Quotation sent · awaiting payment", paid: "Approved and paid", in_progress: "In progress", completed: "Completed",
  declined: "Declined", cancelled: "Cancelled", expired: "Expired",
};
const naira = (k) => `₦${(Number(k) / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const fail = (code, msg) => Object.assign(new Error(msg), { statusCode: code });

export const quoteView = (q, now = Date.now()) => {
  const status = q.status === "sent" && new Date(q.valid_until).getTime() < now ? "expired" : q.status;
  return { id: q.id, ticketId: q.ticket_id, title: q.title, items: q.items, total: Number(q.total), note: q.note, status, label: STATUS[status],
    validUntil: q.valid_until, createdAt: q.created_at, paidAt: q.paid_at, completedAt: q.completed_at };
};

export async function quotesOf(db, ticketId) {
  return (await db.query("SELECT * FROM ticket_quotes WHERE ticket_id = $1 ORDER BY created_at", [ticketId])).rows.map((q) => quoteView(q));
}

async function post(t, ticketId, author, body, status) {
  await t.query("INSERT INTO ticket_messages (ticket_id, author_kind, author_name, body) VALUES ($1,$2,$3,$4)", [ticketId, author.kind, author.name, body]);
  if (status) await t.query("UPDATE support_tickets SET status = $2, updated_at = now() WHERE id = $1", [ticketId, status]);
}

// Staff: a new quote on a ticket. items: [{label, amount (kobo)}].
export async function createQuote(ctx, ticket, { title, items, note = "", validDays = 14, by }) {
  const total = items.reduce((n, i) => n + i.amount, 0);
  if (!(total > 0)) throw fail(400, "the quote needs at least one priced item");
  const q = await ctx.db.tx(async (t) => {
    const { rows: [row] } = await t.query(`INSERT INTO ticket_quotes (ticket_id, customer_id, title, items, total, note, valid_until, created_by)
      VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(days => $7), $8) RETURNING *`, [ticket.id, ticket.customer_id, title, JSON.stringify(items), total, note, validDays, by]);
    await post(t, ticket.id, { kind: "staff", name: by }, `Quotation sent: ${title} — ${naira(total)}. Accept and pay from your wallet on this ticket, or decline it. Valid for ${validDays} days.`, "awaiting_customer");
    return row;
  });
  await notifier(ctx)(ticket.customer_id, "quote_sent", `Quotation for ${title}: ${naira(total)} [${ticket.number}]`,
    `We've priced your request "${title}":\n\n${items.map((i) => `- ${i.label}: ${naira(i.amount)}`).join("\n")}\nTotal: ${naira(total)}\n${note ? `\n${note}\n` : ""}\nAccept and pay from your wallet, or decline: ${ctx.cfg.portalUrl}/account/tickets/${ticket.id}\nThis quote is valid for ${validDays} days. Nothing is charged until you accept.`, `quote_sent:${q.id}`);
  return quoteView(q);
}

// Customer: accept (pay from wallet) or decline.
export async function answerQuote(ctx, customer, quoteId, accept) {
  const r = await ctx.db.tx(async (t) => {
    const { rows: [q] } = await t.query("SELECT q.*, s.number, s.subject FROM ticket_quotes q JOIN support_tickets s ON s.id = q.ticket_id WHERE q.id = $1 AND q.customer_id = $2 FOR UPDATE OF q", [quoteId, customer.id]);
    if (!q) throw fail(404, "quote not found");
    if (q.status !== "sent") throw fail(409, `this quote is already ${STATUS[q.status].toLowerCase()}`);
    if (new Date(q.valid_until) < new Date()) throw fail(409, "this quote has expired — ask the team on this ticket for a new one");
    if (accept) await walletMove(t, customer.id, -Number(q.total), "charge", `Quotation ${q.number}: ${q.title}`.slice(0, 200));
    const { rows: [u] } = await t.query(`UPDATE ticket_quotes SET status = $2, updated_at = now(), paid_at = CASE WHEN $2 = 'paid' THEN now() END WHERE id = $1 RETURNING *`, [q.id, accept ? "paid" : "declined"]);
    await post(t, q.ticket_id, { kind: "customer", name: customer.name || "Customer" }, accept ? `Accepted and paid the quotation "${q.title}" (${naira(q.total)}) from my wallet.` : `Declined the quotation "${q.title}".`, "awaiting_staff");
    return { q: u, number: q.number };
  });
  ctx.log?.info?.({ quote: quoteId, accept }, "quote answered");
  return quoteView(r.q);
}

// Staff: in progress, completed, or cancelled (a paid quote is refunded to the wallet).
export async function moveQuote(ctx, quoteId, to, by) {
  const NEXT = { in_progress: ["paid"], completed: ["paid", "in_progress"], cancelled: ["sent", "paid", "in_progress"] };
  if (!NEXT[to]) throw fail(400, "unknown status");
  if (!/^[0-9a-f-]{36}$/.test(String(quoteId))) throw fail(404, "quote not found");
  const r = await ctx.db.tx(async (t) => {
    const { rows: [q] } = await t.query("SELECT * FROM ticket_quotes WHERE id = $1 FOR UPDATE", [quoteId]);
    if (!q) throw fail(404, "quote not found");
    if (!NEXT[to].includes(q.status)) throw fail(409, `a quote that is ${STATUS[q.status].toLowerCase()} can't become ${STATUS[to].toLowerCase()}`);
    const refund = to === "cancelled" && q.paid_at ? Number(q.total) : 0;
    if (refund) await walletMove(t, q.customer_id, refund, "refund", `Refund: quotation "${q.title}" cancelled`.slice(0, 200));
    const { rows: [u] } = await t.query("UPDATE ticket_quotes SET status = $2, updated_at = now(), completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END WHERE id = $1 RETURNING *", [q.id, to]);
    const msg = to === "in_progress" ? `Work has started on "${q.title}".` : to === "completed" ? `"${q.title}" is completed. Reply here if anything needs changing.` : `The quotation "${q.title}" was cancelled.${refund ? ` ${naira(refund)} is back in your wallet.` : ""}`;
    await post(t, q.ticket_id, { kind: "staff", name: by }, msg, "awaiting_customer");
    return { q: u, msg };
  });
  await notifier(ctx)(r.q.customer_id, "quote_update", `${STATUS[to]}: ${r.q.title}`, `${r.msg}\n\n${ctx.cfg.portalUrl}/account/tickets/${r.q.ticket_id}`, `quote_update:${r.q.id}:${to}`);
  return quoteView(r.q);
}
