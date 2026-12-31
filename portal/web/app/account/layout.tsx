"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, authChanged } from "@/lib/api";
import { HelpChat } from "@/components/chat";
import { ConfirmEmailBanner } from "@/components/confirm-email";

const LINKS = [["/account", "Overview"], ["/account/messages", "Messages"], ["/account/websites", "All my websites"], ["/account/doctor", "Website Doctor"], ["/support-centre", "Support centre"], ["/seo-scan", "SEO scan"], ["/account/ai-visibility", "AI Visibility"], ["/account/ndpa", "NDPA kit"], ["/account/website-reports", "Website reports & backups"], ["/account/wallet", "Wallet"], ["/account/payment-links", "Payment links"], ["/account/bookings", "Bookings"], ["/account/fees", "School fees"], ["/account/shop", "Shop assistant"], ["/account/writer", "AI content writer"], ["/account/codefix", "CodeFix (code repair)"], ["/account/reminders", "Reminders"], ["/account/google-reviews", "Google reviews"], ["/account/marketplace", "Marketplace"], ["/account/leadfinder", "LeadFinder AI"], ["/account/vidora", "Vidora AI video"], ["/account/voice", "AI voice"], ["/account/refer", "Refer & earn"], ["/account/agency", "Agency"], ["/account/ssl", "SSL certificates"], ["/account/domains", "Domains"], ["/account/services", "Services"], ["/account/sites", "My website"], ["/account/hosting", "Hosting"], ["/account/vps", "Servers (VPS)"], ["/account/numbers", "Numbers & voicemail"], ["/account/results", "Result portal"], ["/account/sms", "Bulk SMS"], ["/account/monitoring", "Monitoring"], ["/account/cron", "Cron & webhooks"], ["/account/databases", "Databases"], ["/account/developer", "Developer"], ["/account/orders", "Orders"], ["/account/invoices", "Invoices"], ["/account/tickets", "Support"], ["/account/review", "Review us"], ["/account/settings", "Settings"]];

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  return (
    <div className="wrap acct">
      <nav className="side" aria-label="Account">
        {LINKS.map(([h, l]) => <Link key={h} href={h} className={(h === "/account" ? path === h : path.startsWith(h)) ? "on" : ""}>{l}</Link>)}
        <button className="btn sm ghost" style={{ marginTop: 8, justifyContent: "flex-start" }} onClick={async () => { await api("POST", "/api/account/logout").catch(() => {}); authChanged(); router.replace("/"); }}>Sign out</button>
      </nav>
      <div className="stack" style={{ gap: 18, minWidth: 0 }}><ConfirmEmailBanner />{children}</div>
      <HelpChat />
    </div>
  );
}
