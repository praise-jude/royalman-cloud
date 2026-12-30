import Link from "next/link";
import { COMPANY } from "@/lib/company";
import { HeroShapes } from "@/components/backdrop";
import "./projects.css";

export const metadata = {
  title: "Our projects",
  description: "Software built by Royalman Digital Concepts: Royalman Cloud, Forex AI, Wealthora Bet, Royal Inventra, Royal-VPN, FraudShield AI and more.",
};

// Products built by Royalman Digital Concepts. A live link only where the product is publicly reachable; private code
// is never linked. Keep statuses honest — update them here when a product launches or stops.
type Status = "Live" | "Private" | "In development" | "Prototype" | "Design";
type Project = { name: string; initials: string; colors: [string, string]; status: Status; started: string; what: string; points: string[]; tech: string[]; link?: [string, string] };

const PROJECTS: Project[] = [
  {
    name: "Royalman Cloud", initials: "RC", colors: ["var(--c1)", "var(--c2)"], status: "Live", started: "Oct 2026", link: ["/", "royalmancloud.com"],
    what: "This website: domain names, web hosting and done-for-you business services for Nigeria, priced in naira.",
    points: ["Domain search, registration, transfers and renewals", "Korapay payments, invoices and receipts", "Our own hosting platform with push-to-deploy, backups and monitoring"],
    tech: ["Next.js", "Node.js (Fastify)", "PostgreSQL", "Linux VPS", "Cloudflare"],
  },
  {
    name: "Forex AI", initials: "FX", colors: ["var(--c3)", "var(--c5)"], status: "Private", started: "Aug 2026",
    what: "An AI trading assistant for forex and gold: it watches the market, proposes trades with clear entries and stops, and manages risk.",
    points: ["Smart-money (SMC/ICT) signal engine on London and New York sessions", "Connects to MetaTrader 5; the owner approves trades", "Risk guardian, kill switch and Telegram alerts"],
    tech: ["Next.js", "TypeScript", "PostgreSQL", "MetaApi / MT5"],
  },
  {
    name: "Forex AI Mobile", initials: "FM", colors: ["var(--c5)", "var(--c2)"], status: "Private", started: "Aug 2026",
    what: "The phone companion to Forex AI: signals, open positions and the kill switch in your pocket.",
    points: ["Push notifications for new signals and closed trades", "JUDE voice assistant: “analyze gold”", "Spoken confirmation required before any trade"],
    tech: ["React Native", "Expo"],
  },
  {
    name: "Wealthora Bet", initials: "WB", colors: ["var(--c1)", "var(--c4)"], status: "Live", started: "Oct 2026", link: ["https://wealthorabet.com", "wealthorabet.com"],
    what: "A sports betting site: members fund a wallet and back their team at fixed odds, singles or accumulators.",
    points: ["Wallet with atomic transactions", "Staff roles and an audit log", "Clear odds, fast payouts"],
    tech: ["Next.js", "TypeScript", "Tailwind CSS", "PostgreSQL (Neon)"],
  },
  {
    name: "Royal Inventra", initials: "RI", colors: ["var(--c2)", "var(--c3)"], status: "Live", started: "Jul 2026", link: ["https://royalinventra.com.ng", "royalinventra.com.ng"],
    what: "Inventory and business management for shops with several branches.",
    points: ["Stock, warehouses, suppliers and supply records", "Cash register, invoices, debtors and expenses", "Approvals, audit log and a developer API"],
    tech: ["Next.js", "TypeScript", "Prisma", "Supabase"],
  },
  {
    name: "Inventra Mobile", initials: "IM", colors: ["var(--c3)", "var(--c1)"], status: "Live", started: "Jul 2026", link: ["https://play.google.com/store/apps/details?id=com.judeewah.royalinventra", "Get it on Google Play"],
    what: "Royal Inventra on the phone, for staff on the shop floor.",
    points: ["Android app on Google Play", "Inventory in your pocket, for staff on the shop floor"],
    tech: ["React Native", "Expo"],
  },
  {
    name: "Royal-VPN", initials: "RV", colors: ["var(--c5)", "var(--c3)"], status: "Live", started: "Aug 2026", link: ["/royal-vpn", "Download the app"],
    what: "A fast, private VPN: an Android app with its own native VPN service, and a website.",
    points: ["Android app with a native WireGuard VPN service (Kotlin)", "Kill Switch, split tunnelling and ad blocking", "Hosted on Royalman Cloud"],
    tech: ["React Native", "Expo", "Kotlin", "WireGuard"],
  },
  {
    name: "FraudShield AI", initials: "FS", colors: ["var(--c4)", "var(--c2)"], status: "Live", started: "Jul 2026", link: ["https://fraudshield.royalmancloud.com", "fraudshield.royalmancloud.com"],
    what: "Real-time fraud monitoring for payment transactions, on the web and on mobile.",
    points: ["Live transaction feed and case management", "Rules engine and reports", "Audit log and organisation sign-in"],
    tech: ["Next.js", "TypeScript", "Supabase", "Expo"],
  },
  {
    name: "VIDORA AI Director", initials: "VD", colors: ["var(--c4)", "var(--c1)"], status: "Live", started: "Sep 2026", link: ["https://vidora.royalmancloud.com", "vidora.royalmancloud.com"],
    what: "AI video adverts from a prompt: scenes filmed by AI, voice-over, music, captions and the customer's logo, paid in naira.",
    points: ["Director adverts from 10 seconds to 2 minutes", "Voice-over, Vidora Music and brand kit", "Web and Android app"],
    tech: ["React", "Express", "Prisma", "AI video"],
  },
  {
    name: "Founder portfolio", initials: "JO", colors: ["var(--c2)", "var(--c5)"], status: "Live", started: "Aug 2026", link: ["https://jude-omini-ewah.com.ng", "jude-omini-ewah.com.ng"],
    what: "The founder's own site: intelligent software for real business and security problems.",
    points: [],
    tech: ["Next.js", "TypeScript"],
  },
];

const DOT: Record<Status, string> = { Live: "#3DDC97", Private: "#E9B949", "In development": "#F5A524", Prototype: "#2F9BFF", Design: "#FF5FA2" };
const count = (s: Status) => PROJECTS.filter((p) => p.status === s).length;
const STATS: [number, string, string, string][] = [
  [PROJECTS.length, "products", "var(--c2)", "var(--c4)"],
  [count("Live") + count("Private"), "running today", "var(--c3)", "var(--c5)"],
  [new Set(PROJECTS.flatMap((p) => p.tech)).size, "technologies", "var(--c1)", "var(--c4)"],
];
const vars = (v: Record<string, string>) => v as React.CSSProperties;

export default function Projects() {
  return (
    <>
      <section className="hero wrap pj-hero">
        <HeroShapes />
        <h1>What we&apos;ve <span className="grad">built</span></h1>
        <p className="soft lead">Royalman Cloud is one of several products from {COMPANY.legalName}: trading tools, business software, security and AI. Here is everything we&apos;ve made so far.</p>
        <div className="pj-stats">
          {STATS.map(([n, label, a, b]) => <div key={label} className="pj-stat" style={vars({ "--a": a, "--b": b })}><b>{n}</b><span>{label}</span></div>)}
        </div>
      </section>
      <div className="wrap stack" style={{ gap: 24, paddingBottom: 56 }}>
        <div className="pj-grid">
          {PROJECTS.map((p) => (
            <article key={p.name} className="pj" style={vars({ "--a": p.colors[0], "--b": p.colors[1] })}>
              <div className="pj-in">
                <div className="pj-top">
                  <span className="pj-status" style={vars({ "--dot": DOT[p.status] })}>{p.status}</span>
                  <div className="pj-cube" aria-hidden="true"><div className="pj-cube-in">{["f", "k", "l", "r"].map((f) => <span key={f} className={`pj-face ${f}`}>{p.initials}</span>)}</div></div>
                </div>
                <div className="pj-body">
                  <h2>{p.name}</h2>
                  <p>{p.what}</p>
                  {p.points.length > 0 && <ul className="soft small">{p.points.map((x) => <li key={x}>{x}</li>)}</ul>}
                  <div className="pj-tech">{p.tech.map((t) => <span key={t}>{t}</span>)}</div>
                  <div className="pj-foot">
                    <span>Started {p.started}{p.status === "Private" ? " · private" : ""}</span>
                    {p.link && (p.link[0].startsWith("/")
                      ? <Link href={p.link[0]}>{p.link[1]} →</Link>
                      : <a href={p.link[0]} target="_blank" rel="noopener noreferrer">{p.link[1]} ↗</a>)}
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
        <div className="pj-cta">
          <strong>Want software like this for your business?</strong>
          <Link href="/contact" className="btn">Talk to us</Link>
        </div>
      </div>
    </>
  );
}
