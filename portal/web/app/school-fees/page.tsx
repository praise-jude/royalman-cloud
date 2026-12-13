import Link from "next/link";
import { Info } from "@/components/info";

export const metadata = {
  title: "School fees collection for Nigerian schools",
  description: "See who has paid and who is owing, send fee reminders on WhatsApp or email, let parents pay in parts online, and hold results until fees are paid.",
};

export default function Page() {
  return (
    <Info title="School fees" badge="New" lead="Know who has paid and who is owing, without chasing tellers and exercise books.">
      <h2>How it works</h2>
      <ul>
        <li>Add the term&apos;s fee and upload your students from a spreadsheet.</li>
        <li>Every student gets a private fee link. Send it on WhatsApp with one tap, or email reminders.</li>
        <li>Record money paid at the school, and see what is still owed.</li>
        <li>When online payment is on, parents pay all or part by card, transfer or USSD and get a receipt.</li>
        <li>If you use our result portal, you can hold a term&apos;s result until the fees are paid.</li>
      </ul>
      <h2>What it costs</h2>
      <p>Keeping records and sending reminders is free. A small percentage applies only to money paid online; you see it in your account.</p>
      <p><Link className="btn primary" href="/account/fees">Set up your school</Link></p>
    </Info>
  );
}
