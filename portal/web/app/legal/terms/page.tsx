import Link from "next/link";
import { Info } from "@/components/info";
import { COMPANY, companyLine } from "@/lib/company";
export const metadata = { title: "Terms of service" };
export default function Page() {
  return (
    <Info title="Terms of service" lead="Last updated 9 November 2026.">
      <h2>1. Who we are</h2><p>Royalman Cloud is operated by {companyLine()} (“we”, “us”). By creating an account or placing an order you agree to these terms, our <Link href="/legal/aup">acceptable use policy</Link>, our <Link href="/legal/privacy">privacy policy</Link> and our <Link href="/legal/refunds">refund and cancellation policy</Link>.</p>
      <h2>2. Your account</h2><p>You must be at least 18, or have a parent's or guardian's permission, and give accurate details. Keep your password safe: you are responsible for activity on your account. Tell us at once if you think someone else has access to it.</p>
      <h2>3. Domains</h2><p>Domains are registered through accredited registrars and are subject to the rules and policies of each registry and of ICANN. You must give accurate registrant details and keep them up to date; registries can suspend domains with false details. The domain is registered in your name and you may transfer it to another provider, subject to registry rules (for example the 60-day lock after registration or transfer). A domain is registered only when the registrar confirms it; payment alone does not guarantee registration. If registration fails, we refund the amount paid for that item.</p>
      <h2>4. Renewals and expiry</h2><p>Domains and hosting renew only when paid. We send reminders before expiry. An expired domain may be lost after the registry's grace and redemption periods, and recovering it during redemption costs more. Hosting that isn't renewed is suspended after a grace period and deleted after the retention period in our refund and cancellation policy.</p>
      <h2>5. Acceptable use</h2><p>You must follow our <Link href="/legal/aup">acceptable use policy</Link>. We may suspend or remove services used for spam, phishing, malware, fraud, illegal content or other abuse, and we cooperate with registries and lawful requests from authorities.</p>
      <h2>6. Prices and payments</h2><p>Prices are in Nigerian naira and include the taxes shown at checkout. Registration and renewal prices are both shown before you buy. Payments are processed by Korapay; we don't store your card details. We may change prices for future orders and renewals; a price change never affects an order you have already paid for.</p>
      <h2>7. Refunds</h2><p>Refunds follow our <Link href="/legal/refunds">refund and cancellation policy</Link>. Domain registrations generally can't be refunded once the registrar has completed them, because the registry charges for them immediately.</p>
      <h2>8. Suspension and termination</h2><p>You can close your account at any time. We may suspend or end services that break these terms or the acceptable use policy, or that are unpaid. Where it's safe and lawful, we'll tell you first and give you a chance to fix the problem.</p>
      <h2>9. Liability</h2><p>We provide our services with reasonable care and skill, but we can't promise they will be uninterrupted or error-free. Nothing in these terms limits liability that can't be limited by law. Otherwise, our total liability to you is limited to the amount you paid for the affected service in the 12 months before the claim, and we are not liable for indirect losses such as lost profits or data.</p>
      <h2>10. Governing law and disputes</h2><p>These terms are governed by the laws of the Federal Republic of Nigeria. If you have a complaint, contact us first and we will try to resolve it within 14 days. Disputes that can't be resolved this way go to the courts of the Federal Capital Territory, Abuja.</p>
      <h2>11. Changes</h2><p>We'll email you before material changes to these terms take effect. The date at the top shows when they last changed.</p>
      <h2>12. Contact</h2><p>{COMPANY.legalName}, {COMPANY.location}. Email <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>, WhatsApp <a href={COMPANY.whatsappHref}>{COMPANY.whatsapp}</a>, or use the <Link href="/contact">contact form</Link>.</p>
    </Info>
  );
}
