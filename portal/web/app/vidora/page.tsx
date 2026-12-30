import { Info } from "@/components/info";

// Vidora runs on its own address (vidora.royalmancloud.com, a separate app); this page tells people about it and links there.
const BASE = "https://royalmancloud.com";
const APP = "https://vidora.royalmancloud.com";
const APK = "https://vidora.royalmancloud.com/vidora-ai-2.0.1.apk";

export const metadata = {
  title: { absolute: "Vidora AI: make video adverts from a prompt, paid in naira" },
  description: "Type what you sell and Vidora AI makes a real video advert: scenes, voice-over, music and your logo, for TikTok, Reels, Shorts and YouTube. Credits in naira.",
  keywords: ["AI video maker Nigeria", "AI video advert", "make video ads with AI", "text to video Nigeria", "TikTok video maker", "Instagram Reels maker", "YouTube Shorts maker", "AI video generator naira"],
  alternates: { canonical: `${BASE}/vidora` },
  openGraph: { title: "Vidora AI: video adverts from a prompt", description: "Scenes, voice-over, music and your logo, sized for TikTok, Reels, Shorts and YouTube. Paid in naira.", url: `${BASE}/vidora`, type: "website", images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Vidora AI by Royalman Cloud" }] },
  twitter: { card: "summary_large_image", title: "Vidora AI: video adverts from a prompt", description: "Real AI video with voice-over and music, paid in naira.", images: ["/og-image.png"] },
};

const PACKS: [string, string, string][] = [
  ["Starter", "₦3,000", "100 credits · about a 20-second video"],
  ["Creator", "₦8,500", "300 credits · about a 60-second video"],
  ["Business", "₦27,000", "1,000 credits · about 3 minutes of video"],
  ["Agency", "₦75,000", "3,000 credits · about 10 minutes of video"],
];

const FAQ: [string, string][] = [
  ["How do I make a video advert with AI in Nigeria?", "Open Vidora AI, type what you sell and who it's for, and choose how long the video should be. Vidora plans the scenes, films each one with AI, adds a voice-over, music, captions and your logo, and gives you a video to download for TikTok, Instagram Reels, YouTube Shorts or YouTube."],
  ["How much does Vidora cost?", "You buy credits in naira from your Royalman Cloud wallet (top it up by card, bank transfer or USSD), with no subscription. ₦3,000 gets 100 credits, about a 20-second video. Each 5-second scene costs 25 credits at standard quality. Vidora shows the cost before you make anything."],
  ["Is it real video or a slideshow?", "Real AI video. Every scene is filmed by an AI video model from your description, then the scenes are joined with voice-over, music and captions."],
  ["Can I appear in the video myself?", "Yes. With \"You on camera\", upload a clear photo of yourself and Vidora makes it say your voice-over line in a scene. You must tick that it's your photo or that you have the person's permission."],
  ["What sizes does it make?", "Upright 9:16 for TikTok, Reels and Shorts, and wide 16:9 for YouTube and websites. Videos can be from 10 seconds to 2 minutes."],
  ["Is there a phone app?", "Yes, for Android. You can also use Vidora in any browser on a phone or computer."],
];
const LD = [
  { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  { "@context": "https://schema.org", "@type": "SoftwareApplication", name: "Vidora AI", applicationCategory: "MultimediaApplication", operatingSystem: "Web, Android",
    description: "AI video advert maker: plans scenes, films them with AI, adds voice-over, music, captions and the customer's logo, for TikTok, Reels, Shorts and YouTube.",
    url: APP, downloadUrl: APK, offers: { "@type": "Offer", price: "3000", priceCurrency: "NGN", description: "Starter credit pack: 100 credits" },
    publisher: { "@type": "Organization", name: "Royalman Cloud", url: BASE } },
];

export default function Page() {
  return (
    <Info title="Vidora AI" badge="AI video" lead="Type what you sell, and Vidora AI makes a real video advert: AI-filmed scenes, a voice-over, music, captions and your logo, ready for TikTok, Reels, Shorts and YouTube. Paid in naira.">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(LD).replace(/</g, "\\u003c") }} />
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <a className="btn primary" href={APP}>Open Vidora AI</a>
        <a className="btn" href={APK}>Get the Android app</a>
      </div>
      <h2>How it works</h2>
      <ol>
        <li>Describe your product or service, who it&apos;s for and the feeling you want.</li>
        <li>Vidora plans the advert scene by scene. Change any scene, or add one, before filming.</li>
        <li>Each scene is filmed by AI. Vidora adds a voice-over, music from its own library, captions and your logo.</li>
        <li>Download it upright for TikTok, Reels and Shorts, or wide for YouTube. Not happy with one scene? Re-film just that scene.</li>
      </ol>
      <h2>What you can do</h2>
      <ul>
        <li><b>Director adverts</b> from 10 seconds to 2 minutes.</li>
        <li><b>Voice-over</b> in 4 voices, with captions.</li>
        <li><b>You on camera</b>: your photo says your line in a scene.</li>
        <li><b>Brand kit</b>: your name, colour and logo on every advert.</li>
        <li><b>Vidora Music</b>: original tracks you can use freely.</li>
      </ul>
      <h2>Price: credits in naira, no subscription</h2>
      <p>Paid from your Royalman Cloud wallet in My account (top it up by card, bank transfer or USSD). One account for everything: Open Vidora AI from My account signs you in. Vidora shows what a video costs before you make it.</p>
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(200px, 100%), 1fr))" }}>
        {PACKS.map(([name, price, note]) => (
          <div key={name} className="card stack" style={{ gap: 4 }}><b>{name}</b><span style={{ fontSize: 22, fontWeight: 700 }}>{price}</span><span className="small muted">{note}</span></div>
        ))}
      </div>
      <p className="small muted">A 5-second scene is 25 credits at standard quality (720p doubles it, 1080p triples it). &ldquo;You on camera&rdquo; scenes are 40 credits, or 75 at 720p and above.</p>
      <h2>Questions people ask</h2>
      {FAQ.map(([q, a]) => (<div key={q}><h3 style={{ fontSize: 17, marginBottom: 4 }}>{q}</h3><p style={{ marginTop: 0 }}>{a}</p></div>))}
      <p><a className="btn primary" href={APP}>Make your first video</a></p>
    </Info>
  );
}
