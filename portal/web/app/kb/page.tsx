import Link from "next/link";
import { Info } from "@/components/info";
export const metadata = { title: "Knowledge base", description: "Answers to common questions about Royalman Cloud domains, hosting, email, SSL, payments, websites and your account, in plain words." };
const ARTICLES = [
  ["register", "How do I register a domain?", "Search on the home page, add the name to your cart, create an account, add your registrant details and pay with Korapay. Your domain shows “Registration pending” until the registrar confirms it — usually within minutes — then “Active”."],
  ["nameservers", "How do I point my domain to my website?", "Open My account → Domains → your domain → Nameservers. Enter the nameservers your host gives you (at least two). Changes can take up to 24 hours to spread across the internet."],
  ["renew", "How do renewals work?", "We email you 30, 14, 7 and 1 day before expiry with a link to pay. We never charge your card automatically without a saved authorisation you agreed to."],
  ["transfer", "How do I transfer a domain to or from you?", "To us: unlock it at your current registrar, get the transfer code, and use “Transfer a domain”. Away from us: unlock it in your account and request the transfer code — we email it to your account address."],
  ["ng", "Rules for .ng and .com.ng", ".ng domains are run by NiRA. Registrant details must be accurate; NiRA may suspend domains with false information."],
  ["github", "How do I deploy my website from GitHub?", "Open My account → Hosting, press Deploy from GitHub next to the website, enter your repository and branch, and press Connect and deploy. We build it (React, Vue, Next.js, Node.js and Python apps too), and every push goes live by itself, with deploy logs, one-click rollback, secret keys and preview links. Full steps: royalmancloud.com/hosting/github."],
  ["payment", "My payment went through but the order says unpaid", "We only mark an invoice paid after Korapay confirms it to our server. That usually takes seconds, sometimes a few minutes. If it still says unpaid after 30 minutes, open a support ticket with your payment reference."],
];
export default function Page() {
  return (
    <Info title="Knowledge base" lead="Answers to common questions.">
      {ARTICLES.map(([id, q, a]) => <section key={id} id={id}><h2>{q}</h2><p>{a}</p></section>)}
      <p>Still stuck? <Link href="/contact">Contact support</Link>.</p>
    </Info>
  );
}
