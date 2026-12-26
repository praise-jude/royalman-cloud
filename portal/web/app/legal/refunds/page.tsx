import { Info } from "@/components/info";
export const metadata = { title: "Refund and cancellation policy", description: "When Royalman Cloud refunds a payment, how to cancel a service, and what happens to domains, hosting and wallet balances when you do." };
export default function Page() {
  return (
    <Info title="Refunds and cancellation" draft>
      <h2>Domains</h2><p>If we can't register or transfer a domain you paid for, we refund that item in full to your original payment method. Successfully registered domains can't be refunded, because the registry fee has been paid.</p>
      <h2>Hosting</h2><p>You can cancel hosting at any time; it stays active until the end of the paid period. New hosting orders can be refunded within 7 days if the service has not been heavily used.</p>
      <h2>Done-for-you services</h2><p>Websites, business email setup, Google Maps listings and care plans: if we haven't started work, you get a full refund. Once work has started, we refund the part not yet done, and a finished service can't be refunded. If we can't deliver what we agreed, we refund you in full. Third-party tools we set up for you (such as free email or hosting plans) are covered by those providers' own terms.</p>
      <h2>Non-payment</h2><p>If a hosting renewal isn't paid we give 7 days' grace, then suspend the service (your data is kept), then delete it 30 days after suspension. We email you at each step. Data is never deleted at the moment a subscription expires.</p>
      <h2>How refunds are paid</h2><p>Refunds go back through Korapay to the original card or account and usually arrive within 5–10 business days.</p>
    </Info>
  );
}
