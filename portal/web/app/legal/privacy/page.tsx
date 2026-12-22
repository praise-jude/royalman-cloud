import Link from "next/link";
import { Info } from "@/components/info";
import { COMPANY } from "@/lib/company";

export const metadata = {
  title: "Privacy policy",
  description: "How Royalman Cloud collects, uses, shares and protects personal data, and your rights under the Nigeria Data Protection Act 2023.",
};

// Written for the Nigeria Data Protection Act 2023 and the NDPC's GAID 2025 (Article 27: what people must be told).
// Keep the provider list in step with the services actually connected.
export default function Page() {
  return (
    <Info title="Privacy policy" lead={`Last updated: 22 December 2026. This policy explains how Royalman Cloud handles personal data and your rights under the Nigeria Data Protection Act 2023 (NDPA).`}>
      <h2>Who we are</h2>
      <p>Royalman Cloud is a service of {COMPANY.legalName}{COMPANY.registration ? ` (CAC ${COMPANY.registration})` : ""}, {COMPANY.location}. We decide how and why your personal data is used (we are the &quot;data controller&quot;). Privacy questions and requests: <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>.</p>
      <p>Where you use our tools to handle <i>your own</i> customers&apos; data (for example your website, shop assistant, bookings, school fees or bulk SMS), you are the controller of that data and we process it for you, only on your instructions.</p>

      <h2>What we collect</h2>
      <ul>
        <li><b>Account details:</b> name, email, phone or WhatsApp number, password (stored only as a one-way hash), and sign-in security settings.</li>
        <li><b>Order and billing details:</b> what you bought, invoices, wallet top-ups and payment references. Card and bank details are entered with our payment provider; we never see full card numbers.</li>
        <li><b>Domain registrant details:</b> name, organisation, address, email and phone, which registries require for every domain.</li>
        <li><b>Details for services you order:</b> for example business details for CAC registration, websites and AI Visibility; ID documents and addresses some phone numbers require; organisation details for business SSL certificates.</li>
        <li><b>Messages:</b> what you send us in support tickets, chat, email, WhatsApp or Telegram.</li>
        <li><b>Technical data:</b> IP address, browser and pages requested, kept in server logs for security.</li>
      </ul>

      <h2>Why we use it, and our lawful basis</h2>
      <ul>
        <li>To provide the services you order, create your account and give support: to perform our <b>contract</b> with you.</li>
        <li>To register domains, issue certificates, register businesses and assign phone numbers with the registries and authorities that require your details: <b>contract</b> and <b>legal obligation</b>.</li>
        <li>To keep accounting and tax records: <b>legal obligation</b>.</li>
        <li>To keep our systems and customers safe, stop fraud and abuse: our <b>legitimate interests</b>, balanced against your rights.</li>
        <li>To send news and offers: only with your <b>consent</b>, after you confirm your email. Every news email has a one-click unsubscribe; after you unsubscribe we keep your address only to record that you said no.</li>
      </ul>

      <h2>Who we share it with</h2>
      <p>We never sell personal data. We share only what each provider needs, under their own data protection terms:</p>
      <ul>
        <li><b>Domain registrars and registries</b> (such as Dynadot, NiRA for .ng names, and the registry of each extension), some of which publish registrant details as their rules require.</li>
        <li><b>Payments:</b> Korapay.</li>
        <li><b>Email, SMS and messaging:</b> our email delivery provider (Resend), Termii for SMS, WhatsApp (Meta) and Telegram when you message us or choose alerts there.</li>
        <li><b>Hosting and infrastructure:</b> our server and cloud providers (including Hetzner for servers you order) and Cloudflare for DNS and security.</li>
        <li><b>Services you order:</b> Telnyx for phone numbers, certificate authorities for SSL, the Corporate Affairs Commission for business registration.</li>
        <li><b>AI providers</b> (such as Groq and Google Gemini) that help answer support chats and write drafts. We don&apos;t send them passwords or payment details.</li>
        <li><b>Authorities</b> when the law requires it.</li>
      </ul>

      <h2>Data outside Nigeria</h2>
      <p>Several of these providers store or process data outside Nigeria (for example in the European Union and the United States). When they do, we rely on the safeguards the NDPA allows: countries or providers with adequate protection, written agreements, or what is needed to provide the service you asked for.</p>

      <h2>How long we keep it</h2>
      <ul>
        <li>Account, order and billing records: while your account is open, then up to 6 years for tax and accounting records.</li>
        <li>Domain records: as long as the domain is registered with us, and as registry rules require afterwards.</li>
        <li>ID documents for phone numbers: while the number is active and as the number&apos;s country rules require; after that you can ask us to delete them.</li>
        <li>Server logs: up to 30 days. Support messages: while your account is open, or until you ask us to delete them.</li>
      </ul>

      <h2>How we protect it</h2>
      <p>Encrypted (HTTPS) connections, encrypted storage for secrets, two-step sign-in for staff, access only for staff who need it, regular backups and monitoring. If a breach is likely to put your rights at risk, we report it to the Nigeria Data Protection Commission (NDPC) within 72 hours, and tell you straight away if the risk to you is high.</p>

      <h2>Cookies</h2>
      <p>royalmancloud.com uses only what the website needs to work: a sign-in cookie, and your cart and chat stored in your browser. We don&apos;t use advertising or tracking cookies, so we don&apos;t ask for cookie consent. If that changes, we will ask you first.</p>

      <h2>Your rights</h2>
      <p>Under the NDPA you have the right to:</p>
      <ul>
        <li>know what personal data we hold about you and get a copy (access);</li>
        <li>have wrong or incomplete data corrected;</li>
        <li>have your data deleted when we no longer need it or you withdraw consent;</li>
        <li>ask us to restrict how we use it;</li>
        <li>object to how we use it, including stopping marketing at any time;</li>
        <li>receive your data in a common format, or have it sent to another provider (portability);</li>
        <li>withdraw your consent at any time (this doesn&apos;t affect what we did before);</li>
        <li>not be subject to decisions made only by computers that seriously affect you;</li>
        <li>complain to the Nigeria Data Protection Commission (<a href="https://ndpc.gov.ng" target="_blank" rel="noopener noreferrer">ndpc.gov.ng</a>).</li>
      </ul>
      <p>To use any of these rights, email <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a> or open a ticket in <Link href="/account/tickets">your account</Link>. We will check it&apos;s you, then reply as soon as we can and within 30 days, free of charge. Some data must be kept by law or registry rules (for example invoices and domain records); we&apos;ll explain when that applies.</p>

      <h2>Children</h2>
      <p>Our services are for adults and businesses. We don&apos;t knowingly collect data from children under 18 except where a school or parent uses our tools for them, in which case the school or parent is responsible for that data.</p>

      <h2>Changes</h2>
      <p>We may update this policy; the date at the top shows the latest version. For important changes we will tell account holders by email.</p>

      <h2>Complaints</h2>
      <p>If you&apos;re unhappy with how we handle your data, please contact us first at <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>. You can also complain to the Nigeria Data Protection Commission at <a href="https://ndpc.gov.ng" target="_blank" rel="noopener noreferrer">ndpc.gov.ng</a>.</p>
    </Info>
  );
}
