import { Info } from "@/components/info";
export const metadata = { title: "Privacy policy" };
export default function Page() {
  return (
    <Info title="Privacy policy" draft>
      <h2>What we collect</h2><p>Account details (name, email, phone), registrant contact details for domains, billing records, and technical logs needed to run and secure the service.</p>
      <h2>Why</h2><p>To provide the services you order, register domains with registries (which may publish some registrant data as their rules require), process payments, send service emails, prevent abuse and meet legal obligations.</p>
      <h2>News and offers</h2><p>If you sign up for our newsletter we keep your email address, when you signed up and confirmed, and the IP address the sign-up came from (to stop abuse). We only send news after you confirm by email. Every news email has a one-click unsubscribe link; after you unsubscribe we keep your address only to record that you said no.</p>
      <h2>Who we share with</h2><p>Our domain registrar and the relevant registry, Korapay for payments, our email delivery provider, and authorities when legally required. We don't sell personal data.</p>
      <h2>Retention</h2><p>Account and billing records are kept while your account is open and for the period required by law afterwards. Server logs are kept for up to 30 days.</p>
      <h2>Your rights</h2><p>You can access, correct or ask us to delete your data, subject to legal and registry requirements, by contacting support. This policy will be reviewed against the Nigeria Data Protection Act by counsel before launch.</p>
    </Info>
  );
}
