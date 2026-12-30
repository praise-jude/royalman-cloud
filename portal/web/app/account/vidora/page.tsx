// Vidora AI video runs as its own app (vidora.royalmancloud.com) with its own sign-in and naira credits;
// this page is the way in from My account.
const APP = "https://vidora.royalmancloud.com";
const APK = "https://vidora.royalmancloud.com/vidora-ai-2.0.1.apk";

export const metadata = { title: "Vidora AI video", robots: { index: false } };

export default function VidoraAccount() {
  return (
    <div className="stack" style={{ gap: 16, maxWidth: 760 }}>
      <h1 style={{ fontSize: 30, margin: 0 }}>Vidora AI video</h1>
      <p className="soft" style={{ margin: 0 }}>Make video adverts from a prompt: AI-filmed scenes, a voice-over, music, captions and your logo, ready for TikTok, Reels, Shorts and YouTube.</p>
      <div className="card stack">
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <a className="btn primary" href={APP} target="_blank" rel="noreferrer">Open Vidora AI</a>
          <a className="btn" href={APK}>Get the Android app</a>
        </div>
        <ul className="small" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>
          <li>Vidora has its own sign-in. Use the same email as your Royalman Cloud account so it&apos;s easy to remember.</li>
          <li>Videos are paid with Vidora credits in naira, from ₦3,000 for 100 credits (about a 20-second video). No subscription.</li>
          <li>Need help? Email info@royalmancloud.com or open a support ticket here.</li>
        </ul>
      </div>
    </div>
  );
}
