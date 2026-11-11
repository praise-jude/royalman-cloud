import Link from "next/link";
import { SearchBox } from "@/components/search";
import { COMPANY } from "@/lib/company";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <section className="hero wrap">
      <span className="tag gold">404</span>
      <h1 style={{ marginTop: 16 }}>This page doesn't exist</h1>
      <p className="lead">The link may be old or mistyped. Search for a domain, or pick where you wanted to go.</p>
      <SearchBox />
      <div className="row" style={{ justifyContent: "center", marginTop: 22 }}>
        <Link href="/" className="btn">Home</Link>
        <Link href="/services" className="btn">Websites & email</Link>
        <Link href="/account" className="btn">My account</Link>
        <a href={COMPANY.whatsappHref} target="_blank" rel="noopener noreferrer" className="btn">WhatsApp us</a>
      </div>
    </section>
  );
}
