import Link from "next/link";

export const metadata = {
  title: "Developer API docs: domains, AI images, website checks",
  description: "REST APIs paid in naira from a wallet: register domains, make AI images from a prompt, and check websites for downtime, SSL and SEO problems.",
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
  ["GET", "/sms/senders", "Your approved sender names."],
  ["POST", "/sms/quote", "What an SMS will cost before sending. Body: { \"to\", \"message\" }."],
  ["POST", "/sms", "Send an SMS, paid from your wallet. Body: { \"to\": [ … ], \"from\", \"message\" }. Needs an Idempotency-Key header."],
  ["GET", "/sms/{id}", "One SMS send: delivered, failed, refunded."],
  ["GET", "/checks/prices", "The price of a full and a quick website check, in kobo."],
  ["POST", "/checks", "Check a website now. Body: { \"domain\", \"type\": \"full\" | \"quick\" }."],
  ["POST", "/otp", "Send a one-time code by SMS or WhatsApp. Body: { \"to\", \"channel\"?, \"brand\"?, \"length\"?, \"expiresIn\"? }."],
  ["POST", "/otp/verify", "Check a code. Body: { \"id\", \"code\" } → { \"valid\": true | false }. Free."],
  ["GET", "/otp/prices", "Price of a code by SMS and by WhatsApp, in kobo."],
  ["POST", "/whatsapp", "Send a WhatsApp message. Body: { \"to\", \"from\", \"message\" }. Needs an Idempotency-Key header."],
  ["GET", "/whatsapp/{id}", "One WhatsApp message: sent or failed."],
  ["GET", "/ai/models", "AI models you can use, their sizes and prices in kobo, and your daily limit."],
  ["POST", "/ai/images", "Make 1–4 pictures from a prompt. Body: { \"prompt\", \"width\"?, \"height\"?, \"count\"?, \"format\"?, \"seed\"? }. Idempotency-Key recommended."],
  ["GET", "/ai/images/{id}", "One image request: its status and picture links."],
  ["GET", "/ai/voices", "AI voices and languages you can use, and the price per 1,000 characters in kobo."],
  ["POST", "/ai/speech", "Read text aloud. Body: { \"text\", \"voice\"?, \"language\"?, \"accent\"?, \"style\"? }. Answers with the audio itself (audio/wav)."],
  ["GET", "/ai/speech/{id}", "One voice request: what was made and charged (the audio isn't kept)."],
  ["POST", "/sandbox/reset", "Test keys only: clear test domains and restore the ₦1,000,000 test balance."],
];

export default function ApiDocs() {
  return (
    <div className="wrap section stack" style={{ gap: 18, maxWidth: 900 }}>
      <span className="tag gold" style={{ alignSelf: "flex-start" }}>Developers</span>
      <h1 style={{ fontSize: 36 }}>Developer API</h1>
      <p className="soft" style={{ fontSize: 17 }}>Register domains, manage DNS and check websites from your own app. SMS, one-time codes, WhatsApp messages and AI images are coming soon. Pay per use from a naira wallet — no monthly fee, no dollar card. One key works for everything.</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><a className="tag" href="#domains">Domains & DNS</a><a className="tag" href="#sms">SMS</a><a className="tag" href="#otp">OTP codes</a><a className="tag" href="#whatsapp">WhatsApp</a><a className="tag" href="#checks">Website checks</a><a className="tag" href="#ai">AI images</a><a className="tag" href="#sandbox">Sandbox</a></div>

      <h2 style={{ fontSize: 22 }}>1. Get a key</h2>
      <ol>
        <li><Link href="/register?next=/account/developer">Create an account</Link> and confirm your email.</li>
        <li>Add your registrant contact under <b>Domains</b> (registries require a real name, address and phone).</li>
        <li>Open <Link href="/account/developer">Account → Developer</Link>, top up your wallet and create an API key. The key is shown once — keep it on your server, never in browser code.</li>
      </ol>

      <h2 id="domains" style={{ fontSize: 22 }}>2. Domains & DNS</h2>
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

      <h2 id="sms" style={{ fontSize: 22 }}>3. SMS (coming soon)</h2>
      <p>Send to any Nigerian number (<code>0803…</code> or <code>234803…</code>), up to 10,000 per request. Each 160 characters is one page; you pay per page per number before sending, and numbers the network refuses are refunded to your wallet. Use a sender name approved in <Link href="/account/sms">Account → Bulk SMS</Link> (<code>GET /sms/senders</code> lists them).</p>
      <Code>{`curl -X POST ${BASE}/sms \\
  -H "Authorization: Bearer $ROYALMAN_KEY" \\
  -H "Idempotency-Key: otp-2026-0001" \\
  -H "Content-Type: application/json" \\
  -d '{"to": ["08031234567"], "from": "MyShop", "message": "Your code is 482913"}'

{ "id": "8f0c…", "status": "sent", "recipients": 1, "sent": 1, "failed": 0,
  "pages": 1, "cost": 500, "refunded": 0, "invalid": [], "wallet": { "balance": 2499500 } }`}</Code>
      <p className="small muted">Ask <code>POST /sms/quote</code> first to see the cost. The same Idempotency-Key never sends twice. Nigerian networks don&apos;t deliver bulk SMS between 8pm and 8am: a send to more than one number in those hours comes back <code>"status": "scheduled"</code> with <code>sendAt</code> (8am), is charged only when it goes, and can be cancelled with <code>POST /sms/{"{id}"}/cancel</code>. A message to a single number (e.g. a login code) always goes at once.</p>

      <h2 id="checks" style={{ fontSize: 22 }}>4. Website checks</h2>
      <p>Check any website the way our AI Website Doctor does, and get the answer as data: is it online and how fast, the SSL certificate and its expiry, security headers, SEO basics, broken links, missing files, mixed content and how heavy the page is on 3G. A <b>quick</b> check is only online + SSL — cheap enough to run every few minutes. Pay per check; a check that can’t run at all isn’t charged.</p>
      <Code>{`curl -X POST ${BASE}/checks \\
  -H "Authorization: Bearer $ROYALMAN_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"domain": "clientsite.com.ng", "type": "full"}'

{ "domain": "clientsite.com.ng", "type": "full", "status": "up", "health": 72, "responseMs": 640,
  "ssl": { "validTo": "2027-01-04T…", "daysLeft": 33, "issuer": "Let's Encrypt", "error": null },
  "weight": { "bytes": 2450000, "seconds3g": 8.2, … },
  "issues": [{ "code": "missing_security_headers", "severity": "medium", "title": "…", "advice": "…" }],
  "cost": 5000, "wallet": { "balance": 2445000 } }`}</Code>
      <p className="small muted">Good for agencies: check every client’s website each morning and send them a report. Prices: <code>GET /checks/prices</code>.</p>

      <h2 id="otp" style={{ fontSize: 22 }}>5. OTP codes (phone verification) (coming soon)</h2>
      <p>Verify a user&apos;s phone in two calls — no sender name to register, no code storage on your side. We make the code, send it by SMS (or WhatsApp), keep only a scrambled copy, and tell you if what the user typed is right. A code works once, expires (10 minutes by default), and locks after 5 wrong tries. At most 5 codes an hour go to one number. You pay per code sent; a code that can&apos;t be sent isn&apos;t charged, and checking is free.</p>
      <Code>{`curl -X POST ${BASE}/otp \\
  -H "Authorization: Bearer $ROYALMAN_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"to": "08031234567", "brand": "Shoply"}'

{ "id": "5b1c…", "to": "08031234567", "channel": "sms", "expiresAt": "…", "cost": 1200 }
// The user gets: "Shoply: Your verification code is 482913. It expires in 10 minutes."

curl -X POST ${BASE}/otp/verify \\
  -H "Authorization: Bearer $ROYALMAN_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"id": "5b1c…", "code": "482913"}'

{ "valid": true, "to": "08031234567" }   // or { "valid": false, "reason": "wrong code", "attemptsLeft": 4 }`}</Code>
      <p className="small muted">Options: <code>channel</code> <code>&quot;sms&quot;</code> (Nigerian numbers) or <code>&quot;whatsapp&quot;</code> (any country — send the number with its country code), <code>length</code> 4–8 digits, <code>expiresIn</code> 1–30 minutes. With a test key nothing is sent and the answer includes the <code>code</code>, so you can test both calls.</p>

      <h2 id="whatsapp" style={{ fontSize: 22 }}>6. WhatsApp messages (coming soon)</h2>
      <p>Send order updates, reminders and alerts to your customers on WhatsApp. Messages go through our verified WhatsApp Business number in a standard layout: <b>your business name</b> and <b>your message</b>. Paid per message; a message WhatsApp refuses isn&apos;t charged. Up to 1,000 messages a day per account (ask support for more).</p>
      <Code>{`curl -X POST ${BASE}/whatsapp \\
  -H "Authorization: Bearer $ROYALMAN_KEY" \\
  -H "Idempotency-Key: order-42-shipped" \\
  -H "Content-Type: application/json" \\
  -d '{"to": "2348031234567", "from": "Shoply", "message": "Your order #42 has shipped. Track it at shoply.ng/t/42"}'

{ "id": "9e2f…", "to": "08031234567", "status": "sent", "cost": 2500, "wallet": { "balance": 2442500 } }`}</Code>
      <p className="small muted">Send only to people who agreed to hear from you — WhatsApp blocks numbers that get reported as spam. No marketing blasts.</p>

      <h2 id="ai" style={{ fontSize: 22 }}>7. AI images (coming soon)</h2>
      <p>Make pictures from a text prompt in your own app, with <b>FLUX.1 [schnell]</b> (Black Forest Labs). Paid per image from your naira wallet, no dollar card. A picture that isn&apos;t made, or a prompt the safety check refuses, isn&apos;t charged. Send an <code>Idempotency-Key</code> so a retried request isn&apos;t charged twice.</p>
      <Code>{`curl -X POST ${BASE}/ai/images \\
  -H "Authorization: Bearer $ROYALMAN_KEY" \\
  -H "Idempotency-Key: banner-2026-0001" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt": "a modern solar-powered shop in Lagos at sunset, photo", "width": 1024, "height": 768, "count": 2}'

{ "id": "5c1d…", "status": "done", "model": "flux-schnell", "width": 1024, "height": 768,
  "images": [{ "url": "https://…/1.webp" }, { "url": "https://…/2.webp" }], "cost": 3000,
  "note": "Image links work for 7 days: save the files you want to keep.", "wallet": { "balance": 2447000 } }`}</Code>
      <p className="small muted">Options: <code>model</code> (<code>&quot;flux-schnell&quot;</code>), <code>width</code> and <code>height</code> 128–2048 in steps of 64 (default 1024), <code>count</code> 1–4, <code>format</code> <code>&quot;webp&quot;</code>, <code>&quot;png&quot;</code> or <code>&quot;jpg&quot;</code>, <code>seed</code> to repeat a picture. Prices and limits: <code>GET /ai/models</code>. Pictures over 1 megapixel cost more. Each account has a daily spending limit (ask support to raise it). Test keys get a sample picture and nothing is charged.</p>

      <h2 id="voice" style={{ fontSize: 22 }}>AI voices (coming soon)</h2>
      <p>Send text, get a voice-over. The answer is the audio file itself (WAV); the request id, cost (kobo), length in seconds and your new balance are in the <code>X-Royalman-Id</code>, <code>X-Royalman-Cost</code>, <code>X-Royalman-Seconds</code> and <code>X-Royalman-Balance</code> headers. Errors are JSON as usual.</p>
      <Code>{`curl -X POST ${BASE}/ai/speech \\
  -H "Authorization: Bearer rc_live_…" \\
  -H "Content-Type: application/json" \\
  -d '{"text": "Welcome to Mama Put Kitchen. Press 1 to order.", "voice": "warm-woman", "language": "en"}' \\
  -o welcome.wav`}</Code>
      <p className="small muted">Options: <code>voice</code> (see <code>GET /ai/voices</code>, default <code>&quot;deep-man&quot;</code>), <code>language</code> <code>&quot;en&quot;</code>, <code>&quot;pcm&quot;</code> (Pidgin), <code>&quot;yo&quot;</code>, <code>&quot;ig&quot;</code> or <code>&quot;ha&quot;</code>, <code>accent</code> <code>&quot;nigerian&quot;</code> (default) or <code>&quot;neutral&quot;</code>, <code>style</code> up to 80 characters (e.g. <code>&quot;excited, like a radio advert&quot;</code>). Up to 2,000 characters a request. Priced per 1,000 characters, with a small minimum; voices that can't be made are refunded. Voices count towards the same AI spending limits as images and videos. Test keys get half a second of silence and nothing is charged.</p>

      <h2 id="sandbox" style={{ fontSize: 22 }}>Sandbox (test mode)</h2>
      <p>Create a <b>test key</b> (<code>rc_test_…</code>) in Account → Developer and use it exactly like a live key — same URLs, same answers. Nothing is real: no domain is registered, no money moves, and you start with a <b>₦1,000,000 test balance</b>.</p>
      <ul>
        <li>Any name containing <code>taken</code> (e.g. <code>mytakenshop.com</code>) is unavailable; everything else is free — so you can test both paths.</li>
        <li>Test domains are active immediately and appear in <code>GET /domains</code> for your test keys only; live keys never see them.</li>
        <li>SMS from a test key is not delivered to any phone — use <code>"from": "TestSender"</code>. Website checks from a test key are real checks paid from the test balance.</li>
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
