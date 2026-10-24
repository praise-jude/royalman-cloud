import { ComingSoon, Info } from "@/components/info";
export const metadata = { title: "WordPress hosting" };
export default function Page() {
  return (
    <Info title="WordPress hosting" lead="WordPress on our container hosting, with automatic SSL, daily backups and updates you approve.">
      <ComingSoon what="WordPress hosting" />
      <h2>What's planned</h2>
      <ul><li>WordPress on PHP 8.3 with MySQL 8.4, isolated per site</li><li>Free Let's Encrypt SSL</li><li>Nightly encrypted backups, kept off-site</li><li>Staging copy on Professional plans</li></ul>
    </Info>
  );
}
