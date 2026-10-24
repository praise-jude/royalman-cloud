import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Royalman Cloud", description: "Royalman private cloud control panel", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0C0D10" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
