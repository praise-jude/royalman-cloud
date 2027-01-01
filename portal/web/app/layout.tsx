import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./backdrop.css";
import { Footer, Header, ToastProvider } from "@/components/site";
import { Backdrop } from "@/components/backdrop";
import { DiscordButton, WhatsAppButton } from "@/components/whatsapp-button";
import { ChatWidget } from "@/components/chat-widget";
import { VisitTracker } from "@/components/visit-tracker";
import { OfferBar } from "@/components/offer-bar";
import { SeasonGreeting } from "@/components/season-greeting";
import { VoiceWelcome } from "@/components/voice-welcome";
import { COMPANY, followLinks } from "@/lib/company";
import { FEATURES } from "@/lib/features";

export const metadata: Metadata = {
  title: { default: "Royalman Cloud: Domains, Hosting, SEO & AI in Nigeria", template: "%s · Royalman Cloud" },
  openGraph: { title: "Royalman Cloud", description: "Get online. Get found. Stay online. Domains, hosting, websites, SEO and AI tools, paid in naira.", url: "https://royalmancloud.com", siteName: "Royalman Cloud", images: [{ url: "/og-image.png", width: 1200, height: 630 }] },
  metadataBase: new URL("https://royalmancloud.com"),
  // Every page names its own address as the main one (no query strings such as ?ref=), unless it sets its own.
  alternates: { canonical: "./" },
  description: "Domains, hosting and websites paid in naira, plus SEO and AI Visibility (GEO & AEO), an AI Website Doctor that finds and fixes problems, and an AI chatbot for your business.",
  keywords: FEATURES.map((f) => f.title),
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Who we are, for Google (business name, logo, contact, country) and the site name shown in results.
const LD = JSON.stringify([
  { "@context": "https://schema.org", "@type": "Organization", name: "Royalman Cloud", alternateName: ["RoyalmanCloud", "royalmancloud.com"], legalName: COMPANY.legalName, url: "https://royalmancloud.com",
    logo: "https://royalmancloud.com/icon.png", email: COMPANY.email, ...(followLinks().length ? { sameAs: followLinks().map(([, href]) => href) } : {}), ...(COMPANY.registration ? { identifier: COMPANY.registration } : {}),
    address: { "@type": "PostalAddress", streetAddress: "Angwan Lamu Junction, Ado", addressLocality: "Karu", addressRegion: "Nasarawa State", addressCountry: "NG" },
    contactPoint: [{ "@type": "ContactPoint", contactType: "customer support", telephone: COMPANY.whatsapp.replace(/\s/g, ""), email: COMPANY.email, areaServed: "NG", availableLanguage: ["English"] }] },
  { "@context": "https://schema.org", "@type": "WebSite", name: "Royalman Cloud", alternateName: "RoyalmanCloud", url: "https://royalmancloud.com" },
  { "@context": "https://schema.org", "@type": "ItemList", name: "Royalman Cloud services",
    itemListElement: FEATURES.map((f, i) => ({ "@type": "ListItem", position: i + 1,
      item: { "@type": "Service", name: f.title, description: `${f.blurb} ${f.points.join(". ")}.`, url: `https://royalmancloud.com${f.href}`, provider: { "@type": "Organization", name: "Royalman Cloud" }, areaServed: "NG" } })) },
]).replace(/</g, "\\u003c");

// Applies the saved theme before paint (no flash). Falls back to the system setting.
const THEME = `try{var t=localStorage.getItem("rc_theme");if(t)document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME }} /><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: LD }} /></head>
      <body>
        <Backdrop />
        <ToastProvider>
          <a href="#main" className="sr-skip" style={{ position: "absolute", left: -9999 }}>Skip to content</a>
          <Header />
          <OfferBar />
          <main id="main">{children}</main>
          <Footer />
          <WhatsAppButton />
          <DiscordButton />
          <ChatWidget />
          <SeasonGreeting />
          <VoiceWelcome />
          <VisitTracker />
        </ToastProvider>
      </body>
    </html>
  );
}
