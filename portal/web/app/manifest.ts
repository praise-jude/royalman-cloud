import type { MetadataRoute } from "next";

// Lets the portal be installed to a phone or desktop home screen with the Royalman Cloud icon.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Royalman Cloud",
    short_name: "Royalman",
    description: "Your Domains. Your Hosting. Your Cloud.",
    start_url: "/",
    display: "standalone",
    background_color: "#FAFAF7",
    theme_color: "#1646C8",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
