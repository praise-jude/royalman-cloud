import Link from "next/link";
import { Info } from "@/components/info";

export const metadata = {
  title: "Free business reminders: CAC annual returns, licences and renewals",
  description: "We email you before your CAC annual return, tax filing, licence, rent or domain is due, so your business pays no avoidable penalty.",
};

export default function Page() {
  return (
    <Info title="Business reminders" badge="Free" lead="The dates your business must not miss, emailed to you before they are due.">
      <h2>What you can track</h2>
      <ul>
        <li>CAC annual returns.</li>
        <li>Tax filing dates.</li>
        <li>Licence and permit renewals.</li>
        <li>Rent, domain, website and anything else with a date.</li>
      </ul>
      <p>We email you 30, 7 and 1 days before, on the day, and once if it passes. Need the annual return filed? We can do it for you.</p>
      <p><Link className="btn primary" href="/account/reminders">Add your first date</Link></p>
    </Info>
  );
}
