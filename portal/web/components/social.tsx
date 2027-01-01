import { followLinks } from "@/lib/company";

// Small logos for our social pages, drawn inline (no outside images or scripts), in each brand's colour.
function Logo({ name, size }: { name: string; size: number }) {
  const s = { width: size, height: size, flex: "none" } as const;
  switch (name.split(" ")[0]) {
    case "Instagram":
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <defs><linearGradient id="ig-g" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#FEDA75" /><stop offset=".35" stopColor="#FA7E1E" /><stop offset=".6" stopColor="#D62976" /><stop offset="1" stopColor="#4F5BD5" /></linearGradient></defs>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="url(#ig-g)" />
          <rect x="6" y="6" width="12" height="12" rx="4" fill="none" stroke="#fff" strokeWidth="1.8" />
          <circle cx="12" cy="12" r="3" fill="none" stroke="#fff" strokeWidth="1.8" />
          <circle cx="16.6" cy="7.4" r="1.1" fill="#fff" />
        </svg>
      );
    case "Facebook":
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="#1877F2" />
          <path d="M13.4 21.9v-7.1h2.4l.4-2.8h-2.8v-1.8c0-.8.3-1.4 1.4-1.4h1.5V6.3c-.3 0-1.2-.1-2.2-.1-2.2 0-3.6 1.3-3.6 3.7v2.1H8.1v2.8h2.4v7.1" fill="#fff" />
        </svg>
      );
    case "Threads":
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <rect x="1" y="1" width="22" height="22" rx="6" fill="#000" />
          <text x="12" y="17" textAnchor="middle" fontSize="15" fontWeight="700" fontFamily="Arial, sans-serif" fill="#fff">@</text>
        </svg>
      );
    case "X":
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <rect x="1" y="1" width="22" height="22" rx="6" fill="#000" />
          <path d="M6.2 6h3.5l2.7 3.8L15.6 6h1.9l-4.2 4.9L18 18h-3.5l-2.9-4.1L8 18H6.1l4.6-5.3z" fill="#fff" />
        </svg>
      );
    case "Telegram":
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="#229ED9" />
          <path d="M5.5 11.6l11.6-4.5c.5-.2 1 .1.8.9l-2 9.3c-.1.6-.5.8-1.1.5l-3-2.2-1.4 1.4c-.2.2-.3.3-.6.3l.2-3.1 5.6-5.1c.2-.2 0-.3-.3-.1l-6.9 4.4-3-.9c-.6-.2-.6-.6.1-.9z" fill="#fff" />
        </svg>
      );
    case "Discord":
      return (
        <svg viewBox="0 0 24 24" style={s} aria-hidden="true">
          <rect x="1" y="1" width="22" height="22" rx="6" fill="#5865F2" />
          <path d="M7.1 8.3c1.4-.9 2.8-1.3 2.8-1.3l.3.6a9.6 9.6 0 0 1 3.6 0l.3-.6s1.4.4 2.8 1.3c1 2.1 1.4 4.3 1.2 6.6a10 10 0 0 1-3.5 1.8l-.7-1.2c.5-.2.9-.4 1.3-.7l-.3-.2a8.6 8.6 0 0 1-7.2 0l-.3.2c.4.3.8.5 1.3.7l-.7 1.2a10 10 0 0 1-3.5-1.8c-.2-2.3.2-4.5 1.2-6.6z" fill="#fff" />
          <circle cx="9.8" cy="12.4" r="1.25" fill="#5865F2" />
          <circle cx="14.2" cy="12.4" r="1.25" fill="#5865F2" />
        </svg>
      );
    default:
      return null;
  }
}

// The row of social links with logos: footer (stacked) and Contact page (in a line).
export function SocialLinks({ inline = false, size = 18 }: { inline?: boolean; size?: number }) {
  const links = followLinks();
  if (!links.length) return null;
  return (
    <span style={{ display: "flex", flexDirection: inline ? "row" : "column", flexWrap: "wrap", gap: inline ? 14 : 6 }}>
      {links.map(([name, href]) => (
        <a key={href} href={href} target="_blank" rel="noopener noreferrer me" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Logo name={name} size={size} />{name}
        </a>
      ))}
    </span>
  );
}
