import { Info } from "@/components/info";

export const metadata = {
  title: "Royal-VPN privacy policy",
  description: "What the Royal-VPN app stores, what it never logs, and how to delete your account.",
};

export default function Page() {
  return (
    <Info title="Royal-VPN privacy policy" lead="Royal-VPN is run by Royalman Digital Concepts (CAC BN 8040965), Nigeria. In short: we don't log the websites you visit or what you do through the VPN.">
      <h2>What we never log</h2>
      <ul>
        <li>The websites, apps or addresses you visit through the VPN.</li>
        <li>The content of your traffic, or the DNS names you look up.</li>
        <li>Your traffic volume per session or when each session starts and ends.</li>
      </ul>
      <p>Our exit servers (WireGuard) only hold your device&apos;s current connection in memory while you are connected, because the VPN needs it to send your traffic back to you. It isn&apos;t written to a log. DNS lookups go to Cloudflare&apos;s public resolver (1.1.1.1) through the encrypted tunnel.</p>

      <h2>What we do store</h2>
      <ul>
        <li><b>Your account:</b> email address, a one-way hash of your password (we can&apos;t read your password), your plan and when it ends.</li>
        <li><b>Your devices:</b> the name and type you gave each device, its WireGuard public key, the private VPN address we assigned it, which server it last used, and when it last connected — so we can enforce your plan&apos;s device limit and let you remove devices.</li>
        <li><b>Payments:</b> the plan bought, amount, date and payment reference. Card and bank details are handled by Korapay; we never see them.</li>
        <li><b>Website requests:</b> like any website, our servers keep standard request logs (IP address, time, page) for up to 30 days for security. They are not linked to your VPN traffic.</li>
      </ul>

      <h2>Permissions the app uses</h2>
      <p>On Android the app asks to create a VPN connection (Android&apos;s VpnService). It is used only to route your device&apos;s traffic through the Royal-VPN server you choose, encrypted with WireGuard. The app doesn&apos;t read your messages, contacts, photos or other apps&apos; data.</p>
      <p>If you switch on the optional <b>Call blocker</b> (version 1.3.0 and later), Android asks you to make Royal-VPN your call-screening app. The app then sees the number of an incoming call so it can reject the ones you chose to block. Your block list and the record of blocked calls stay on your phone and are not sent to us.</p>

      <h2>Who we share with</h2>
      <p>Korapay (payments) and our email provider (account emails). We don&apos;t sell data or share it with advertisers. We hand over data to authorities only when Nigerian law requires it — and we can only give what we store (above), not browsing history, because we don&apos;t have it.</p>

      <h2 id="delete">Deleting your account</h2>
      <p>You can delete your account and all its data at any time:</p>
      <ul>
        <li><b>In the app:</b> Settings → <b>Delete account</b>, then enter your password.</li>
        <li><b>On the web:</b> sign in at <a href="https://royal-vpn.royalmancloud.com">royal-vpn.royalmancloud.com</a> → Settings → <b>Delete account</b>.</li>
        <li><b>By email:</b> write to <a href="mailto:info@royalmancloud.com?subject=Delete%20my%20Royal-VPN%20account">info@royalmancloud.com</a> from your account email; we delete it within 7 days.</li>
      </ul>
      <p>Deleting removes your account, devices and payment rows straight away and disconnects all your devices. Korapay keeps its own payment records as the law requires. Request logs expire within 30 days.</p>

      <h2>Children</h2>
      <p>Royal-VPN isn&apos;t meant for children under 13.</p>

      <h2>Contact</h2>
      <p>Questions about privacy: <a href="mailto:info@royalmancloud.com">info@royalmancloud.com</a>. We will update this page if anything changes; the date below shows the latest version.</p>
      <p className="small muted">Last updated 13 December 2026.</p>
    </Info>
  );
}
