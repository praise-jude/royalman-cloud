"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useCart } from "@/lib/cart";
import { api, getMe, STATUS } from "@/lib/api";
import { COMPANY, companyLine, followLinks } from "@/lib/company";
import { SocialLinks } from "@/components/social";

const NAV = [["/domains", "Domains"], ["/website-builder", "Website builder"], ["/templates", "Templates"], ["/services", "Websites & email"], ["/hosting", "Hosting"], ["/blog", "Tutorials"], ["/support-centre", "Support centre"], ["/kb", "Help"], ["/contact", "Contact"]];

function ThemeToggle() {
  const [theme, setTheme] = useState<string | null>(null);
  useEffect(() => { try { setTheme(localStorage.getItem("rc_theme")); } catch {} }, []);
  const next = () => {
    const dark = theme ? theme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    const t = dark ? "light" : "dark";
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("rc_theme", t); } catch {}
    setTheme(t);
  };
  return <button className="icon-btn" onClick={next} aria-label="Switch light or dark theme" title="Light / dark">◐</button>;
}

// Bell with the unread count, for signed-in customers. Re-checks every minute and when the inbox is opened.
function Bell() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const load = () => api("GET", "/api/account/notifications").then((r) => setN(r.unread)).catch(() => {});
    load();
    const t = setInterval(load, 60000);
    window.addEventListener("rc-inbox", load);
    return () => { clearInterval(t); window.removeEventListener("rc-inbox", load); };
  }, []);
  return <Link href="/account/messages" className="icon-btn" aria-label={n ? `Messages, ${n} new` : "Messages"} title="Messages">🔔{n > 0 && <span className="badge">{n}</span>}</Link>;
}

export function Header() {
  const path = usePathname();
  const items = useCart();
  const [open, setOpen] = useState(false);
  const [me, setMe] = useState<{ name: string } | null>(null);
  useEffect(() => {
    const load = () => getMe().then(setMe);
    load();
    window.addEventListener("rc-auth", load);
    return () => window.removeEventListener("rc-auth", load);
  }, []);
  useEffect(() => setOpen(false), [path]);
  return (
    <header className="hdr">
      <div className="wrap in">
        <Link href="/" className="brand" aria-label="Royalman Cloud home"><img src="/logo-icon.png" alt="" width={34} height={34} className="mark-img" /><span className="brand-name">Royalman Cloud</span></Link>
        <nav className={`nav ${open ? "open" : ""}`} aria-label="Main">
          {NAV.map(([h, l]) => <Link key={h} href={h} className={path.startsWith(h) ? "on" : ""}>{l}</Link>)}
          <Link href="/codefix" className="nav-only">CodeFix</Link><Link href="/leadfinder" className="nav-only">LeadFinder AI</Link><Link href="/vidora" className="nav-only">Vidora AI video</Link>
          {!me && <Link href="/login" className="nav-only">Sign in</Link>}
        </nav>
        <div className="right">
          <ThemeToggle />
          {me && <Bell />}
          <Link href="/cart" className="icon-btn" aria-label={`Cart, ${items.length} items`}>🛒{items.length > 0 && <span className="badge">{items.length}</span>}</Link>
          {me ? <Link href="/account" className="btn sm">My account</Link> : <><Link href="/login" className="btn sm ghost hide-sm">Sign in</Link><Link href="/register" className="btn sm primary">Sign up</Link></>}
          <button className="icon-btn menu" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open}>☰</button>
        </div>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="foot">
      <div className="wrap grid g4">
        <div><div className="brand" style={{ marginBottom: 10 }}><img src="/logo-icon.png" alt="" width={34} height={34} className="mark-img" />Royalman Cloud</div><p className="muted small">Your Domains. Your Hosting. Your Cloud.<br />A service of {COMPANY.legalName}.</p><p className="muted small"><a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a><br /><a href={COMPANY.whatsappHref} target="_blank" rel="noopener noreferrer">WhatsApp {COMPANY.whatsapp}</a></p></div>
        <div><h2>Products</h2><Link href="/vidora">Vidora AI: video adverts</Link><Link href="/ai-api">AI image API</Link><Link href="/business-in-a-box">Business-in-a-box</Link><Link href="/marketplace">Buy &amp; sell websites</Link><Link href="/price-calculator">Website &amp; app price calculator</Link><Link href="/website-doctor">AI Website Doctor</Link><Link href="/codefix">CodeFix: AI coding assistant</Link><Link href="/leadfinder">LeadFinder AI: find clients</Link><Link href="/domains">Domain search</Link><Link href="/domains/pricing">Domain pricing</Link><Link href="/hosting">Web hosting</Link><Link href="/hosting/wordpress">WordPress</Link><Link href="/hosting/github">Deploy from GitHub</Link><Link href="/vps">Cloud VPS</Link><Link href="/numbers">US & Canada numbers</Link><Link href="/royal-vpn">Royal-VPN app</Link><Link href="/result-portal">School result portal</Link><Link href="/cac-registration">CAC registration</Link><Link href="/website-builder">Free website builder</Link><Link href="/templates">Website templates</Link><Link href="/school-websites">School websites</Link><Link href="/services">Websites & business email</Link><Link href="/email">Business email</Link><Link href="/ssl">SSL certificates</Link><Link href="/monitoring">Website monitoring</Link><Link href="/developers">Developer tools</Link></div>
        <div><h2>Company</h2><Link href="/about">About us</Link><Link href="/projects">Our projects</Link><Link href="/links">All our links</Link><Link href="/contact">Contact & support</Link><Link href="/kb">Knowledge base</Link><Link href="/blog">Tutorials & guides</Link><Link href="/support-centre">Digital Support Centre</Link><Link href="/website-report">Free website report</Link><Link href="/seo-scan">Free SEO scan</Link><Link href="/migration">Website migration</Link><Link href="/status">Service status</Link></div>
        <div><h2>Legal</h2><Link href="/legal/terms">Terms of service</Link><Link href="/legal/privacy">Privacy policy</Link><Link href="/legal/aup">Acceptable use</Link><Link href="/legal/refunds">Refunds & cancellation</Link><Link href="/contact?topic=abuse">Report abuse</Link>{followLinks().length > 0 && <><h2 style={{ marginTop: 14 }}>Follow us</h2><SocialLinks /></>}</div>
      </div>
      <NewsletterSignup />
      <div className="wrap muted xs" style={{ marginTop: 24 }}>© {new Date().getFullYear()} {companyLine()}. Prices in Nigerian naira (₦).</div>
    </footer>
  );
}

// News and offers for anyone, no account needed. The address only gets news after clicking the link we email it.
function NewsletterSignup() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"ready" | "busy" | "done" | "error">("ready");
  const [msg, setMsg] = useState("");
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("busy");
    try { const r = await api<{ message: string }>("POST", "/api/public/newsletter", { email: email.trim(), source: "footer" }); setMsg(r.message); setState("done"); }
    catch (x: any) { setMsg(x.status === 400 ? "Please enter a valid email address." : x.message); setState("error"); }
  };
  return (
    <div className="wrap" style={{ marginTop: 28 }}>
      <h2>News & offers</h2>
      {state === "done" ? <div className="okmsg" role="status">{msg}</div> : (
        <form onSubmit={go} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", maxWidth: 520 }}>
          <input className="input" type="email" required placeholder="you@example.com" aria-label="Your email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} style={{ flex: "1 1 220px", minWidth: 0 }} />
          <button className="btn primary" disabled={state === "busy"}>{state === "busy" ? "…" : "Subscribe"}</button>
          <span className="muted xs" style={{ flexBasis: "100%" }}>Deals on domains and hosting, new services. No spam — unsubscribe in one click.</span>
          {state === "error" && <div className="err" role="alert" style={{ flexBasis: "100%" }}>{msg}</div>}
        </form>
      )}
    </div>
  );
}

// ---------- toast ----------
const ToastCtx = createContext<(m: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const t = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((m: string) => { clearTimeout(t.current); setMsg(m); t.current = setTimeout(() => setMsg(null), 3500); }, []);
  return <ToastCtx.Provider value={show}>{children}{msg && <div className="toast" role="status">{msg}</div>}</ToastCtx.Provider>;
}

export function Status({ s }: { s: string }) {
  const [label, kind] = STATUS[s] ?? [s.replace(/_/g, " "), ""];
  return <span className={`tag ${kind}`}>{label}</span>;
}
