import { Info } from "@/components/info";
export const metadata = { title: "About us", description: "Royalman Cloud is a Nigerian company in Karu, Nasarawa State, giving businesses domains, hosting, email, SEO, AI tools and support in one place." };
export default function Page() {
  return (
    <Info title="About Royalman Cloud" lead="Royalman Cloud is the domain and hosting service of Royalman Digital Concepts, a Nigerian technology company.">
      <p>We build software products like Royal Inventra and Royal-VPN (<a href="/projects">see everything we've built</a>), and now offer domain names and hosting to businesses and creators in Nigeria.</p>
      <h2>What we believe</h2>
      <ul><li>Clear prices, in naira, with renewals shown before you buy.</li><li>Your domain is registered in your name and you can always take it elsewhere.</li><li>We only sell what we can actually run well — no “unlimited” promises.</li></ul>
    </Info>
  );
}
