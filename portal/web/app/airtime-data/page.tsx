import Link from "next/link";
import { Info } from "@/components/info";
import { LiveOrSoon } from "@/components/live-or-soon";

export const metadata = {
  title: "Buy airtime, data, DStv, GOtv and electricity",
  description: "Recharge MTN, Airtel, Glo and 9mobile airtime and data, renew DStv, GOtv and StarTimes, and buy prepaid electricity tokens instantly from your Royalman wallet.",
};

export default function Page() {
  return (
    <Info title="Airtime, data & bills" badge="New" lead="Recharge any network, renew your TV and buy electricity tokens in seconds — from one naira wallet, any time of day.">
      <LiveOrSoon api="/api/vtu/catalog" what="Airtime, data and bill payments">
        <p><Link href="/register?next=/account/vtu" className="btn primary">Start now</Link> <Link href="/account/vtu" className="btn">I have an account</Link></p>
      </LiveOrSoon>
      <h2>What you can pay</h2>
      <ul>
        <li><b>Airtime</b> — MTN, Airtel, Glo and 9mobile, from ₦50.</li>
        <li><b>Data bundles</b> — daily, weekly and monthly plans on all networks.</li>
        <li><b>TV</b> — DStv, GOtv and StarTimes; we check the smartcard name before you pay.</li>
        <li><b>Electricity</b> — prepaid tokens and postpaid bills for IKEDC, EKEDC, AEDC, PHED, IBEDC, EEDC, KEDCO and more. Your token shows on screen at once.</li>
      </ul>
      <h2>How it works</h2>
      <ol>
        <li>Fund your wallet by card or bank transfer (from ₦1,000).</li>
        <li>Choose what to buy and pay from the wallet.</li>
        <li>Delivered in seconds. If anything fails, the money goes straight back to your wallet.</li>
      </ol>
    </Info>
  );
}
