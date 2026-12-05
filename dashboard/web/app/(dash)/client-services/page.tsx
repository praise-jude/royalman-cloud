"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/api";
import { C, Card, Loading, Rules, Tabs, Toggle, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";
import { MessageCustomer } from "@/components/message-customer";

// Done-for-you services sold on the shop's /services page. A paid order lands here as "New"; the team does the work
// by hand and moves it along. Changing the status emails the customer with the note written for them.
type Req = { id: string; customer_id: string; package_id: string; package: string; billing: string; status: string; domain_name: string | null; details: { business?: string; whatsapp?: string; notes?: string; cac?: string; address?: string; csr?: string }; customer_note: string | null; internal_note: string | null;
  customer_name: string; customer_email: string; customer_phone: string | null; order_number: string | null; amount: number | null; renews_at: string | null; created_at: string; updated_at: string };
type Pkg = { id: string; name: string; tagline: string; description: string; features: string[]; price: number; billing: "once" | "monthly" | "yearly"; needs_domain: boolean; delivery_days: number; active: boolean; sort: number };
type Partner = { name: string; url: string; note: string };
type Data = { requests: Req[]; packages: Pkg[]; renewals: { id: string; package: string; domain_name: string | null; renews_at: string; customer_name: string; customer_email: string }[]; partners: Partner[] };

const STATUS: Record<string, [string, string]> = {
  new: ["New", C.warn], in_progress: ["In progress", C.gold], waiting_customer: ["Waiting for customer", C.dim], done: ["Done", C.ok], cancelled: ["Cancelled", C.dim],
};
// How to deliver each package, step by step, with free tools. Shown on each job and under Packages.
const EMAIL_STEPS = [
  "WhatsApp the customer: which mailboxes they want (info@, sales@, their name@) and who will use each one. Max 5 on the free plan.",
  "Go to zoho.com/mail → Pricing → Forever Free plan and sign up with the customer's domain. Use the customer's own email/phone as the account owner so they own it; add yourself as admin. (If they only want mail forwarded to their Gmail, use Cloudflare Email Routing instead — free, unlimited addresses.)",
  "Verify the domain: Zoho shows a TXT record. Add it in the domain's DNS — for domains bought from us that's Dynadot → My Domains → the domain → DNS Settings; otherwise the customer's registrar or Cloudflare.",
  "Add the mail records Zoho lists: MX mx.zoho.com (10), mx2.zoho.com (20), mx3.zoho.com (50); SPF TXT  v=spf1 include:zohomail.com ~all ; the DKIM TXT Zoho generates; DMARC TXT on _dmarc:  v=DMARC1; p=none",
  "Create the mailboxes with temporary passwords (they change them on first login).",
  "Install the Zoho Mail app on the customer's phone (or show mail.zoho.com). Send a test to a Gmail address and reply back — check it isn't in spam.",
  "Mark Done. In the customer message write: how to sign in (mail.zoho.com / the app) and the mailbox names. Send passwords on WhatsApp, not in the message.",
];
const SITE_STEPS = [
  "Collect on WhatsApp: logo, 5–10 photos, services and prices, address, opening hours, WhatsApp number, preferred colours. Set the job to Waiting for customer until you have them.",
  "Build the one page: top banner with name and a WhatsApp button (link https://wa.me/234XXXXXXXXXX — the number without the first 0), services & prices, photos, about, Google Map, contact. Ask Claude in VS Code to build it as a simple static site from the customer's details.",
  "Host it free on Cloudflare Pages: dash.cloudflare.com (one Royalman clients account) → Workers & Pages → Create → Pages → Upload assets → upload the site folder.",
  "Connect the domain: the Pages project → Custom domains → add the customer's domain and www, then add the CNAME record it shows in the domain's DNS. HTTPS turns on by itself.",
  "Send the preview link with Message customer. Up to 2 rounds of changes are included.",
  "Mark Done with the live link in the customer message, and offer the Yearly care plan for future edits.",
];
const GOOGLE_STEPS = [
  "Collect: exact business name, address (or the area they serve), phone, business category, opening hours, 5+ photos, website link.",
  "The customer must own the profile: on a call or screen-share, they sign in with their own Google account at business.google.com and create/claim the business, then add you as a Manager. Never keep their Google password.",
  "Fill in everything: category, hours, services, description, website or WhatsApp link, photos (shop front, inside, products).",
  "Verification: Google picks the method (video of the shop, phone/SMS, or postcard). Guide the customer through it and set the job to Waiting for customer while it's pending.",
  "Once it shows on Google Maps, mark Done. In the message give them their review link (profile → Ask for reviews) to share with happy customers.",
];
// Paid SSL: bought from the certificate supplier (reseller account) and delivered to the customer.
const SSL_STEPS = [
  "In your certificate supplier account (e.g. GoGetSSL), order the matching product for the domain: DV = PositiveSSL, Wildcard = PositiveSSL Wildcard, OV = Sectigo OV, EV = Sectigo EV.",
  "CSR: if the customer pasted one, use it. If not, create the key and CSR for them (the supplier's CSR generator, or `openssl req -new -newkey rsa:2048 -nodes -keyout domain.key -out domain.csr`) and keep the private key safe until you deliver it.",
  "Domain validation: choose DNS (a CNAME/TXT record) or email (admin@ / webmaster@ the domain). If the domain uses our DNS, add the record yourself; otherwise send the record to the customer. Set the job to Waiting for customer while it's pending.",
  "OV / EV: the certificate authority checks the company. Send them the registered name, CAC number and address shown above; ask the customer for the CAC certificate if requested, and help them through the verification call (EV).",
  "When the certificate is issued, send the certificate files (and the private key if you generated it) to the customer securely — by email to the account owner, never in a public chat — and offer to install it.",
  "Mark Done. The renewal date is set one year ahead; renew at the supplier when the customer pays the renewal.",
];
const GUIDES: Record<string, string[]> = {
  "ssl-dv": SSL_STEPS, "ssl-wildcard": SSL_STEPS, "ssl-ov": SSL_STEPS, "ssl-ev": SSL_STEPS,
  "business-email": EMAIL_STEPS,
  "website-starter": SITE_STEPS,
  "google-business": GOOGLE_STEPS,
  "online-starter": [
    "Do it in this order so each part can link to the next: 1) business email, 2) website, 3) Google Maps listing, 4) WhatsApp link + QR code.",
    ...EMAIL_STEPS.slice(0, 6).map((x) => `Email — ${x}`),
    ...SITE_STEPS.slice(0, 5).map((x) => `Website — ${x}`),
    ...GOOGLE_STEPS.slice(0, 4).map((x) => `Google — ${x}`),
    "WhatsApp link: https://wa.me/234XXXXXXXXXX (their number without the first 0). Make a QR code of it for free (e.g. in Canva → QR code) and send them a print-ready image for the shop counter.",
    "Mark Done when all four are working. In the message list everything: website link, mailbox names, Maps link, WhatsApp link — and offer the Yearly care plan.",
  ],
  "care-plan": [
    "Onboarding: note the customer's domain expiry date, their email setup and website in Team notes. Then mark the job Done — the plan stays active until its renewal date (shown on the job).",
    "Edits: the customer sends requests on WhatsApp or replies to your messages. Do each within 2 working days; keep a count in Team notes (up to 12 a year).",
    "Email or DNS problems: fix them from the same Zoho / Cloudflare / Dynadot accounts you used for setup.",
    "30 days before renewal the plan appears under “Care plans renewing” on this page. Use Message customer to remind them — they pay with the Renew button in My account → Services.",
  ],
};
function Guide({ id, open = false }: { id: string; open?: boolean }) {
  const steps = GUIDES[id];
  if (!steps) return null;
  return (
    <details open={open} style={{ marginTop: 10 }}>
      <summary className="small" style={{ cursor: "pointer", color: C.gold, fontWeight: 600 }}>How to deliver this — step by step</summary>
      <ol className="small" style={{ margin: "8px 0 0", paddingLeft: 20, lineHeight: 1.6, color: "rgba(236,237,239,.8)" }}>{steps.map((x) => <li key={x} style={{ marginBottom: 4 }}>{x}</li>)}</ol>
    </details>
  );
}

const naira = (kobo?: number | null) => (kobo === null || kobo === undefined ? "—" : "₦" + (kobo / 100).toLocaleString("en-NG"));
const waLink = (n?: string) => (n ? `https://wa.me/${n.replace(/\D/g, "").replace(/^0/, "234")}` : null);

function Request({ r, mayEdit, onSaved }: { r: Req; mayEdit: boolean; onSaved: () => void }) {
  const { run } = useActions();
  const [status, setStatus] = useState(r.status);
  const [note, setNote] = useState(r.customer_note ?? "");
  const [internal, setInternal] = useState(r.internal_note ?? "");
  const [busy, setBusy] = useState(false);
  const [label, color] = STATUS[r.status] ?? [r.status, C.dim];
  const wa = waLink(r.details.whatsapp);
  const dirty = status !== r.status || note !== (r.customer_note ?? "") || internal !== (r.internal_note ?? "");
  const save = async () => {
    setBusy(true);
    const ok = await run(() => api("PATCH", `/api/client-services/${r.id}`, { status, customerNote: note.trim() || null, internalNote: internal.trim() || null }),
      status !== r.status && ["in_progress", "waiting_customer", "done"].includes(status) ? "Saved — the customer was emailed" : "Saved");
    setBusy(false);
    if (ok) onSaved();
  };
  return (
    <Card title={<span>{r.package}{r.domain_name ? <span className="note" style={{ display: "inline" }}> · {r.domain_name}</span> : null}</span>}
      note={`${r.customer_name} · ${r.customer_email}${r.order_number ? ` · ${r.order_number}` : ""} · ${naira(r.amount)} · ordered ${ago(r.created_at)}`}
      action={<span className="small" style={{ color, fontWeight: 600 }}>{label}</span>}>
      <div className="small" style={{ lineHeight: 1.6 }}>
        <div><b>Business:</b> {r.details.business ?? "—"}</div>
        <div><b>WhatsApp:</b> {r.details.whatsapp ?? "—"} {wa && <a href={wa} target="_blank" rel="noopener noreferrer" style={{ color: C.gold }}>Open chat ↗</a>}</div>
        {r.details.cac && <div><b>CAC number:</b> {r.details.cac}</div>}
        {r.details.address && <div style={{ whiteSpace: "pre-wrap" }}><b>Registered address:</b> {r.details.address}</div>}
        {r.details.csr && <details><summary style={{ cursor: "pointer" }}><b>CSR provided</b> (show)</summary><pre style={{ whiteSpace: "pre-wrap", fontSize: 11, margin: "6px 0" }}>{r.details.csr}</pre></details>}
        {r.details.notes && <div style={{ whiteSpace: "pre-wrap" }}><b>They want:</b> {r.details.notes}</div>}
        {r.renews_at && <div><b>Renews:</b> {new Date(r.renews_at).toDateString()}</div>}
      </div>
      {mayEdit ? (
        <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" style={{ maxWidth: 260 }}>
            {Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="Message for the customer (shown in their account and in the email), e.g. login details or what you need from them"
            style={{ height: "auto", padding: "8px 12px", fontFamily: "inherit" }} />
          <textarea className="input" rows={2} value={internal} onChange={(e) => setInternal(e.target.value)} maxLength={4000} placeholder="Private team notes (never shown to the customer)"
            style={{ height: "auto", padding: "8px 12px", fontFamily: "inherit" }} />
          <div><button className="btn sm primary" disabled={busy || !dirty} onClick={save}>Save</button></div>
        </div>
      ) : r.internal_note && <div className="note">Team notes: {r.internal_note}</div>}
      {mayEdit && <div style={{ marginTop: 10 }}><MessageCustomer customerId={r.customer_id} name={r.customer_name} defaultSubject={`${r.package}${r.domain_name ? ` · ${r.domain_name}` : ""}`} /></div>}
      <Guide id={r.package_id} />
    </Card>
  );
}

function PackageRow({ p, mayEdit, onSaved }: { p: Pkg; mayEdit: boolean; onSaved: () => void }) {
  const { run } = useActions();
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ ...p, naira: String(p.price / 100), featuresText: p.features.join("\n") });
  const put = (body: Pkg, done: string) => run(() => api("PUT", `/api/client-services/packages/${p.id}`, body), done).then((r) => { if (r) { onSaved(); setEdit(false); } });
  const body = (): Pkg => ({ id: p.id, name: f.name, tagline: f.tagline, description: f.description, features: f.featuresText.split("\n").map((x) => x.trim()).filter(Boolean),
    price: Math.round(Number(f.naira) * 100), billing: f.billing, needs_domain: f.needs_domain, delivery_days: Number(f.delivery_days), active: f.active, sort: Number(f.sort) });
  const input = { height: "auto", padding: "8px 12px", fontFamily: "inherit" } as const;
  return (
    <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 220px", minWidth: 0 }}><b>{p.name}</b><div className="note">{p.tagline}</div></div>
        <span style={{ fontWeight: 700 }}>{naira(p.price)}<span className="note" style={{ display: "inline" }}> {p.billing === "yearly" ? "/ year" : p.billing === "monthly" ? "/ month" : "one-off"}</span></span>
        <span className="small" style={{ color: p.active ? C.ok : C.dim }}>{p.active ? "On the site" : "Hidden"}</span>
        {mayEdit && <Toggle on={p.active} label={`Show ${p.name} on the site`} onClick={() => put({ ...p, active: !p.active }, p.active ? "Hidden from the site" : "Now on the site")} />}
        {mayEdit && <button className="btn sm" onClick={() => setEdit(!edit)}>{edit ? "Cancel" : "Edit"}</button>}
      </div>
      <Guide id={p.id} />
      {edit && (
        <div style={{ display: "grid", gap: 8, marginTop: 10, maxWidth: 640 }}>
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Name" />
          <input className="input" value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} aria-label="Tagline" placeholder="Tagline" />
          <textarea className="input" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} aria-label="Description" style={input} />
          <textarea className="input" rows={5} value={f.featuresText} onChange={(e) => setF({ ...f, featuresText: e.target.value })} aria-label="Features, one per line" style={input} />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <label className="small">Price ₦ <input className="input" style={{ width: 130 }} inputMode="decimal" value={f.naira} onChange={(e) => setF({ ...f, naira: e.target.value })} /></label>
            <select className="input" style={{ width: 130 }} value={f.billing} onChange={(e) => setF({ ...f, billing: e.target.value as Pkg["billing"] })} aria-label="Billing"><option value="once">One-off</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select>
            <label className="small">Ready in <input className="input" style={{ width: 70 }} inputMode="numeric" value={f.delivery_days} onChange={(e) => setF({ ...f, delivery_days: Number(e.target.value) || 1 })} /> days</label>
            <label className="small"><input type="checkbox" checked={f.needs_domain} onChange={(e) => setF({ ...f, needs_domain: e.target.checked })} /> Needs a domain</label>
          </div>
          <div><button className="btn sm primary" disabled={!(Number(f.naira) > 0)} onClick={() => put(body(), "Package saved")}>Save package</button></div>
        </div>
      )}
    </div>
  );
}

function Partners({ initial, mayEdit, onSaved }: { initial: Partner[]; mayEdit: boolean; onSaved: () => void }) {
  const { run } = useActions();
  const [rows, setRows] = useState<Partner[]>(initial);
  const set = (i: number, k: keyof Partner, v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <Card title="Recommended tools (partner links)" note="Shown at the bottom of the public Services page. Paste your affiliate links here once a partner approves you — https links only.">
      <div style={{ display: "grid", gap: 8 }}>
        {rows.length === 0 && <div className="note">No links yet. Examples: Zoho Mail (free business email), Truehost hosting — use your own affiliate link from each partner.</div>}
        {rows.map((r, i) => (
          <div key={i} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input className="input" style={{ flex: "1 1 140px" }} placeholder="Name" value={r.name} onChange={(e) => set(i, "name", e.target.value)} disabled={!mayEdit} />
            <input className="input" style={{ flex: "2 1 220px" }} placeholder="https://…" value={r.url} onChange={(e) => set(i, "url", e.target.value)} disabled={!mayEdit} />
            <input className="input" style={{ flex: "2 1 200px" }} placeholder="Short note, e.g. Free business email" value={r.note} onChange={(e) => set(i, "note", e.target.value)} disabled={!mayEdit} />
            {mayEdit && <button className="btn sm" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        ))}
        {mayEdit && (
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn sm" disabled={rows.length >= 12} onClick={() => setRows([...rows, { name: "", url: "https://", note: "" }])}>Add link</button>
            <button className="btn sm primary" onClick={async () => { if (await run(() => api("PUT", "/api/client-services/partners", rows), "Links saved")) onSaved(); }}>Save links</button>
          </div>
        )}
      </div>
    </Card>
  );
}

export default function ClientServicesPage() {
  const can = useCan();
  const [tab, setTab] = useState("open");
  const { data, error, reload } = useApi<Data>(`/api/client-services${tab === "closed" ? "?status=closed" : ""}`, { interval: 15000 });
  if (!data) return <Loading error={error} />;
  const mayEdit = can("billing.manage");
  const live = data.packages.filter((p) => p.active).length;
  const fresh = data.requests.filter((r) => r.status === "new").length;

  return (
    <div className="screen" style={{ gap: 14 }}>
      {live === 0 && (
        <div className="card small" style={{ color: C.warn, lineHeight: 1.5 }}>
          No service is on the site yet. Check the suggested prices under Packages, then switch on the ones you want to sell — they appear at royalmancloud.com/services straight away.
        </div>
      )}
      <Tabs tabs={[["open", `Open${fresh && tab === "open" ? ` · ${fresh} new` : ""}`], ["closed", "Done & cancelled"]]} value={tab} onChange={setTab} />
      {data.requests.length === 0 && <Card><div className="small" style={{ color: C.dim }}>{tab === "open" ? "No open requests. Paid service orders appear here (and on Telegram)." : "Nothing finished yet."}</div></Card>}
      {data.requests.map((r) => <Request key={`${r.id}:${r.updated_at}`} r={r} mayEdit={mayEdit} onSaved={reload} />)}

      {data.renewals.length > 0 && (
        <Card flush title="Care plans renewing in the next 30 days" note="Customers see a Renew button in their account; send a WhatsApp reminder too.">
          {data.renewals.map((x) => <div key={x.id} className="trow" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}><span>{x.customer_name} · {x.package}{x.domain_name ? ` · ${x.domain_name}` : ""}<span className="note" style={{ display: "block" }}>{x.customer_email}</span></span><span className="small">{new Date(x.renews_at).toDateString()}</span></div>)}
        </Card>
      )}

      <Card flush title="Packages" note={`${live} of ${data.packages.length} on the site · prices in naira`}>
        {data.packages.map((p) => <PackageRow key={`${p.id}:${p.price}:${p.active}:${p.name}`} p={p} mayEdit={mayEdit} onSaved={reload} />)}
      </Card>
      <Partners key={JSON.stringify(data.partners)} initial={data.partners} mayEdit={mayEdit} onSaved={reload} />

      <Rules title="How client services work" items={[
        "Customers order on royalmancloud.com/services and pay with Korapay. You get the usual Telegram alert for the paid order, and the job appears here as New.",
        "Ask for what you need (logo, photos, prices) with Message customer — it shows under the 🔔 bell in their account and by email — or on WhatsApp. Then set the status: In progress, Waiting for customer and Done each email the customer with your note.",
        "Every job and package has “How to deliver this — step by step”. Follow it so each customer gets the same quality.",
        "Use free tools so the work costs you nothing: Zoho Mail free plan or Cloudflare Email Routing for email, Cloudflare Pages for websites (it allows business sites), Google Business Profile for Maps.",
        "Websites are hosted on Cloudflare Pages, not on this server, so they never slow the shop down.",
        "Cancelled doesn't refund automatically — refund from the Korapay dashboard if you agree one, and say so in the customer message.",
      ]} />
    </div>
  );
}
