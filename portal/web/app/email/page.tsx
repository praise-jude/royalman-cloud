import { ComingSoon, Info } from "@/components/info";
export const metadata = { title: "Business email" };
export default function Page() {
  return (
    <Info title="Business email" lead="Email at your own domain (you@yourbusiness.com.ng) with good delivery and spam protection.">
      <ComingSoon what="Business email" />
      <p>We're choosing an email partner rather than running mail servers ourselves, so your messages reach inboxes reliably. Until then, you can point your domain at any email provider by setting its nameservers or MX records.</p>
    </Info>
  );
}
