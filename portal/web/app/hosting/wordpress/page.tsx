import Link from "next/link";
import { Info } from "@/components/info";
export const metadata = { title: "WordPress hosting in Nigeria", description: "One-click WordPress on Royalman Cloud hosting, with free HTTPS, login protection and backups you can restore yourself." };
export default function Page() {
  return (
    <Info title="WordPress hosting" lead="Install WordPress in one click on any of our hosting plans, with free HTTPS and backups you can restore yourself.">
      <h2>What you get</h2>
      <ul>
        <li><b>One-click WordPress</b> from your hosting panel: pick a site, choose an admin name, and it's ready in under a minute.</li>
        <li>PHP 8.2 and a MariaDB database for each site, in your own account, kept apart from other customers.</li>
        <li>Free HTTPS on your temporary address and on your own domain.</li>
        <li>Login protection: repeated attempts at the WordPress login page are slowed down automatically.</li>
        <li>Backups of your files and databases (weekly on Starter, daily on Business and Professional) that you can download or restore from the panel.</li>
        <li>Upload themes and files with any SFTP app, such as FileZilla.</li>
      </ul>
      <p><Link href="/hosting" className="btn primary">See hosting plans</Link></p>
    </Info>
  );
}
