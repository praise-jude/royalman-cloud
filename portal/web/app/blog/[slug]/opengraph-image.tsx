import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { serverGet } from "@/lib/server-api";

// The picture shown when a guide is shared on WhatsApp, Facebook, X or LinkedIn, and in Google Discover.
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const revalidate = 3600;
export const alt = "Royalman Cloud guide";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const a = await serverGet<{ title: string; description: string }>(`/api/public/blog/${encodeURIComponent(slug)}`);
  const logo = `data:image/png;base64,${(await readFile(join(process.cwd(), "public/logo-icon.png"))).toString("base64")}`;
  const title = a?.title ?? "Guides for Nigerian businesses online";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "64px 72px",
        background: "linear-gradient(135deg, #0b0a08 0%, #14110a 55%, #3a2c05 100%)", color: "#fff", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div style={{ background: "#f5b301", color: "#111", fontSize: 26, fontWeight: 800, padding: "8px 22px", borderRadius: 30 }}>GUIDE</div>
        </div>
        <div style={{ display: "flex", fontSize: title.length > 50 ? 60 : 70, fontWeight: 800, lineHeight: 1.08, letterSpacing: -1 }}>{title}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 20, borderTop: "3px solid #f5b301", paddingTop: 26 }}>
          <img src={logo} width={72} height={72} style={{ borderRadius: 16 }} alt="" />
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 32, fontWeight: 800 }}>Royalman Cloud</div>
            <div style={{ fontSize: 24, color: "#cfc9bb" }}>royalmancloud.com · WhatsApp 0803 630 5562</div>
          </div>
        </div>
      </div>
    ),
    size,
  );
}
