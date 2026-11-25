"use client";
// Shows the discount code running now and saves it, so the cart applies it automatically at checkout.
import { useEffect } from "react";
import Link from "next/link";
import { useApi } from "@/lib/api";
import { COMPANY } from "@/lib/company";

type Promo = { code: string; percent: number; firstOrderOnly: boolean; endsAt: string | null };
const PRODUCTS: [string, string, string][] = [
  ["/numbers", "📱 US & Canada phone numbers", "A real +1 number — texts to your account and email, calls to your Nigerian phone."],
  ["/domains", "🌐 Domain names", ".com, .ng, .com.ng and more — search yours."],
  ["/hosting", "🗂️ Web hosting", "Fast hosting for your website and WordPress, billed in naira."],
  ["/templates", "🎨 Ready-made websites", "Restaurant, church, school, shop and more — live in days."],
  ["/vps", "🖥️ Cloud VPS", "Your own Linux server with full root access."],
  ["/cac-registration", "📄 CAC registration", "Register your business name or company."],
];

export default function PromoOffer() {
  const { data } = useApi<{ promo: Promo | null }>("/api/promo");
  const p = data?.promo;
  useEffect(() => { if (p) try { localStorage.setItem("rc_discount", p.code); } catch { /* private mode */ } }, [p]);
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack" style={{ gap: 16 }}>
      {p ? (
        <div className="card stack" style={{ gap: 6, textAlign: "center", padding: "26px 18px", border: "2px dashed var(--gold, #E9B949)" }}>
          <div className="soft small">Your code</div>
          <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: ".06em" }}>{p.code}</div>
          <div style={{ fontSize: 20, fontWeight: 700 }}>{p.percent}% off{p.firstOrderOnly ? " your first order" : ""}</div>
          <div className="muted small">✓ Saved — it&apos;s applied automatically in your cart.{p.endsAt ? ` Ends ${new Date(p.endsAt).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}.` : ""}</div>
        </div>
      ) : (
        <div className="banner">There&apos;s no offer running right now — <a href={COMPANY.whatsappHref}>message us on WhatsApp</a> and we&apos;ll see what we can do.</div>
      )}
      <h2 style={{ margin: "8px 0 0" }}>Choose what you need</h2>
      <div className="grid g220">
        {PRODUCTS.map(([href, title, body]) => (
          <Link key={href} href={href} className="card stack" style={{ gap: 4, textDecoration: "none", color: "inherit" }}>
            <b>{title}</b><span className="soft small">{body}</span><span className="small" style={{ marginTop: 4 }}>See prices →</span>
          </Link>
        ))}
      </div>
      <p className="muted small">Also from us: the <Link href="/royal-vpn">Royal-VPN app</Link> for Android (plans are paid in the app, so this code doesn&apos;t apply there). Questions? <a href={COMPANY.whatsappHref}>WhatsApp {COMPANY.whatsapp}</a>.</p>
    </div>
  );
}
