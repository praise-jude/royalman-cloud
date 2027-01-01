"use client";
import { usePathname } from "next/navigation";
import { COMPANY } from "@/lib/company";

// Floating WhatsApp button for visitors. Hidden in My account (the Help chat lives there) and on checkout pages.
export function WhatsAppButton() {
  const path = usePathname();
  if (path.startsWith("/account") || path.startsWith("/checkout")) return null;
  return (
    <a className="wa-fab" href={`${COMPANY.whatsappHref}?text=${encodeURIComponent("Hello Royalman Cloud, I have a question:")}`} target="_blank" rel="noopener noreferrer" aria-label="Chat with us on WhatsApp" title="Chat with us on WhatsApp">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12.04 2a9.9 9.9 0 0 0-8.5 15l-1.4 5.1 5.2-1.4A9.9 9.9 0 1 0 12.04 2zm0 18.1a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3.1.8.8-3-.2-.3a8.2 8.2 0 1 1 7 3.9zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4a.5.5 0 0 0 0-.5l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.1.7a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3z"/>
      </svg>
      <span className="wa-label">Chat with us</span>
    </a>
  );
}

// Floating "Join our Discord" button, above the "Ask us" chat bubble. Shown only once COMPANY.discordHref is set, and
// hidden where the chat bubble is hidden (My account, checkout, status pages).
export function DiscordButton() {
  const path = usePathname();
  if (!COMPANY.discordHref || path.startsWith("/account") || path.startsWith("/checkout") || path.startsWith("/status/")) return null;
  return (
    <a className="dc-fab" href={COMPANY.discordHref} target="_blank" rel="noopener noreferrer" aria-label="Join our Discord community" title="Join our Discord community">
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M19.3 5.3A16.5 16.5 0 0 0 15.2 4l-.5 1a15.3 15.3 0 0 0-5.4 0l-.5-1a16.4 16.4 0 0 0-4.1 1.3C2.1 9.2 1.4 13 1.7 16.8a16.6 16.6 0 0 0 5 2.5l1.1-1.7c-.6-.2-1.2-.5-1.7-.9l.4-.3a11.8 11.8 0 0 0 10.1 0l.4.3c-.5.4-1.1.7-1.7.9l1.1 1.7a16.5 16.5 0 0 0 5-2.5c.4-4.4-.7-8.2-2.1-11.5zM8.5 14.5c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2zm7 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2z" fill="currentColor" />
      </svg>
      <span className="dc-label">Join our Discord</span>
    </a>
  );
}
