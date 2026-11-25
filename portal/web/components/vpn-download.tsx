"use client";
// Royal-VPN Android download (the app is installed from our website until it's on Google Play). The current
// release comes from the API; tapping Download is counted for the admin sales funnel.
import { useApi } from "@/lib/api";
import { COMPANY } from "@/lib/company";

type Release = { version: string; versionCode: number; url: string; sha256: string | null; sizeMb: number | null; publishedAt: string | null };

function count() {
  try {
    const data = JSON.stringify({ path: "/royal-vpn", event: "vpn_download" });
    if (!navigator.sendBeacon?.("/api/visit", new Blob([data], { type: "application/json" })))
      void fetch("/api/visit", { method: "POST", body: data, headers: { "content-type": "application/json" }, keepalive: true });
  } catch { /* never block the download */ }
}

export default function VpnDownload() {
  const { data, error } = useApi<Release>("/api/apps/royal-vpn/latest");
  if (!data && !error) return <p className="muted">Loading…</p>;
  if (!data) return <div className="banner">The Android download is being updated — check back in a few minutes, or <a href={`${COMPANY.whatsappHref}?text=Hi%2C%20I%20want%20the%20Royal-VPN%20app`}>ask us on WhatsApp</a>.</div>;
  return (
    <div className="card stack" style={{ gap: 12, margin: "18px 0" }}>
      <div className="row between" style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <div>
          <b style={{ fontSize: 20 }}>Royal-VPN for Android</b>
          <div className="soft small">Version {data.version}{data.sizeMb ? ` · ${data.sizeMb} MB` : ""} · Android 7 or newer</div>
        </div>
        <a className="btn primary" href={data.url} onClick={count} download>⬇ Download the app</a>
      </div>
      <ol className="small" style={{ margin: 0, paddingLeft: 18 }}>
        <li>Tap <b>Download the app</b>. If Chrome warns about the file, tap <b>Download anyway</b>.</li>
        <li>Open the downloaded file (from the notification, or <b>Files → Downloads</b>).</li>
        <li>If asked, allow <b>Install unknown apps</b> for Chrome or Files, then tap <b>Install</b>.</li>
        <li>Open Royal-VPN, create your account and tap <b>Connect</b>. The app tells you when a new version is out.</li>
      </ol>
      {data.sha256 && <p className="muted xs" style={{ margin: 0, overflowWrap: "anywhere" }}>SHA-256: {data.sha256}</p>}
    </div>
  );
}
