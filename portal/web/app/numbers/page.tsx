import Link from "next/link";
import { Info } from "@/components/info";
import NumberOrder from "@/components/number-order";
import { COMPANY } from "@/lib/company";

export const metadata = {
  title: "Virtual US & Canada phone numbers in naira",
  description: "Rent a real +1 United States or Canada phone number that receives texts (SMS), with optional call forwarding to your Nigerian phone. Pay monthly in naira.",
};

export default function Page() {
  return (
    <Info title="Virtual phone numbers" badge="New" lead="A real United States or Canada number for your business — receive texts in your account and by email, and have calls ring your Nigerian phone. Pay monthly in naira.">
      <div className="banner" style={{ margin: "14px 0" }}>
        <b>See it working:</b> text our own Royalman US number <a href={COMPANY.usTextHref}><b>{COMPANY.usText}</b></a> <span className="tag gold"><b>Testing only</b></span> — it arrives in our account and inbox within seconds, exactly as it will for your number.
      </div>
      <NumberOrder />
      <h2>What you get</h2>
      <ul>
        <li>Your own US number, kept for as long as you renew it.</li>
        <li>Every text (SMS) sent to it shows in <b>Account → Phone numbers</b> and is emailed to you straight away.</li>
        <li><b>Voicemail:</b> callers can leave a message that you play or download in your account, with an email alert, your own greeting and caller blocking.</li>
        <li>Choose an area code (like 212 New York or 305 Miami) or take any available one.</li>
        <li>Renewal reminders by email. If a renewal is missed, texts pause after 3 days and the number is given up 14 days later.</li>
      </ul>
      <h2>Good to know</h2>
      <ul>
        <li>Numbers <b>receive texts</b>. Calls can ring your Nigerian phone with call forwarding (paid per minute from your wallet) once it is switched on. Sending texts is not included.</li>
        <li>Some apps and banks don&apos;t accept virtual numbers for sign-up codes; we can&apos;t promise every service will send to it.</li>
        <li>Use must follow our <Link href="/legal/aup">acceptable use policy</Link>: no fraud, spam or pretending to be someone else. Numbers used for abuse are closed without refund.</li>
      </ul>
    </Info>
  );
}
