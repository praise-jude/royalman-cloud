import Link from "next/link";
import { Info } from "@/components/info";
import { serverGet } from "@/lib/server-api";

// The Royalman AI API's sales page. Prices come live from /api/public/ai-api (set in admin), so they're never out of date.
export const revalidate = 300;
const BASE = "https://royalmancloud.com";

export const metadata = {
  title: { absolute: "AI image generation API in Nigeria, paid in naira · Royalman" },
  description: "Make AI images from a text prompt in your app with one API call. FLUX.1 model, pay per image from a naira wallet, no dollar card. Free test key.",
  keywords: ["AI image API Nigeria", "image generation API", "text to image API", "FLUX API", "AI API paid in naira", "AI API without dollar card", "stable diffusion API Nigeria", "AI image generator API Africa"],
  alternates: { canonical: `${BASE}/ai-api` },
  openGraph: { title: "Royalman AI API: AI images for your app, paid in naira", description: "One API call makes 1 to 4 pictures from a prompt. Pay per image from your naira wallet. Free test key.", url: `${BASE}/ai-api`, type: "website", images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Royalman AI API" }] },
  twitter: { card: "summary_large_image", title: "AI image API paid in naira", description: "Text-to-image for your app, pay per image, no dollar card.", images: ["/og-image.png"] },
};

type Pub = { open: boolean; price: number; priceLarge: number; dailyLimit: number; models: { id: string; name: string; by: string }[]; formats: string[]; maxImages: number; video?: { open: boolean; perSecond: number }; voice?: { open: boolean; per1000Characters: number; minimum: number } };
const naira = (k: number) => `₦${(k / 100).toLocaleString("en-NG")}`;

const FAQ = (p: Pub): [string, string][] => [
  ["Is there an AI image API I can pay for in naira?", `Yes. The Royalman AI API makes pictures from a text prompt and is paid per image from your Royalman Cloud wallet, topped up by card, bank transfer or USSD. No dollar card and no monthly fee. A picture costs ${naira(p.price)} (${naira(p.priceLarge)} above 1 megapixel).`],
  ["Which AI model does it use?", `${p.models.map((m) => `${m.name} by ${m.by}`).join(", ")}: fast, sharp pictures, allowed for commercial use, so you can use the images in your products and adverts.`],
  ["How do I start?", "Create a free Royalman Cloud account, open My account → Developer and make a test key (rc_test_…). Test keys answer like the real API with a sample picture and cost nothing. When you're ready, top up your wallet and use a live key."],
  ["What if a picture isn't made?", "You aren't charged for it. If the service is down, a picture fails, or the safety check refuses a prompt, the money goes straight back to your wallet."],
  ["Can someone empty my wallet with my key?", `Each account has a daily spending limit (${naira(p.dailyLimit)} to start). In My account → Developer you can set your own lower daily and monthly limits (we email you at 80%, and requests stop at the limit, so nothing more is charged), check spending with GET /api/v1/ai/usage, and revoke a key at any time. Keep keys on your server, never in an app or website people can download.`],
  ["How long do the image links work?", "7 days. Save the files you want to keep to your own storage."],
];

export default async function Page() {
  const p: Pub = (await serverGet<Pub>("/api/public/ai-api")) ?? { open: false, price: 1500, priceLarge: 3000, dailyLimit: 2_000_000, models: [{ id: "flux-schnell", name: "FLUX.1 [schnell]", by: "Black Forest Labs" }], formats: ["jpg", "png", "webp"], maxImages: 4 };
  const faq = FAQ(p);
  const LD = [
    { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
    { "@context": "https://schema.org", "@type": "WebAPI", name: "Royalman AI API", description: "Text-to-image API: 1 to 4 AI pictures from a prompt per call, paid per image in naira.", documentation: `${BASE}/developers/api#ai`, url: `${BASE}/ai-api`,
      provider: { "@type": "Organization", name: "Royalman Cloud", url: BASE }, offers: { "@type": "Offer", price: String(p.price / 100), priceCurrency: "NGN", description: "Per image up to 1 megapixel" } },
  ];
  return (
    <Info title="AI image API" badge={p.open ? "Paid in naira" : "Coming soon · test it free"} lead="Add AI pictures to your app with one API call. Send a prompt, get 1 to 4 images back. Pay per image from a naira wallet, no dollar card, no monthly fee.">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(LD).replace(/</g, "\\u003c") }} />
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Link className="btn primary" href="/register?next=%2Faccount%2Fdeveloper">Get a free test key</Link>
        <Link className="btn" href="/developers/api#ai">Read the docs</Link>
      </div>
      {!p.open && <p className="small muted">Live images open soon. You can build and test against the sandbox today: same requests, same answers, nothing charged.</p>}
      <h2>Price</h2>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))" }}>
        <div className="card stack" style={{ gap: 4 }}><b>Up to 1 megapixel</b><span style={{ fontSize: 24, fontWeight: 700 }}>{naira(p.price)}</span><span className="small muted">per image, e.g. 1024×1024 or 1024×768</span></div>
        <div className="card stack" style={{ gap: 4 }}><b>Larger, up to 2048×2048</b><span style={{ fontSize: 24, fontWeight: 700 }}>{naira(p.priceLarge)}</span><span className="small muted">per image</span></div>
      </div>
      <p className="small muted">Pictures that aren&apos;t made are refunded. Daily limit per account: {naira(p.dailyLimit)}, and support can raise it. Set your own lower daily and monthly limits in My account → Developer.</p>
      <h2>One call</h2>
      <pre style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 10, padding: 14, overflowX: "auto", fontSize: 13, lineHeight: 1.5 }}><code>{`curl -X POST https://royalmancloud.com/api/v1/ai/images \\
  -H "Authorization: Bearer $ROYALMAN_KEY" \\
  -H "Idempotency-Key: banner-0001" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt": "a bright fashion boutique in Lekki, product photo", "count": 2}'`}</code></pre>
      {p.video?.open && <>
        <h2>AI video</h2>
        <p>Send a prompt and get a finished video: 5 to 60 seconds, with scenes, captions and a voice-over (English, Pidgin, Yoruba, Igbo or Hausa), in 9:16 for TikTok, Reels and Shorts, 16:9 for YouTube, or 1:1. <b>{naira(p.video.perSecond)} a second</b> at 480p, twice that at 720p, from the same wallet and spending limits. Scenes that can&apos;t be filmed are refunded.</p>
        <pre style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 10, padding: 14, overflowX: "auto", fontSize: 13, lineHeight: 1.5 }}><code>{`curl -X POST https://royalmancloud.com/api/v1/ai/videos \\
  -H "Authorization: Bearer $ROYALMAN_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"prompt": "a 15 second advert for a small bakery in Abuja", "seconds": 15, "ratio": "9:16"}'
# then GET /api/v1/ai/videos/{id} until "status" is "done", and download "url" with the same key`}</code></pre>
      </>}
      {p.voice?.open && <>
        <h2>AI voice</h2>
        <p>Send text and get a natural voice-over back as a WAV file: 10 voices with a Nigerian accent, in English, Pidgin, Yoruba, Igbo or Hausa. For adverts, IVR phone menus, audiobooks, lessons and apps. <b>{naira(p.voice.per1000Characters)} per 1,000 characters</b> (at least {naira(p.voice.minimum)} a request), paid from the same wallet. No API key needed to try it: open <Link href="/account/voice">My account → AI voice</Link>.</p>
        <pre style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 10, padding: 14, overflowX: "auto", fontSize: 13, lineHeight: 1.5 }}><code>{`curl -X POST https://royalmancloud.com/api/v1/ai/speech \\
  -H "Authorization: Bearer $ROYALMAN_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"text": "Welcome to Mama Put Kitchen. Press 1 to order.", "voice": "warm-woman", "language": "en"}' \\
  -o welcome.wav
# GET /api/v1/ai/voices lists the voices and languages`}</code></pre>
      </>}
      <h2>What you can build</h2>
      <ul>
        <li>Product photos and banners for online shops and Jumia or Instagram listings.</li>
        <li>Pictures for blog posts, flyers and social media posts, made inside your own tool.</li>
        <li>Avatars, backgrounds and game art.</li>
        <li>AI features in apps for your own customers, billed in naira.</li>
      </ul>
      <h2>Questions people ask</h2>
      {faq.map(([q, a]) => (<div key={q}><h3 style={{ fontSize: 17, marginBottom: 4 }}>{q}</h3><p style={{ marginTop: 0 }}>{a}</p></div>))}
      <p><Link className="btn primary" href="/register?next=%2Faccount%2Fdeveloper">Start free</Link> <Link className="btn" href="/developers">All developer APIs</Link></p>
    </Info>
  );
}
