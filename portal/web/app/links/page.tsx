import Link from "next/link";
import { COMPANY, followLinks } from "@/lib/company";
import { SocialLinks } from "@/components/social";
import "./links.css";

export const metadata = {
  title: "All our links",
  description: "Every product from Royalman Digital Concepts in one place: Royalman Cloud, CodeFix, Vidora, LeadFinder AI, Royal Inventra, Royal-VPN, FraudShield AI, Wealthora Bet, and our community.",
  alternates: { canonical: "https://royalmancloud.com/links" },
};

// One page with every product and every place to follow us: for the Instagram/TikTok bio, the Discord #start-here
// message and the emails. Only our own products (never client sites). Add a new product here when it launches.
type Item = { name: string; what: string; href: string; shown: string; mark: string; color: string; note?: string; also?: [string, string] };

const PRODUCTS: Item[] = [
  { name: "Royalman Cloud", what: "Domain names, web hosting, business email and servers in Lagos, paid in naira.", href: "/", shown: "royalmancloud.com", mark: "RC", color: "var(--c1)" },
  { name: "Websites built for you", what: "Tell us about your business; we design, build and host the site.", href: "/website-builder", shown: "royalmancloud.com/website-builder", mark: "WS", color: "var(--c3)" },
  { name: "CodeFix", what: "An AI coding assistant for VS Code, Chrome and Windows.", href: "/codefix", shown: "royalmancloud.com/codefix", mark: "CF", color: "var(--c5)" },
  { name: "Vidora AI", what: "Video adverts from a sentence: AI scenes, voice-over, music and your logo.", href: "https://vidora.royalmancloud.com", shown: "vidora.royalmancloud.com", mark: "VD", color: "var(--c4)" },
  { name: "LeadFinder AI", what: "Finds businesses that need what you sell, with their contacts.", href: "/leadfinder", shown: "royalmancloud.com/leadfinder", mark: "LF", color: "var(--c2)" },
  { name: "Royalman AI API", what: "AI images for your own app or website, paid in naira.", href: "/ai-api", shown: "royalmancloud.com/ai-api", mark: "AI", color: "var(--c3)" },
  { name: "Royal Inventra", what: "Stock, sales and branches for shops, on the web and on Android.", href: "https://royalinventra.com.ng", shown: "royalinventra.com.ng", mark: "RI", color: "var(--c2)", also: ["https://play.google.com/store/apps/details?id=com.judeewah.royalinventra", "Android app"] },
  { name: "Royal-VPN", what: "A fast, private VPN for Android, made in Nigeria.", href: "/royal-vpn", shown: "royalmancloud.com/royal-vpn", mark: "RV", color: "var(--c5)" },
  { name: "FraudShield AI", what: "Watches payments as they happen and flags fraud.", href: "https://fraudshield.royalmancloud.com", shown: "fraudshield.royalmancloud.com", mark: "FS", color: "var(--c4)" },
  { name: "Wealthora Bet", what: "Sports betting with a naira wallet and fast payouts.", href: "https://wealthorabet.com", shown: "wealthorabet.com", mark: "WB", color: "var(--c1)", note: "18+ only. Bet responsibly." },
];

const FREE: Item[] = [
  { name: "Free website report", what: "See what stops your website being found on Google, in a minute.", href: "/website-report", shown: "royalmancloud.com/website-report", mark: "✓", color: "var(--c3)" },
  { name: "Free SEO scan", what: "A page-by-page check with what to fix first.", href: "/seo-scan", shown: "royalmancloud.com/seo-scan", mark: "✓", color: "var(--c5)" },
];

function Row({ p }: { p: Item }) {
  const outside = !p.href.startsWith("/");
  const body = (
    <>
      <span className="ln-mark" style={{ "--m": p.color } as React.CSSProperties} aria-hidden="true">{p.mark}</span>
      <span className="ln-text">
        <b>{p.name}</b>
        <span className="ln-what">{p.what}</span>
        <span className="ln-url">{p.shown}</span>
        {p.note && <span className="ln-note">{p.note}</span>}
      </span>
    </>
  );
  return (
    <li className="ln-row">
      {outside ? <a className="ln-main" href={p.href} target="_blank" rel="noopener noreferrer">{body}</a> : <Link className="ln-main" href={p.href}>{body}</Link>}
      {p.also && <a className="btn sm ln-also" href={p.also[0]} target="_blank" rel="noopener noreferrer">{p.also[1]}</a>}
    </li>
  );
}

export default function Links() {
  return (
    <div className="wrap ln">
      <header className="ln-head">
        <img src="/logo-icon.png" alt="" width={56} height={56} />
        <h1>Royalman Digital Concepts</h1>
        <p className="soft">Software and online services for Nigerian businesses. Everything we make, and where to find us.</p>
      </header>

      <section className="ln-join" aria-label="Community">
        {COMPANY.discordHref ? (
          <>
            <a className="btn primary ln-big" href={COMPANY.discordHref} target="_blank" rel="noopener noreferrer">Join our Discord community</a>
            <p className="muted small">Ask questions, get help with any of our products, see new features first and show what you&apos;ve built.</p>
          </>
        ) : COMPANY.telegramHref ? (
          <>
            <a className="btn primary ln-big" href={COMPANY.telegramHref} target="_blank" rel="noopener noreferrer">Follow our Telegram channel</a>
            <p className="muted small">News, offers and new features, as they happen.</p>
          </>
        ) : null}
      </section>

      <h2 className="ln-h">Our products</h2>
      <ul className="ln-list">{PRODUCTS.map((p) => <Row key={p.name} p={p} />)}</ul>

      <h2 className="ln-h">Free tools</h2>
      <ul className="ln-list">{FREE.map((p) => <Row key={p.name} p={p} />)}</ul>

      {followLinks().length > 0 && (
        <>
          <h2 className="ln-h">Follow us</h2>
          <div className="ln-follow"><SocialLinks inline size={22} /></div>
        </>
      )}

      <p className="muted small ln-foot">Need a hand? <Link href="/contact">Contact us</Link> or email <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>.</p>
    </div>
  );
}
