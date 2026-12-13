import Link from "next/link";
import { Info } from "@/components/info";
import VpnDownload from "@/components/vpn-download";
import { COMPANY } from "@/lib/company";

export const metadata = {
  title: "Royal-VPN: fast, private VPN for Android",
  description: "Download the Royal-VPN app for Android. Free plan, 3-day Pro trial, and Pro from ₦1,500 a week. WireGuard encryption, no activity logs, a call blocker, servers in the US and Europe.",
};
export const revalidate = 600;

type Plan = { id: string; name: string; amountNaira: number; devices: number; days: number };
type Server = { city: string; country: string; flag: string; live: boolean };

async function vpnInfo() {
  const get = async (p: string) => {
    try { const r = await fetch(`https://vpn.royalmancloud.com/api/${p}`, { next: { revalidate: 600 } }); return r.ok ? await r.json() : null; } catch { return null; }
  };
  const [plans, servers] = await Promise.all([get("plans"), get("servers")]);
  return { plans: (plans?.plans ?? []) as Plan[], trialDays: Number(plans?.trialDays) || 0, referralDays: Number(plans?.referralDays) || 0, servers: ((servers?.servers ?? []) as Server[]).filter((s) => s.live) };
}

const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;

export default async function Page() {
  const { plans, trialDays, referralDays, servers } = await vpnInfo();
  return (
    <Info title="Royal-VPN" badge="Android app" lead="A fast, private VPN made in Nigeria. Protect your connection on public Wi-Fi, keep your browsing private and reach sites from other countries — paid in naira.">
      <VpnDownload />

      {!!plans.length && (
        <>
          <h2>Plans</h2>
          <div className="grid g220" style={{ margin: "10px 0 6px" }}>
            {plans.map((p) => (
              <div key={p.id} className="card stack" style={{ gap: 4 }}>
                <b>{p.name}</b>
                <div style={{ fontSize: 22, fontWeight: 700 }}>{p.amountNaira ? naira(p.amountNaira) : "Free"}</div>
                <div className="muted small">{p.amountNaira ? `per ${p.days === 7 ? "week" : `${p.days} days`} · ` : ""}{p.devices} device{p.devices === 1 ? "" : "s"}</div>
              </div>
            ))}
          </div>
          <p className="small">
            {trialDays > 0 && <>New accounts get a <b>{trialDays}-day free Pro trial</b>. </>}
            Pay inside the app by card or bank transfer.{referralDays > 0 && <> Invite a friend and you both get <b>{referralDays} free days</b> when they pay.</>}
          </p>
        </>
      )}

      <h2>Why Royal-VPN</h2>
      <ul>
        <li><b>WireGuard encryption</b> — the modern, fast VPN standard.</li>
        <li><b>No activity logs</b> — we don&apos;t record the sites you visit. See the <Link href="/legal/royal-vpn-privacy">privacy policy</Link>.</li>
        <li><b>Ad &amp; tracker blocking</b> on paid plans, and a kill switch that stops traffic if the VPN drops.</li>
        {!!servers.length && <li><b>Servers:</b> {servers.map((s) => `${s.flag} ${s.city}`).join(", ")} — more coming.</li>}
        <li><b>Nigerian support</b> on WhatsApp: <a href={COMPANY.whatsappHref}>{COMPANY.whatsapp}</a>.</li>
      </ul>

      <h2>Need a US or Canada number too?</h2>
      <p>From the same company: a real <b>+1 US or Canada phone number</b> that receives texts in your account and email, with optional call forwarding to your Nigerian phone — from ₦5,000 a month. <Link href="/numbers">Get a number →</Link></p>

      <h2>iPhone?</h2>
      <p>The iPhone app is coming. <a href={`${COMPANY.whatsappHref}?text=Tell%20me%20when%20Royal-VPN%20is%20on%20iPhone`}>Message us on WhatsApp</a> and we&apos;ll tell you when it&apos;s ready.</p>

      <p className="small muted">Royal-VPN is made by Royalman Digital Concepts (CAC BN 8040965). Use must be legal in your country and follow our <Link href="/legal/aup">acceptable use policy</Link>.</p>
    </Info>
  );
}
