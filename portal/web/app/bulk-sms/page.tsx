import Link from "next/link";
import { Info } from "@/components/info";
import { LiveOrSoon } from "@/components/live-or-soon";

export const metadata = {
  title: "Bulk SMS with your own sender name",
  description: "Send one message to hundreds of phones with your business name as the sender. For schools, churches, shops and events. Pay per message in naira.",
};

export default function Page() {
  return (
    <Info title="Bulk SMS" badge="New" lead="Reach all your customers, parents or members at once — your message arrives from your own name, not a random number.">
      <LiveOrSoon api="/api/sms/info" what="Bulk SMS">
        <p><Link href="/register?next=/account/sms" className="btn primary">Start sending</Link> <Link href="/account/sms" className="btn">I have an account</Link></p>
      </LiveOrSoon>
      <h2>Made for</h2>
      <ul>
        <li><b>Schools</b> — fee reminders, resumption dates, results day.</li>
        <li><b>Churches and mosques</b> — service times, programmes, announcements.</li>
        <li><b>Shops and businesses</b> — promos, new stock, opening hours.</li>
        <li><b>Events</b> — invitations and reminders to all your guests.</li>
      </ul>
      <h2>How it works</h2>
      <ol>
        <li>Register your sender name (e.g. <b>GraceSchool</b>) — the networks approve it in 1–3 working days.</li>
        <li>Fund your wallet by card or bank transfer.</li>
        <li>Paste or upload your phone numbers, type your message and see the exact cost before you send.</li>
        <li>Messages that can&apos;t be sent are refunded to your wallet automatically.</li>
      </ol>
    </Info>
  );
}
