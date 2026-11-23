import Link from "next/link";

export const metadata = {
  title: "Domain & DNS API docs",
  description: "REST API to check, register and renew .com, .com.ng, .ng and other domains and set nameservers, paid in naira from a wallet.",
};

const BASE = "https://royalmancloud.com/api/v1";
const Code = ({ children }: { children: string }) => (
  <pre style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 10, padding: 14, overflowX: "auto", fontSize: 13, lineHeight: 1.5 }}><code>{children}</code></pre>
);

const ENDPOINTS: [string, string, string][] = [
  ["GET", "/me", "Your account and wallet balance."],
  ["GET", "/prices", "Prices for every extension on sale (register, renew), in kobo."],
  ["GET", "/domains/check?domain=name.tld", "Is it available, and what it costs."],
  ["POST", "/domains", "Register a domain, paid from your wallet. Body: { \"domain\", \"years\" }. Needs an Idempotency-Key header."],
  ["GET", "/domains", "All domains in your account."],
  ["GET", "/domains/{name}", "One domain: status, expiry, nameservers."],
  ["POST", "/domains/{name}/renew", "Renew from your wallet. Body: { \"years\" }. Needs an Idempotency-Key header."],
  ["PUT", "/domains/{name}/nameservers", "Set 2–4 nameservers. Body: { \"nameservers\": [ … ] }."],
  ["GET", "/wallet", "Balance and the last 50 movements."],
  ["POST", "/sandbox/reset", "Test keys only: clear test domains and restore the ₦1,000,000 test balance."],
];

export default function ApiDocs() {
  return (
    <div className="wrap section stack" style={{ gap: 18, maxWidth: 900 }}>
      <span className="tag gold" style={{ alignSelf: "flex-start" }}>Developers</span>
      <h1 style={{ fontSize: 36 }}>Domain & DNS API</h1>
      <p className="soft" style={{ fontSize: 17 }}>Check, register and renew domains and manage nameservers from your own app. Pay per domain from a naira wallet — no monthly fee, no dollar card.</p>

      <h2 style={{ fontSize: 22 }}>1. Get a key</h2>
      <ol>
        <li><Link href="/register?next=/account/developer">Create an account</Link> and confirm your email.</li>
        <li>Add your registrant contact under <b>Domains</b> (registries require a real name, address and phone).</li>
        <li>Open <Link href="/account/developer">Account → Developer</Link>, top up your wallet and create an API key. The key is shown once — keep it on your server, never in browser code.</li>
      </ol>

      <h2 style={{ fontSize: 22 }}>2. Call the API</h2>
      <p>Base URL <code>{BASE}</code>. Send the key in every request: <code>Authorization: Bearer rc_live_…</code>. Amounts are in <b>kobo</b> (₦1 = 100). Up to 60 requests per minute per key.</p>
      <Code>{`curl ${BASE}/domains/check?domain=mybusiness.com.ng \\
  -H "Authorization: Bearer $ROYALMAN_KEY"

{ "domain": "mybusiness.com.ng", "available": true, "status": "available",
  "price": { "tld": "com.ng", "register": 1590000, "renew": 1590000, "years": [1, 10] } }`}</Code>
      <Code>{`curl -X POST ${BASE}/domains \\
  -H "Authorization: Bearer $ROYALMAN_KEY" \\
  -H "Idempotency-Key: order-2026-0001" \\
  -H "Content-Type: application/json" \\
  -d '{"domain": "mybusiness.com.ng", "years": 1}'

{ "order": "RC-1042", "total": 1590000, "status": "paid",
  "items": [{ "description": "Register mybusiness.com.ng · 1 year", "status": "queued" }],
  "wallet": { "balance": 3410000 } }`}</Code>
      <p className="small muted">The <b>Idempotency-Key</b> makes retries safe: sending the same key again returns the same order and never charges twice. Use a new key for each new purchase.</p>
      <Code>{`// Node.js
const res = await fetch("${BASE}/domains/mybusiness.com.ng", {
  headers: { Authorization: \`Bearer \${process.env.ROYALMAN_KEY}\` },
});
const domain = await res.json(); // { name, status: "active", expiresAt, nameservers }`}</Code>

      <h2 style={{ fontSize: 22 }}>Sandbox (test mode)</h2>
      <p>Create a <b>test key</b> (<code>rc_test_…</code>) in Account → Developer and use it exactly like a live key — same URLs, same answers. Nothing is real: no domain is registered, no money moves, and you start with a <b>₦1,000,000 test balance</b>.</p>
      <ul>
        <li>Any name containing <code>taken</code> (e.g. <code>mytakenshop.com</code>) is unavailable; everything else is free — so you can test both paths.</li>
        <li>Test domains are active immediately and appear in <code>GET /domains</code> for your test keys only; live keys never see them.</li>
        <li><code>POST /sandbox/reset</code> (test keys only) or the Reset button in your account clears test domains and restores the balance.</li>
        <li>Responses carry <code>"sandbox": true</code> and the header <code>x-royalman-mode: test</code>, so your code can tell.</li>
      </ul>
      <p className="small muted">When it works, switch the key in your server’s settings from <code>rc_test_…</code> to <code>rc_live_…</code>. Nothing else changes.</p>

      <h2 style={{ fontSize: 22 }}>Endpoints</h2>
      <table className="t">
        <thead><tr><th>Method</th><th>Path</th><th>What it does</th></tr></thead>
        <tbody>{ENDPOINTS.map(([m, p, d]) => <tr key={m + p}><td><code>{m}</code></td><td><code>{p}</code></td><td className="small">{d}</td></tr>)}</tbody>
      </table>

      <h2 style={{ fontSize: 22 }}>Statuses and errors</h2>
      <ul>
        <li>A new domain is <code>registration_pending</code> until the registry confirms it (usually minutes), then <code>active</code>. Poll <code>GET /domains/{"{name}"}</code>.</li>
        <li>Errors return JSON <code>{"{ \"error\": \"…\" }"}</code> with: <code>400</code> bad request, <code>401</code> missing or revoked key, <code>402</code> not enough in the wallet, <code>404</code> not in your account, <code>409</code> not possible right now, <code>429</code> too many requests, <code>503</code> registrar briefly unavailable.</li>
        <li>If a payment can’t be completed after the wallet was charged, the money goes straight back to the wallet.</li>
      </ul>
      <p className="muted small">Questions? <Link href="/contact">Contact us</Link> or chat on WhatsApp.</p>
    </div>
  );
}
