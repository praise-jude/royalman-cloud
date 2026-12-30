"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { BADGE, C, Card, Loading, Tabs, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";
import { MessageCustomer } from "@/components/message-customer";

const ngn = (k?: number | string | null) => (k === null || k === undefined ? "—" : "₦" + (Number(k) / 100).toLocaleString("en-NG", { maximumFractionDigits: 0 }));
const ST: Record<string, string> = { completed: "ok", done: "ok", paid: "ok", active: "ok", fulfilling: "gold", provisioning: "gold", pending_payment: "warn", pending: "dim", uncertain: "gold", partially_failed: "warn", failed: "bad", refunded: "dim", cancelled: "dim", open: "gold", awaiting_staff: "warn", awaiting_customer: "dim", closed: "dim" };
function S({ s }: { s: string }) { const [bg, fg] = BADGE[ST[s] ?? "dim"]; return <span className="tag" style={{ background: bg, color: fg }}>{s.replace(/_/g, " ").toUpperCase()}</span>; }

export default function Business() {
  const [tab, setTab] = useState("overview");
  const [order, setOrder] = useState<string | null>(null);
  const [ticket, setTicket] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [msgFor, setMsgFor] = useState<string | null>(null);
  const { data: ov, error } = useApi<any>("/api/billing/overview", { interval: 30000 });
  const { data: orders, reload: reloadOrders } = useApi<any[]>(tab === "orders" ? "/api/billing/orders" : null, { interval: 15000 });
  const { data: od, reload: reloadOrder } = useApi<any>(order ? `/api/billing/orders/${order}` : null);
  const { data: customers, reload: reloadCustomers } = useApi<any[]>(tab === "customers" ? `/api/billing/customers?q=${encodeURIComponent(q)}` : null);
  const { data: unconfirmed, reload: reloadUnconfirmed } = useApi<{ count: number }>(tab === "customers" ? "/api/billing/customers/unconfirmed" : null);
  const { data: tickets, reload: reloadTickets } = useApi<any[]>(tab === "support" ? "/api/billing/tickets" : null, { interval: 30000 });
  const { data: td, reload: reloadTicket } = useApi<any>(ticket ? `/api/billing/tickets/${ticket}` : null);
  const can = useCan();
  const { run, setModal, modalEl, toast } = useActions();
  if (!ov) return <Loading error={error} />;
  const k = ov.kpis;

  const reply = () => setModal({
    title: `Reply to ${td.number}`, cta: "Send reply", body: `Emailed to ${td.email} and shown in their account.`,
    fields: [{ key: "body", label: "Message" }, { key: "close", label: "Close the ticket after replying?", options: ["no", "yes"] }],
    run: async (v) => { await api("POST", `/api/billing/tickets/${td.id}/reply`, { body: v.body, close: v.close === "yes" }); toast("Reply sent"); reloadTicket(); reloadTickets(); },
  });

  // Quotation on the ticket (lib/quotes.js): one priced line per row, "label: amount".
  const sendQuote = () => setModal({
    title: `Send a quotation on ${td.number}`, cta: "Send quotation", body: `${td.customer_name} accepts and pays from their wallet on the ticket, or declines. Emailed to ${td.email}.`,
    fields: [{ key: "title", label: "What is it for?", placeholder: "Booking page with deposits" },
      { key: "items", label: "Items, one per line: label: amount in ₦", placeholder: "Design and build: 45000\nSetup: 5000" },
      { key: "note", label: "Note for the customer (optional)", placeholder: "Ready in 5 working days" },
      { key: "days", label: "Valid for (days)", placeholder: "14" }],
    run: async (v) => {
      const items = String(v.items ?? "").split(/\n|;/).map((l) => /^(.+?)[:=]\s*₦?\s*([\d,]+(?:\.\d+)?)\s*$/.exec(l.trim())).filter(Boolean)
        .map((m) => ({ label: m![1].trim(), amount: Math.round(Number(m![2].replace(/,/g, "")) * 100) }));
      if (!items.length) throw new Error("write each item as label: amount, e.g. Setup: 5000");
      await api("POST", `/api/billing/tickets/${td.id}/quotes`, { title: v.title, items, note: v.note || "", validDays: Number(v.days) || 14 });
      toast("Quotation sent"); reloadTicket(); reloadTickets();
    },
  });
  const moveQuote = async (q: any, status: string) => {
    if (status === "cancelled" && !confirm(`Cancel "${q.title}"?${q.paidAt ? ` ${ngn(q.total)} goes back to the customer's wallet.` : ""}`)) return;
    try { await api("POST", `/api/billing/quotes/${q.id}/status`, { status }); toast("Updated"); reloadTicket(); } catch (x: any) { toast(x.message); }
  };

  const cancelOrder = (o: { id: string; number: string; total: number | string }) => setModal({
    title: `Cancel order ${o.number}?`, danger: true, cta: "Cancel order", body: `${ngn(o.total)}, not paid. The customer will no longer be asked to pay it.`,
    run: async () => { await api("POST", `/api/billing/orders/${o.id}/cancel`, {}); toast(`Order ${o.number} cancelled`); reloadOrders(); reloadOrder(); },
  });

  return (
    <div className="screen">
      {ov.registrar.mode !== "live" && <div className="banner">Test mode: registrar <b>{ov.registrar.provider}</b> ({ov.registrar.mode ?? "off"}) · payments <b>{ov.payments.provider ?? "off"}</b>{ov.payments.testMode ? " (test)" : ""} · email {ov.mail.configured ? "on" : "not configured — emails are recorded but not sent"}.</div>}
      <Tabs value={tab} onChange={(t) => { setTab(t); setOrder(null); setTicket(null); }} tabs={[["overview", "Overview"], ["orders", "Orders"], ["customers", "Customers"], ["support", "Support tickets"]]} />

      {tab === "overview" && <>
        <div className="grid g200">
          {[
            ["Customers", k.customers, `${k.new_customers} new this month`], ["Active domains", k.active_domains, `${k.renewals_30d} renew in 30 days`],
            ["Revenue this month", ngn(k.revenue_month), `refunds ${ngn(k.refunds_month)}`], ["Est. gross margin", ngn(k.est_margin_month), "this month · estimate"],
            ["Pending orders", k.pending_orders, "waiting for payment"], ["Failed registrations", k.failed_registrations, k.uncertain_items ? `${k.uncertain_items} being reconciled` : "all clear"],
            ["Renewal liability", ngn(k.renewal_liability_90d), "registrar cost, next 90 days"], ["Active hosting", k.active_hosting, "hosting sales not open yet"],
            ["Registrar balance", ov.balance && !ov.balance.error && ov.balance.available !== undefined ? `${Number(ov.balance.available).toFixed(2)} ${ov.balance.currency}` : "unknown",
              ov.salesPaused ? "DOMAIN SALES PAUSED — top up" : ov.balance?.error ? ov.balance.error.slice(0, 80) : ov.balance?.low ? "low — top up soon" : "prepaid float at the registrar"],
          ].map(([l, v, n]) => (
            <div key={l} className="card"><div className="label">{l}</div><div className="mono" style={{ fontSize: 24, fontWeight: 700, margin: "8px 0 4px", color: l === "Failed registrations" && Number(v) > 0 ? C.bad : undefined }}>{v}</div><div className="note">{n}</div></div>
          ))}
        </div>
        <SupplierBalances />
        <Card title="Provisioning queue">
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>{["queued", "running", "uncertain", "done", "failed"].map((s) => <span key={s} className="small"><S s={s} /> <b className="mono">{ov.provisioning[s] ?? 0}</b></span>)}</div>
          <div className="note" style={{ marginTop: 10 }}>{ov.note}</div>
        </Card>
        <Card title="Exports" note="CSV for your accountant">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{["orders", "payments", "refunds", "renewals"].map((x) => <a key={x} className="btn sm" href={`/api/billing/export/${x}.csv`}>{x}.csv</a>)}</div>
        </Card>
      </>}

      {tab === "orders" && !order && (
        <Card flush title="Orders" note="Newest first">
          {!orders && <Loading />}
          {orders?.length === 0 && <div className="empty">No orders yet.</div>}
          {orders?.map((o) => (
            <div key={o.id} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", borderBottom: "1px solid var(--line)" }}>
            <button className="trow collapse" onClick={() => setOrder(o.id)} style={{ gridTemplateColumns: "100px minmax(0,1.6fr) minmax(0,2fr) 110px 130px 80px", flex: "1 1 320px", background: "none", border: 0, color: "var(--text)", textAlign: "left" }}>
              <span className="mono">{o.number}</span>
              <span className="small">{o.customer_name}<span className="note" style={{ display: "block" }}>{o.email}</span></span>
              <span className="small" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{(o.items ?? []).map((i: any) => i.description).join(", ")}</span>
              <span className="mono">{ngn(o.total)}</span><S s={o.status} /><span className="note" style={{ marginTop: 0 }}>{ago(o.created_at)}</span>
            </button>
            {o.status === "pending_payment" && can("billing.manage") && <button className="btn sm red" style={{ margin: "0 12px 0 0" }} onClick={() => cancelOrder(o)}>Cancel</button>}
            </div>
          ))}
        </Card>
      )}

      {tab === "orders" && order && (!od ? <Loading /> : <>
        <button className="btn sm" style={{ alignSelf: "flex-start" }} onClick={() => { setOrder(null); reloadOrders(); }}>← All orders</button>
        <Card title={<>Order <span className="mono">{od.number}</span> <S s={od.status} /></>} note={`${ngn(od.total)} · invoice ${od.invoice?.number} ${od.invoice?.status} · placed ${ago(od.created_at)}`} action={od.status === "pending_payment" && can("billing.manage") && <button className="btn sm red" onClick={() => cancelOrder(od)}>Cancel order</button>}>
          {od.items.map((i: any) => {
            const job = od.jobs.find((j: any) => j.order_item_id === i.id);
            return (
              <div key={i.id} className="li" style={{ alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ flex: 1, minWidth: 200 }}><b style={{ fontWeight: 600 }}>{i.description}</b>{(i.result?.error || job?.last_error) && <span className="note" style={{ display: "block", color: C.bad }}>{i.result?.error ?? job.last_error}</span>}</span>
                <span className="mono small">{ngn(i.amount)}</span><S s={i.status} />
                {job && <span className="note" style={{ marginTop: 0 }}>job {job.status} · {job.attempts} tries</span>}
                {can("billing.manage") && ["failed", "uncertain"].includes(i.status) && <button className="btn sm" onClick={() => run(async () => { await api("POST", `/api/billing/items/${i.id}/retry`, {}); reloadOrder(); }, "Queued — the worker checks with the registrar before acting again")}>Retry</button>}
              </div>
            );
          })}
        </Card>
        <div className="grid g340">
          <Card title="Payments">{od.payments.length === 0 ? <div className="note">None received.</div> : od.payments.map((p: any, n: number) => <div key={n} className="li"><span className="mono small" style={{ flex: 1 }}>{p.event}</span><span className="mono small">{ngn(p.amount_kobo)}</span><S s={p.status === "verified" ? "paid" : p.status} /></div>)}</Card>
          <Card title="Registrar calls" note="Every call to the provider, for reconciliation">{od.providerTransactions.length === 0 ? <div className="note">None yet.</div> : od.providerTransactions.map((t: any, n: number) => <div key={n} className="li"><span className="mono small" style={{ flex: 1 }}>{t.op}</span><span className="small">{t.subject}</span><span style={{ color: t.ok ? C.ok : C.bad, fontWeight: 700 }} className="small">{t.ok ? "OK" : `ERR ${t.http_status ?? ""}`}</span><span className="note" style={{ marginTop: 0 }}>{ago(t.created_at)}</span></div>)}</Card>
        </div>
      </>)}

      {tab === "customers" && (
        <Card flush title="Customers" note={unconfirmed?.count ? `${unconfirmed.count} haven't confirmed their email` : undefined} action={<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {can("billing.manage") && !!unconfirmed?.count && <button className="btn sm" onClick={() => {
            if (!window.confirm(`Send a new "confirm your email" link to ${unconfirmed.count} customer(s) who haven't confirmed? Anyone sent one in the last hour is skipped.`)) return;
            api("POST", "/api/billing/customers/resend-confirmations", {}).then((r: any) => { toast(`Sent ${r.sent} link(s)${r.recent ? `, ${r.recent} skipped (sent in the last hour)` : ""}`); reloadUnconfirmed(); reloadCustomers(); }, (e: any) => toast(e.message, true));
          }}>Resend confirmation links</button>}
          <input className="input" style={{ width: 240, height: 32 }} placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>}>
          {!customers && <Loading />}
          {customers?.length === 0 && <div className="empty">No customers found.</div>}
          {customers?.map((c) => (<div key={c.id}>
            <div className="trow collapse" style={{ gridTemplateColumns: "minmax(0,2fr) 80px 80px 120px 90px 100px 90px" }}>
              <span><b style={{ fontWeight: 600 }}>{c.name}</b><span className="note" style={{ display: "block" }}>{c.email}{c.verified ? "" : " · email not confirmed"}{!c.verified && can("billing.manage") && <> · <button className="link" style={{ padding: 0, background: "none", border: 0, color: "var(--accent)", cursor: "pointer", font: "inherit" }} onClick={() => run(() => api("POST", `/api/billing/customers/${c.id}/resend-confirmation`, {}), `New confirmation link sent to ${c.email}`)}>resend link</button></>}</span></span>
              <span className="small">{c.domains} domains</span><span className="small">{c.hosting} hosting</span><span className="mono small">{ngn(c.paid)} paid</span><S s={c.status} /><span className="note" style={{ marginTop: 0 }}>joined {ago(c.created_at)}</span>
              {can("billing.manage") ? <button className="btn sm" onClick={() => setMsgFor(msgFor === c.id ? null : c.id)}>{msgFor === c.id ? "Close" : "Message"}</button> : <span />}
            </div>
            {msgFor === c.id && <div style={{ padding: "4px 16px 14px", borderBottom: "1px solid var(--line)" }}><MessageCustomer key={c.id} customerId={c.id} name={c.name} startOpen /></div>}
          </div>))}
        </Card>
      )}

      {tab === "support" && !ticket && (
        <Card flush title="Support tickets" note="Waiting on us first">
          {!tickets && <Loading />}
          {tickets?.length === 0 && <div className="empty">No tickets.</div>}
          {tickets?.map((t) => (
            <button key={t.id} className="trow collapse" onClick={() => setTicket(t.id)} style={{ gridTemplateColumns: "80px minmax(0,2fr) minmax(0,1.2fr) 90px 150px 80px", width: "100%", background: "none", border: 0, borderBottom: "1px solid var(--line)", color: "var(--text)", textAlign: "left" }}>
              <span className="mono">{t.number}</span><span>{t.subject}</span><span className="note" style={{ marginTop: 0 }}>{t.email}</span><span className="small" style={{ color: t.priority === "high" ? C.warn : undefined }}>{t.priority}</span><S s={t.status} /><span className="note" style={{ marginTop: 0 }}>{ago(t.updated_at)}</span>
            </button>
          ))}
        </Card>
      )}
      {tab === "support" && ticket && (!td ? <Loading /> : <>
        <button className="btn sm" style={{ alignSelf: "flex-start" }} onClick={() => setTicket(null)}>← All tickets</button>
        <Card title={<>{td.subject} <S s={td.status} /></>} note={`${td.number} · ${td.customer_name} <${td.email}>`} action={can("billing.manage") && td.status !== "closed" && <span style={{ display: "flex", gap: 6 }}><button className="btn sm" onClick={sendQuote}>Send quotation</button><button className="btn primary sm" onClick={reply}>Reply</button></span>}>
          {td.messages.map((m: any, n: number) => (
            <div key={n} className="li" style={{ flexDirection: "column", gap: 4 }}>
              <span className="note" style={{ marginTop: 0 }}><b style={{ color: m.author_kind === "staff" ? C.gold : "var(--text)" }}>{m.author_name}</b> · {new Date(m.created_at).toLocaleString()}</span>
              <span style={{ whiteSpace: "pre-wrap", fontSize: 12.5 }}>{m.body}</span>
            </div>
          ))}
        </Card>
        {td.quotes?.length > 0 && <Card title="Quotations">
          {td.quotes.map((q: any) => (
            <div key={q.id} className="li" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <span><b>{q.title}</b> · <span className="mono">{ngn(q.total)}</span> · <span style={{ color: q.status === "completed" || q.status === "paid" ? C.ok : q.status === "in_progress" ? C.gold : C.dim }}>{q.label}</span>
                <div className="note" style={{ marginTop: 2 }}>{q.items.map((i: any) => `${i.label} ${ngn(i.amount)}`).join(" · ")}{q.paidAt ? ` · paid ${new Date(q.paidAt).toLocaleDateString()}` : ` · valid until ${new Date(q.validUntil).toLocaleDateString()}`}</div></span>
              {can("billing.manage") && <span style={{ display: "flex", gap: 6 }}>
                {q.status === "paid" && <button className="btn sm" onClick={() => moveQuote(q, "in_progress")}>Start work</button>}
                {(q.status === "paid" || q.status === "in_progress") && <button className="btn sm primary" onClick={() => moveQuote(q, "completed")}>Completed</button>}
                {["sent", "paid", "in_progress"].includes(q.status) && <button className="btn sm" onClick={() => moveQuote(q, "cancelled")}>Cancel{q.paidAt ? " & refund" : ""}</button>}
              </span>}
            </div>
          ))}
        </Card>}
      </>)}
      {modalEl}
    </div>
  );
}

// Prepaid money at our suppliers, read live: if one runs out, that service stops for customers.
function SupplierBalances() {
  type B = { configured: boolean; amount?: number; currency?: string; error?: string; low?: boolean; topUp: string; checkedAt?: string; live?: boolean };
  const { data } = useApi<Record<"telnyx" | "termii" | "gogetssl" | "runware", B>>("/api/supplier-balances", { interval: 300000 });
  if (!data) return null;
  const rows: [keyof typeof data, string, string][] = [["telnyx", "Telnyx", "US/UK numbers · calls and texts"], ["termii", "Termii", "Bulk SMS and SMS API"], ["runware", "Runware", "AI API images"], ["gogetssl", "GoGetSSL", "paid SSL certificates"]];
  const money = (b: B) => (b.currency === "NGN" ? "₦" : "$") + Number(b.amount).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <Card title="Supplier balances" note="Money we keep with each supplier. When one reaches zero, that service stops for customers — top up before it does. You also get a Telegram alert when any of them runs low (Telnyx under $5, Termii under ₦2,000, GoGetSSL under $10, Runware under $5), and again when it's nearly empty.">
      <div className="grid g200">
        {rows.map(([k, name, what]) => { const b = data[k]; return (
          <div key={k} className="card">
            <div className="label">{name}</div>
            <div className="mono" style={{ fontSize: 24, fontWeight: 700, margin: "8px 0 4px", color: !b.configured ? C.dim : b.low ? C.bad : C.ok }}>{!b.configured ? "not connected" : b.amount === undefined ? "unknown" : money(b)}</div>
            <div className="note">{what}{b.low ? " · LOW — top up" : ""}{b.error ? ` · couldn't read now${b.checkedAt ? ` (last seen ${ago(b.checkedAt)})` : ""}` : ""}</div>
            {b.configured && <a className="btn sm" style={{ marginTop: 8 }} href={b.topUp} target="_blank" rel="noreferrer">Top up</a>}
          </div>
        ); })}
      </div>
    </Card>
  );
}
