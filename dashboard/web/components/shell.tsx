"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, useApi } from "@/lib/api";
import { C, ToastProvider } from "./ui";

export type Me = { user: { id: string; name: string; email: string; role: "admin" | "developer" | "readonly"; appScope: string[] | null }; perms: string[]; mfa: string; ip: string; server: { name: string; description: string; os: string }; demo: boolean };
const MeCtx = createContext<Me | null>(null);
export const useMe = () => useContext(MeCtx)!;
// UI hint only — the API enforces every permission on every request.
export const useCan = () => {
  const me = useMe();
  return (perm: string, appId?: string) => {
    if (!me.perms.includes(perm)) return false;
    if (me.user.role === "developer" && appId && ["app.deploy", "app.restart", "app.rollback", "app.env.write"].includes(perm)) return !!me.user.appScope?.includes(appId);
    return true;
  };
};

const TITLE: Record<string, [string, string]> = {
  "/control": ["Control Center", "Approvals, automation and what ran without you"],
  "/follow-ups": ["Follow-ups", "Unpaid orders and new sign-ups to message on WhatsApp"],
  "/whatsapp": ["WhatsApp setup", "Customer alerts and WhatsApp commands through Meta's WhatsApp Cloud API"],
  "/marketing": ["Marketing", "Your cards: posted to Facebook, LinkedIn, X and Telegram by themselves, one tap for WhatsApp and TikTok"],
  "/discounts": ["Discount codes", "Codes for ads and promotions, and what each one sold"],
  "/leadfinder": ["LeadFinder AI", "Business leads for approved developers · released every 3 days"],
  "/vidora": ["Vidora AI video", "Sales, videos, users and the fal.ai balance of vidora.royalmancloud.com"],
  "/money": ["Money in", "Every payment that reaches the business · totals by source · CSV for your accountant"],
  "/wallets": ["Customer wallets", "Balances and history · credit a customer who paid you directly"],
  "/analytics": ["Visitors & usage", "Who is on the website today and right now, and who uses each service"],
  "/overview": ["Overview", ""],
  "/business": ["Business", "Domains & hosting sales · orders · customers · support"],
  "/pricing": ["Pricing", "What customers pay, what it costs you, and your margin"],
  "/stack": ["Software stack", "Web server · database · language · Git · security"],
  "/vps": ["VPS service", "Your hardware (Proxmox) + reseller pools · sell to customers or use internally"],
  "/vpn": ["VPN service", "WireGuard · Royal-VPN app + team access"],
  "/forex": ["Forex · MetaAPI", "Forex AI workers connected to MT4/MT5 accounts"],
  "/my-apps": ["My apps", "Forex AI, Wealthora and Royal Chat on this server · deployments, logs, metrics and variables, like Railway"],
  "/variables": ["My apps", "Variables"],
  "/seo": ["SEO engine", "Get found on Google and ChatGPT · AI-written guides · search engine notices · owner only"],
  "/ai": ["AI services", "AI gateway · cloud + self-hosted models · budgets per product"],
  "/codefix": ["CodeFix", "AI code repair · use and AI tokens · money in against AI cost · per-account controls"],
  "/home": ["Home server", "Media streaming · file sharing · community forum"],
  "/api-services": ["API services", "Third-party integrations + your own public APIs"],
  "/apps": ["Applications", "Docker Compose · isolated networks"],
  "/domains": ["Domains & SSL", "Caddy reverse proxy · automatic HTTPS"],
  "/databases": ["Databases", "Private network only · never published to the internet"],
  "/backups": ["Backups", "restic · encrypted · 3-2-1"],
  "/maintenance": ["Maintenance", "Health checks and self-repair · checked every 10 minutes"],
  "/deploys": ["Deploys", "Push-to-deploy from GitHub · full build logs"],
  "/live-chat": ["Live chat", "Customer chats · the AI assistant answers first, you take over when needed"],
  "/hosting": ["Hosting", "Customer web hosting · sales switch · accounts"],
  "/numbers": ["Phone numbers", "UK, US and Canada numbers · on-sale switch and price · UK papers check"],
  "/customer-sites": ["Customer websites", "Made with the free Site Builder · suspend any that break the rules"],
  "/reviews": ["Reviews", "What paying customers wrote · approve to show on the home page"],
  "/email-customers": ["Email customers", "Send a message to everyone who signed up · shows in their account and by email"],
  "/google-reviews": ["Google reviews", "Review collector and Google Maps checks · who is using it"],
  "/website-reports": ["Website reports", "Competitor comparison, before and after, monthly reports"],
  "/find-clients": ["Find clients", "Search Google for businesses that need a website or SEO, then message them"],
  "/support-centre": ["Support centre", "Email, API and website checks people ran, the leads they left, and the paid fixes"],
  "/wordpress": ["WordPress sites", "Fix SEO and remove viruses on client websites hosted anywhere"],
  "/invoices": ["Invoices", "Bill any client for any service · emailed as a PDF"],
  "/client-services": ["Client services", "Done-for-you websites, email and Google listings · paid jobs to work through"],
  "/security": ["Security", "Host hardening, exposure and audit log"],
  "/users": ["Users & permissions", "Role-based · MFA required for Admin"],
};

const NAV: { href: string; label: string; badge?: string; sep?: boolean }[] = [
  { href: "/control", label: "Control Center", badge: "pending" },
  { href: "/analytics", label: "Visitors & usage" },
  { href: "/overview", label: "Overview" },
  { href: "/business", label: "Business" },
  { href: "/find-clients", label: "Find clients" },
  { href: "/leadfinder", label: "LeadFinder AI" },
  { href: "/vidora", label: "Vidora AI video" },
  { href: "/support-centre", label: "Support centre" },
  { href: "/wordpress", label: "WordPress sites" },
  { href: "/invoices", label: "Invoices" },
  { href: "/follow-ups", label: "Follow-ups" },
  { href: "/marketing", label: "Marketing" },
  { href: "/whatsapp", label: "WhatsApp setup" },
  { href: "/discounts", label: "Discount codes" },
  { href: "/money", label: "Money in" },
  { href: "/wallets", label: "Customer wallets" },
  { href: "/live-chat", label: "Live chat", badge: "chat" },
  { href: "/client-services", label: "Client services", badge: "client_services" },
  { href: "/reviews", label: "Reviews", badge: "reviews" },
  { href: "/google-reviews", label: "Google reviews" },
  { href: "/hosting", label: "Hosting" },
  { href: "/numbers", label: "Phone numbers" },
  { href: "/doctor", label: "AI Website Doctor" },
  { href: "/codefix", label: "CodeFix" },
  { href: "/seo", label: "SEO engine" },
  { href: "/website-reports", label: "Website reports" },
  { href: "/customer-sites", label: "Customer websites" },
  { href: "/email-customers", label: "Email customers" },
  { href: "/pricing", label: "Pricing", sep: true },
  { href: "/stack", label: "Software stack" },
  { href: "/vps", label: "VPS service", badge: "vps" },
  { href: "/vpn", label: "VPN service", badge: "vpn" },
  { href: "/forex", label: "Forex · MetaAPI" },
  { href: "/my-apps", label: "My apps" },
  { href: "/ai", label: "AI services", badge: "ai" },
  { href: "/home", label: "Home server", badge: "home" },
  { href: "/api-services", label: "API services", badge: "api" },
  { href: "/apps", label: "Applications", badge: "apps" },
  { href: "/domains", label: "Domains", badge: "domains" },
  { href: "/databases", label: "Databases", badge: "databases" },
  { href: "/backups", label: "Backups" },
  { href: "/deploys", label: "Deploys" },
  { href: "/maintenance", label: "Maintenance" },
  { href: "/security", label: "Security", badge: "security" },
  { href: "/users", label: "Users", badge: "users" },
];

// Pages can override the header (e.g. application detail shows the app name).
const HeaderCtx = createContext<(t: [string, string] | null) => void>(() => {});
export const useHeader = (t: [string, string] | null) => {
  const set = useContext(HeaderCtx);
  const key = t ? t.join("|") : "";
  useEffect(() => { set(t); return () => set(null); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
};

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [open, setOpen] = useState(false);
  const [override, setOverride] = useState<[string, string] | null>(null);
  const { data: nav } = useApi<Record<string, number>>(me ? "/api/nav" : null, { interval: 30000 });
  const { data: ctrl } = useApi<any>(me ? "/api/control" : null, { interval: 15000 });
  const { data: ov } = useApi<any>(me ? "/api/overview" : null, { interval: 60000 });

  useEffect(() => {
    api<Me>("GET", "/api/auth/me").then((m) => {
      if (m.mfa !== "ok") router.replace("/login?next=" + encodeURIComponent(path));
      else setMe(m);
    }).catch(() => router.replace("/login?next=" + encodeURIComponent(path)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setOpen(false), [path]);

  if (!me) return <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }} className="muted small">Checking session…</div>;

  const base = "/" + (path.split("/")[1] || "overview");
  const [title, sub] = override ?? TITLE[base] ?? ["Royalman Cloud", ""];
  const subtitle = base === "/overview" ? [me.server.name, me.server.description].filter(Boolean).join(" · ") : base === "/apps" && !override && nav ? `${nav.apps} apps · Docker Compose · isolated networks` : sub;
  const badges: Record<string, string> = { ...(nav ? Object.fromEntries(Object.entries(nav).map(([k, v]) => [k, v ? String(v) : ""])) : {}), pending: ctrl?.stats?.pending ? String(ctrl.stats.pending) : "" };
  const attention = (ov?.alerts ?? []).filter((a: any) => a.level !== "dim").length;
  const roleName = { admin: "Admin", developer: "Developer", readonly: "Read-only" }[me.user.role];

  const logout = async () => { await api("POST", "/api/auth/logout").catch(() => {}); router.replace("/login"); };

  return (
    <MeCtx.Provider value={me}>
      <HeaderCtx.Provider value={setOverride}>
        <ToastProvider>
          <div className="shell">
            <aside className={`sidebar ${open ? "open" : ""}`}>
              <div className="brand">
                <img src="/logo-icon.png" alt="" width={32} height={32} style={{ borderRadius: 8, flex: "none" }} />
                <div><div style={{ fontSize: 13.5, fontWeight: 700, letterSpacing: "-.01em" }}>Royalman Cloud</div><div style={{ fontSize: 10.5, color: C.dim }}>cloud.royalman · {me.server.name}</div></div>
              </div>
              <nav className="nav">
                {NAV.map((n) => {
                  const on = base === n.href;
                  const b = n.badge ? badges[n.badge] : "";
                  return (
                    <div key={n.href}>
                      <Link href={n.href} className={on ? "on" : ""}>
                        <span style={{ display: "flex", alignItems: "center", gap: 10 }}><span className="sq" />{n.label}</span>
                        <span className="badge" style={{ color: (n.badge === "security" || n.badge === "pending" || n.badge === "chat" || n.badge === "client_services" || n.badge === "reviews") && b ? C.warn : undefined }}>{b}</span>
                      </Link>
                      {n.sep && <div className="sep" />}
                    </div>
                  );
                })}
              </nav>
              <div className="session" style={{ marginTop: 18 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 11.5, fontWeight: 600 }}><span className="dot" style={{ background: C.ok }} />{me.user.name}</div>
                <div style={{ fontSize: 10.5, color: C.dim, marginTop: 4, lineHeight: 1.45 }}>{roleName} · {(me.user as any).totpEnabled ? "authenticator on" : "password only"} · {me.ip}</div>
                <button className="btn sm" style={{ marginTop: 9, width: "100%" }} onClick={logout}>Sign out</button>
              </div>
            </aside>
            {open && <div className="scrim" onClick={() => setOpen(false)} aria-hidden="true" />}
            <main>
              <header className="topbar">
                <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 12 }}>
                  <button className="btn sm menu-btn" onClick={() => setOpen(!open)} aria-label="Menu">☰</button>
                  <div style={{ minWidth: 0 }}><h1>{title}</h1><div className="sub">{subtitle}</div></div>
                </div>
                <div className="pills" style={{ display: "flex", alignItems: "center", gap: 8, flex: "none" }}>
                  {me.demo && <span className="pill" style={{ borderColor: "rgba(233,185,73,.4)", color: C.gold }}>Demo data</span>}
                  {attention
                    ? <Link href="/overview" className="pill" style={{ borderColor: "rgba(245,165,36,.35)", background: "rgba(245,165,36,.08)", color: C.warn }}><span className="dot" style={{ width: 6, height: 6, background: C.warn }} />{attention} need attention</Link>
                    : <span className="pill" style={{ borderColor: "rgba(61,220,151,.3)", background: "rgba(61,220,151,.08)", color: C.ok }}><span className="dot" style={{ width: 6, height: 6, background: C.ok, animation: "rpulse 2s infinite" }} />All systems operational</span>}
                  <span className="pill">{me.server.os}</span>
                </div>
              </header>
              <div className="content">{children}</div>
            </main>
          </div>
        </ToastProvider>
      </HeaderCtx.Provider>
    </MeCtx.Provider>
  );
}
