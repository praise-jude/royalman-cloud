import type { MetadataRoute } from "next";

// Lets the control panel be installed to a phone or desktop home screen with the Royalman Cloud icon.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Royalman Cloud Control Panel",
    short_name: "Royalman",
    description: "Royalman private cloud control panel",
    start_url: "/",
    display: "standalone",
    background_color: "#0C0D10",
    theme_color: "#0C0D10",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
