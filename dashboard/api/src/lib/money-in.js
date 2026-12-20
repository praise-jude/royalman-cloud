// "Money in" (admin): every naira that reaches the business, from every route, in one history. Each source is read
// from the table that already records it, so a payment is counted once:
//   card       online payments for orders and wallet top-ups (payments, verified; one row per reference)
//   transfer   bank transfers into customers' own account numbers (wallet_tx with a korapay: transfer_ref; the
//              amount the customer sent, before Korapay's bank fee)
//   paylink    customers' payment links (payment_link_payments, paid) — fee is our cut
//   fees       school fees paid online (school_fee_payments, online + paid) — fee is our cut
//   market     website marketplace sales (site_deals, paid) — fee is our cut
//   invoice    the owner's own invoices marked paid (owner_invoices) — paid to the owner directly
//   manual     credits added by hand in Customer wallets (wallet_tx 'adjust' > 0) — money paid to the owner directly
// Not counted: wallet spending, refunds and uptime credits (no new money), card top-ups' wallet rows (already "card").
// Amounts are kobo.

export const SOURCES = {
  card: "Card / online payment",
  transfer: "Bank transfer",
  paylink: "Payment link",
  fees: "School fees",
  market: "Website marketplace",
  invoice: "Your invoice (paid to you)",
  manual: "Added by hand",
};

// One row per payment: at, source, amount, fee (our cut, if any), customer, payer, what, reference.
const LEDGER = `
  SELECT * FROM (
    SELECT DISTINCT ON (p.reference) coalesce(p.verified_at, p.received_at) AS at, 'card' AS source, p.amount_kobo::bigint AS amount, 0::bigint AS fee,
      c.id AS customer_id, c.name AS customer_name, c.email AS customer_email, NULL::text AS payer,
      coalesce((SELECT string_agg(oi.description, ', ') FROM order_items oi WHERE oi.order_id = i.order_id), 'Invoice ' || coalesce(i.number, i.reference)) AS what,
      p.reference, p.provider
    FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id LEFT JOIN customers c ON c.id = i.customer_id
    WHERE p.status = 'verified' AND p.amount_kobo > 0
    ORDER BY p.reference, coalesce(p.verified_at, p.received_at)
  ) card
  UNION ALL
  SELECT w.created_at, 'transfer', w.amount + coalesce((
      SELECT round(replace(substring(w.description FROM 'less ₦([0-9,.]+) bank fee'), ',', '')::numeric * 100)::bigint), 0),
    0, c.id, c.name, c.email, substring(w.description FROM 'received from (.+?) ·'), 'Wallet top-up by bank transfer', substring(w.transfer_ref FROM 9), 'korapay'
  FROM wallet_tx w JOIN customers c ON c.id = w.customer_id
  WHERE w.transfer_ref LIKE 'korapay:%'
  UNION ALL
  SELECT p.paid_at, 'paylink', p.amount, p.fee, c.id, c.name, c.email, p.payer_name, 'Payment link "' || l.title || '"', p.reference, NULL
  FROM payment_link_payments p JOIN payment_links l ON l.id = p.link_id JOIN customers c ON c.id = p.customer_id
  WHERE p.status = 'paid'
  UNION ALL
  SELECT p.paid_at, 'fees', p.amount, p.fee, c.id, c.name, c.email, p.payer_name, 'School fees · ' || b.title || ' · ' || st.name, p.reference, NULL
  FROM school_fee_payments p JOIN school_fee_items it ON it.id = p.item_id JOIN school_fee_bills b ON b.id = it.bill_id
    JOIN result_students st ON st.id = it.student_id JOIN customers c ON c.id = p.customer_id
  WHERE p.status = 'paid' AND p.method = 'online'
  UNION ALL
  SELECT d.paid_at, 'market', d.amount, d.fee, c.id, c.name, c.email, NULL, 'Website sale', d.reference, NULL
  FROM site_deals d JOIN customers c ON c.id = d.buyer_id
  WHERE d.paid_at IS NOT NULL
  UNION ALL
  SELECT o.paid_at, 'invoice', o.total, 0, NULL, o.client_name, o.client_email, NULL,
    'Invoice RDC-' || lpad(o.seq::text, 4, '0'), 'RDC-' || lpad(o.seq::text, 4, '0'), NULL
  FROM owner_invoices o WHERE o.paid_at IS NOT NULL
  UNION ALL
  SELECT w.created_at, 'manual', w.amount, 0, c.id, c.name, c.email, NULL, regexp_replace(w.description, '^Credit from Royalman: ', ''), NULL, NULL
  FROM wallet_tx w JOIN customers c ON c.id = w.customer_id
  WHERE w.kind = 'adjust' AND w.amount > 0`;

// Filters shared by the list, the totals and the CSV. from/to are dates (YYYY-MM-DD, to inclusive), in Lagos time.
function where({ from, to, source, q } = {}) {
  const args = [], parts = [];
  const date = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s ?? "")) ? String(s) : null);
  if (date(from)) { args.push(date(from)); parts.push(`at >= ($${args.length}::date)::timestamp AT TIME ZONE 'Africa/Lagos'`); }
  if (date(to)) { args.push(date(to)); parts.push(`at < ($${args.length}::date + 1)::timestamp AT TIME ZONE 'Africa/Lagos'`); }
  if (source && SOURCES[source]) { args.push(source); parts.push(`source = $${args.length}`); }
  const s = String(q ?? "").trim().toLowerCase().slice(0, 100);
  if (s) {
    args.push(`%${s}%`);
    parts.push(`(lower(coalesce(customer_name,'')) LIKE $${args.length} OR lower(coalesce(customer_email,'')) LIKE $${args.length} OR lower(coalesce(payer,'')) LIKE $${args.length} OR lower(coalesce(reference,'')) LIKE $${args.length} OR lower(coalesce(what,'')) LIKE $${args.length})`);
  }
  return { sql: `FROM (${LEDGER}) m WHERE at IS NOT NULL${parts.length ? ` AND ${parts.join(" AND ")}` : ""}`, args };
}

const row = (r) => ({ at: r.at, source: r.source, sourceLabel: SOURCES[r.source], amount: Number(r.amount), fee: Number(r.fee),
  customerId: r.customer_id, customer: r.customer_name || r.customer_email || null, email: r.customer_email, payer: r.payer, what: r.what, reference: r.reference, provider: r.provider });

export async function moneyIn(db, filters = {}, { limit = 100, offset = 0 } = {}) {
  const { sql, args } = where(filters);
  const lim = Math.min(Math.max(1, Number(limit) || 100), 5000), off = Math.max(0, Number(offset) || 0);
  const [{ rows }, { rows: [t] }, { rows: by }] = await Promise.all([
    db.query(`SELECT * ${sql} ORDER BY at DESC, reference LIMIT ${lim} OFFSET ${off}`, args),
    db.query(`SELECT count(*)::int AS n, coalesce(sum(amount), 0)::bigint AS amount, coalesce(sum(fee), 0)::bigint AS fee ${sql}`, args),
    db.query(`SELECT source, count(*)::int AS n, coalesce(sum(amount), 0)::bigint AS amount, coalesce(sum(fee), 0)::bigint AS fee ${sql} GROUP BY source ORDER BY 3 DESC`, args),
  ]);
  return {
    rows: rows.map(row),
    total: { count: t.n, amount: Number(t.amount), fee: Number(t.fee) },
    bySource: by.map((b) => ({ source: b.source, label: SOURCES[b.source], count: b.n, amount: Number(b.amount), fee: Number(b.fee) })),
  };
}

// Headline figures: received today / this month / all time (Lagos days), money customers hold in wallets, and money
// paid out to customers' banks.
export async function moneySummary(db) {
  const { rows: [s] } = await db.query(`
    WITH m AS (SELECT at, amount FROM (${LEDGER}) x WHERE at IS NOT NULL),
         d AS (SELECT (now() AT TIME ZONE 'Africa/Lagos')::date AS today)
    SELECT
      coalesce(sum(amount) FILTER (WHERE at >= (SELECT today FROM d)::timestamp AT TIME ZONE 'Africa/Lagos'), 0)::bigint AS today,
      coalesce(sum(amount) FILTER (WHERE at >= date_trunc('month', (SELECT today FROM d))::timestamp AT TIME ZONE 'Africa/Lagos'), 0)::bigint AS month,
      coalesce(sum(amount), 0)::bigint AS all_time, count(*)::int AS n
    FROM m`);
  const { rows: [w] } = await db.query("SELECT coalesce(sum(balance), 0)::bigint AS held, count(*) FILTER (WHERE balance > 0)::int AS n FROM wallets");
  const { rows: [o] } = await db.query("SELECT coalesce(sum(amount), 0)::bigint AS paid, count(*)::int AS n FROM wallet_withdrawals WHERE status = 'paid'");
  return { today: Number(s.today), month: Number(s.month), allTime: Number(s.all_time), payments: s.n,
    walletsHeld: Number(w.held), walletsFunded: w.n, paidOut: Number(o.paid), payouts: o.n };
}

const cell = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export function toCsv(rows) {
  const head = ["Date (Lagos)", "Source", "Amount (NGN)", "Our fee (NGN)", "Customer", "Email", "Payer", "What", "Reference"];
  const when = (d) => new Date(d).toLocaleString("en-GB", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  return [head, ...rows.map((r) => [when(r.at), r.sourceLabel, (r.amount / 100).toFixed(2), (r.fee / 100).toFixed(2), r.customer, r.email, r.payer, r.what, r.reference])]
    .map((l) => l.map(cell).join(",")).join("\r\n") + "\r\n";
}
