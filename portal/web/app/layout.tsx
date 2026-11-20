import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./backdrop.css";
import { Footer, Header, ToastProvider } from "@/components/site";
import { Backdrop } from "@/components/backdrop";
import { WhatsAppButton } from "@/components/whatsapp-button";

export const metadata: Metadata = {
  title: { default: "Royalman Cloud — Domains, Hosting & Cloud", template: "%s · Royalman Cloud" },
  openGraph: { title: "Royalman Cloud", description: "Your Domains. Your Hosting. Your Cloud.", url: "https://royalmancloud.com", siteName: "Royalman Cloud", images: [{ url: "/icon.png", width: 512, height: 512 }] },
  metadataBase: new URL("https://royalmancloud.com"),
  description: "Your Domains. Your Hosting. Your Cloud. Register .com, .com.ng, .ng, .net and .org domains in naira, with clear renewal prices, and manage them in one place.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Applies the saved theme before paint (no flash). Falls back to the system setting.
const THEME = `try{var t=localStorage.getItem("rc_theme");if(t)document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME }} /></head>
      <body>
        <Backdrop />
        <ToastProvider>
          <a href="#main" className="sr-skip" style={{ position: "absolute", left: -9999 }}>Skip to content</a>
          <Header />
          <main id="main">{children}</main>
          <Footer />
          <WhatsAppButton />
        </ToastProvider>
      </body>
    </html>
  );
}
