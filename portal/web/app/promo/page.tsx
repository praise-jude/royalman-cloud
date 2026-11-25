import { Info } from "@/components/info";
import PromoOffer from "./promo-offer";

export const metadata = {
  title: "Special offer — Royalman Cloud",
  description: "Get a discount on your first order: US & Canada phone numbers, domains, hosting, ready-made websites, cloud servers and CAC registration, paid in naira.",
};

export default function Page() {
  return (
    <Info title="Special offer" badge="Limited time" lead="Save on your first order with Royalman Cloud — numbers, domains, hosting, websites and more, all paid in naira.">
      <PromoOffer />
    </Info>
  );
}
