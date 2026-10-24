import { Info } from "@/components/info";
export const metadata = { title: "About us" };
export default function Page() {
  return (
    <Info title="About Royalman Cloud" lead="Royalman Cloud is the domain and hosting service of Royalman Digital Concepts, a Nigerian technology company.">
      <p>We build and run products like Royal Inventra, Royal-VPN and Forex AI on our own cloud platform — and now offer the same infrastructure to businesses and creators.</p>
      <h2>What we believe</h2>
      <ul><li>Clear prices, in naira, with renewals shown before you buy.</li><li>Your domain is registered in your name and you can always take it elsewhere.</li><li>We only sell what we can actually run well — no “unlimited” promises.</li></ul>
    </Info>
  );
}
