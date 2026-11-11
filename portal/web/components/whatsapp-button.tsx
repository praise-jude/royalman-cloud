"use client";
import { usePathname } from "next/navigation";
import { COMPANY } from "@/lib/company";

// Floating WhatsApp button for visitors. Hidden in My account (the Help chat lives there) and on checkout pages.
export function WhatsAppButton() {
  const path = usePathname();
  if (path.startsWith("/account") || path.startsWith("/checkout")) return null;
  return (
    <a className="wa-fab" href={`${COMPANY.whatsappHref}?text=${encodeURIComponent("Hello Royalman Cloud, I have a question:")}`} target="_blank" rel="noopener noreferrer" aria-label="Chat with us on WhatsApp" title="Chat with us on WhatsApp">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12.04 2a9.9 9.9 0 0 0-8.5 15l-1.4 5.1 5.2-1.4A9.9 9.9 0 1 0 12.04 2zm0 18.1a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3.1.8.8-3-.2-.3a8.2 8.2 0 1 1 7 3.9zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4a.5.5 0 0 0 0-.5l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.1.7a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3z"/>
      </svg>
      <span className="wa-label">Chat with us</span>
    </a>
  );
}
