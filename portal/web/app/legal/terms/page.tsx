import { Info } from "@/components/info";
export const metadata = { title: "Terms of service" };
export default function Page() {
  return (
    <Info title="Terms of service" draft>
      <h2>1. Who we are</h2><p>Royalman Cloud is operated by Royalman Digital Concepts (“we”). By creating an account or placing an order you agree to these terms.</p>
      <h2>2. Domains</h2><p>Domains are registered through accredited registrars and are subject to the rules of each registry (for example NiRA for .ng). You must give accurate registrant details. A domain is registered only when the registrar confirms it; payment alone does not guarantee registration. If registration fails we refund the amount paid for that item.</p>
      <h2>3. Renewals and expiry</h2><p>Domains and hosting renew only when paid. We send reminders before expiry. Expired domains may be lost after the registry's grace period. Hosting that isn't renewed is suspended after a grace period and deleted after the retention period in our refund and cancellation policy.</p>
      <h2>4. Acceptable use</h2><p>You must follow our acceptable use policy. We may suspend services used for abuse.</p>
      <h2>5. Payments</h2><p>Prices are in Nigerian naira and include the taxes shown at checkout. Payments are processed by Paystack; we don't store card details.</p>
      <h2>6. Liability</h2><p>Services are provided with reasonable care. To the extent the law allows, our liability is limited to the amount you paid for the affected service in the previous 12 months.</p>
      <h2>7. Changes</h2><p>We'll email you before material changes to these terms take effect.</p>
    </Info>
  );
}
