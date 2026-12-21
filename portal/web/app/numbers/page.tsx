import Link from "next/link";
import { Info } from "@/components/info";
import NumberOrder from "@/components/number-order";

export const metadata = {
  title: "Virtual UK, US & Canada phone numbers in naira",
  description: "Rent a real +44 UK, +1 United States or Canada phone number that receives texts (SMS), with voicemail and optional call forwarding to your Nigerian phone. Pay monthly in naira.",
};

export default function Page() {
  return (
    <Info title="Virtual phone numbers" badge="New" lead="A real UK, United States or Canada number for your business — receive texts in your account and by email, and have calls ring your Nigerian phone. Pay monthly in naira.">
      <NumberOrder />
      <h2>What you get</h2>
      <ul>
        <li>Your own UK (+44), US or Canada (+1) number, kept for as long as you renew it.</li>
        <li><b>UK numbers</b> are given in your name after a quick ID and address check that UK rules require (your ID and a recent bill). You send them from your account after payment. <Link href="/uk-number">More about UK numbers</Link>.</li>
        <li>Every text (SMS) sent to it shows in <b>Account → Phone numbers</b> and is emailed to you straight away.</li>
        <li><b>Voicemail:</b> callers can leave a message that you play or download in your account, with an email alert, your own greeting and caller blocking.</li>
        <li>US and Canada: choose an area code (like 212 New York or 305 Miami) or take any available one.</li>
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
