import type { Metadata, Viewport } from "next";
import { CodeFixApp } from "./app-mode";

// CodeFix can be installed on a phone as its own app (public/codefix.webmanifest), separate from Royalman Cloud.
export const metadata: Metadata = {
  title: "CodeFix",
  manifest: "/codefix.webmanifest",
  appleWebApp: { capable: true, title: "CodeFix", statusBarStyle: "black-translucent" },
};
export const viewport: Viewport = { themeColor: "#0b1530" };

export default function CodeFixLayout({ children }: { children: React.ReactNode }) {
  return <><CodeFixApp />{children}</>;
}
