import Link from "next/link";
import { Info } from "@/components/info";

export const metadata = {
  title: "Online bookings with deposits for Nigerian businesses",
  description: "Your own booking page: clients pick a service, a day and a free time, and pay a deposit through Korapay so they turn up. Morning summaries, reminders the day before. Free — only a 3% fee on deposits.",
};

export default function Page() {
  return (
    <Info title="Bookings with deposits" badge="New" lead="Your own booking page. Clients book themselves at a free time, and a small deposit makes sure they come.">
      <h2>How it works</h2>
      <ul>
        <li>Set your opening hours and the services clients can book, with how long each takes.</li>
        <li>Share your page link (royalmancloud.com/book/your-name) on WhatsApp, Instagram or your website.</li>
        <li>Clients choose a service, a day and a free time. A time that&apos;s taken disappears, so you&apos;re never double-booked.</li>
        <li>If you ask for a deposit, they pay it by card, bank transfer or USSD through Korapay, and it lands in your wallet.</li>
        <li>You get a message for every booking and a summary of the day each morning. Clients get an email confirmation and a reminder the day before.</li>
        <li>One tap sends a client a WhatsApp reminder from your own phone.</li>
      </ul>
      <h2>Good for</h2>
      <p>Salons and barbers, makeup artists, clinics and dentists, tutors, photographers, car washes, consultants: anyone whose day runs on appointments.</p>
      <h2>What it costs</h2>
      <p>The booking page is free. On deposits: 3% of each payment, at least ₦50. You can withdraw deposits to your Nigerian bank account.</p>
      <p><Link className="btn primary" href="/account/bookings">Set up my booking page</Link></p>
    </Info>
  );
}
