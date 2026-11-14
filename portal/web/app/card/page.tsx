import Link from "next/link";
import { COMPANY } from "@/lib/company";

// The services card sent on WhatsApp: the link https://royalmancloud.com/card shows the wide card as its preview
// picture (og:image), so a greeting message with this link delivers the card automatically.
export const metadata = {
  title: "Our services",
  description: "Free website builder, business websites, business email, Google Maps listing, domain names — Royalman Digital Concepts.",
  openGraph: {
    title: "Royalman Digital Concepts — our services",
    description: "Free website builder · Websites from ₦35,000 · Business email · Google Maps · Domains. Chat with us on WhatsApp.",
    url: "https://royalmancloud.com/card",
    images: [{ url: "/card/royalman-services-preview.png", width: 1200, height: 630, alt: "Royalman Digital Concepts services and prices" }],
  },
  twitter: { card: "summary_large_image", images: ["/card/royalman-services-preview.png"] },
};

export default function Card() {
  return (
    <div className="wrap section stack" style={{ gap: 20, alignItems: "center", textAlign: "center" }}>
      <h1 style={{ fontSize: 32 }}>Welcome to Royalman Digital Concepts</h1>
      <p className="soft" style={{ maxWidth: 560, margin: 0 }}>Here's everything we can do for your business. Tap a service to start, or chat with us on WhatsApp.</p>
      <img src="/card/royalman-services-card.png" alt="Our services: free website builder, business websites, business email, Google Maps listing, domain names, website monitoring and care plan, with prices" width={1080} height={1350}
        style={{ width: "100%", maxWidth: 540, height: "auto", borderRadius: 18, boxShadow: "0 18px 50px rgba(0,0,0,.35)" }} />
      <div className="row" style={{ gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
        <a className="btn primary" href={`${COMPANY.whatsappHref}?text=${encodeURIComponent("Hello Royalman, I'm interested in your services")}`} target="_blank" rel="noopener noreferrer">💬 Chat on WhatsApp</a>
        <Link className="btn" href="/website-builder">Free website builder</Link>
        <Link className="btn" href="/services">Websites & email</Link>
        <Link className="btn" href="/domains">Find a domain</Link>
      </div>
      <a className="small" href="/card/royalman-services-card.png" download>Download the card</a>
    </div>
  );
}
