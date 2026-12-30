import Link from "next/link";
import { HeroShapes } from "@/components/backdrop";
import { DevPrice } from "@/components/dev-products";

export const metadata = {
  title: "Developer tools",
  description: "Tools for Nigerian developers, paid in naira: website & API monitoring with status pages, a domain & DNS API, cron jobs & webhooks, and managed PostgreSQL databases.",
};

// Each tool shows its live price once the owner puts it on sale (GET /api/public/dev-products); until then "Coming soon".
const TOOLS: { id: string; icon: string; name: string; text: string; points: string[]; href: string; account: string; free?: string }[] = [
  { id: "ai_api", icon: "🎨", name: "AI image API", href: "/ai-api", account: "/account/developer",
    text: "Make AI pictures from a text prompt in your own app, paid per image in naira.",
    points: ["1 to 4 images per call, up to 2048×2048", "FLUX.1 model, allowed for commercial use", "Not charged for pictures that aren't made", "Free test key: sandbox answers, nothing charged"], free: "Free: test key with sample pictures" },
  { id: "monitoring_pro", icon: "📈", name: "Monitoring Pro", href: "/monitoring", account: "/account/monitoring",
    text: "Know your site or API is down before your users do.",
    points: ["50 monitors, checked every minute", "Keyword checks and response times", "Alerts to email, Slack, Discord or your webhook", "Public status pages"], free: "Free: 5 websites checked every 5 minutes" },
  { id: "domain_api", icon: "🌐", name: "Domain & DNS API", href: "/developers/api", account: "/account/developer",
    text: "Check, register and manage .com, .com.ng and .ng domains from your own app.",
    points: ["REST API with keys", "Pay from a naira wallet", "Register, renew, nameservers", "Safe retries with idempotency keys"] },
  { id: "cron_pro", icon: "⏱️", name: "Cron jobs & webhooks", href: "/account/cron", account: "/account/cron",
    text: "Call your URLs on a schedule and catch webhooks reliably.",
    points: ["Run a URL every minute, hour or day", "Retries and run history", "Webhook inboxes that store and forward", "Email when a job fails"], free: "Free: 2 jobs (hourly) and 1 webhook inbox" },
  { id: "postgres_starter", icon: "🗄️", name: "Managed PostgreSQL", href: "/account/databases", account: "/account/databases",
    text: "A ready database for your app, backed up for you.",
    points: ["PostgreSQL 16, encrypted connections", "Nightly backups", "Connection string in seconds", "Starter: 3 databases, 2 GB · Pro: 10 databases, 10 GB"], free: "Free: 1 database, 100 MB" },
];

export default function Developers() {
  return (
    <>
      <section className="hero wrap" style={{ position: "relative" }}>
        <HeroShapes />
        <div className="stack" style={{ gap: 14, maxWidth: 760, margin: "0 auto", position: "relative" }}>
          <span className="tag gold" style={{ alignSelf: "center" }}>For developers</span>
          <h1 style={{ fontSize: "clamp(32px, 6vw, 52px)" }}>Developer tools, <span className="grad">paid in naira</span></h1>
          <p className="soft" style={{ fontSize: 18 }}>The tools you’d buy from abroad — without a dollar card, with support on WhatsApp.</p>
        </div>
      </section>
      <section className="section wrap">
        <div className="grid g2" style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(320px, 100%), 1fr))" }}>
          {TOOLS.map((t) => (
            <div key={t.id} id={t.id.replace("_", "-")} className="card stack" style={{ gap: 10 }}>
              <div style={{ fontSize: 28 }} aria-hidden="true">{t.icon}</div>
              <h2 style={{ fontSize: 22, margin: 0 }}>{t.name}</h2>
              <p className="soft" style={{ margin: 0 }}>{t.text}</p>
              <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{t.points.map((p) => <li key={p}>{p}</li>)}</ul>
              {t.free && <p className="small" style={{ margin: 0 }}><b>{t.free}</b> — <a href={`/register?next=${encodeURIComponent(t.account)}`}>start free</a></p>}
              <div style={{ marginTop: "auto" }}>{t.id === "ai_api" ? <Link href="/ai-api" className="btn primary sm">Prices and how it works →</Link> : <DevPrice id={t.id} account={t.account} />}</div>
              {(t.id === "monitoring_pro" || t.id === "domain_api" || t.id === "cron_pro" || t.id === "postgres_starter") && <Link href={t.href} className="small">{t.id === "domain_api" ? "API docs →" : t.id === "cron_pro" ? "Open cron & webhooks →" : t.id === "postgres_starter" ? "Open databases →" : "Learn more →"}</Link>}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
