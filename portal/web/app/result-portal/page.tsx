import Link from "next/link";
import { Info } from "@/components/info";
import { LiveOrSoon } from "@/components/live-or-soon";

export const metadata = {
  title: "School result portal with scratch-card PINs",
  description: "Publish term results online. Parents check them with the admission number and a PIN card your school sells. Grades, class positions and printable report sheets.",
};

export default function Page() {
  return (
    <Info title="School result portal" badge="New" lead="Put your term results online. Parents check them from any phone with the admission number and a PIN card your school sells — no queues at the school gate.">
      <LiveOrSoon api="/api/result-portal/info" what="The school result portal">
        <p><Link href="/register?next=/account/results" className="btn primary">Set up your school</Link> <Link href="/account/results" className="btn">I have an account</Link></p>
      </LiveOrSoon>
      <h2>What your school gets</h2>
      <ul>
        <li>Your own result page, e.g. <b>royalmancloud.com/results/your-school</b>.</li>
        <li>Upload each term&apos;s scores from Excel (CSV) — we work out totals, grades (A–F), averages and class positions.</li>
        <li>A proper report sheet for parents to print or save as PDF, with teacher&apos;s and principal&apos;s comments and the next term date.</li>
        <li>Printable PIN cards. Each PIN works for one child, a few times. Sell them to parents at your own price.</li>
      </ul>
      <p>Already have a school website with us? The result portal works alongside it. <Link href="/school-websites">See school websites</Link>.</p>
    </Info>
  );
}
