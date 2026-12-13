import { ComingSoon, Info } from "@/components/info";
export const metadata = { title: "Business email", description: "Email at your own domain (info@yourbusiness.com.ng), set up for you: up to 5 mailboxes working on your phone, with the delivery records done." };
export default function Page() {
  return (
    <Info title="Business email" lead="Email at your own domain (you@yourbusiness.com.ng) with good delivery and spam protection.">
      <p><b>Available now: we set it up for you.</b> Our <a href="/services">business email setup</a> gives you up to 5 mailboxes on your domain, working on your phone, with the delivery records done for you.</p>
      <ComingSoon what="Hosted mailboxes from Royalman Cloud" />
      <p>We're choosing an email partner rather than running mail servers ourselves, so your messages reach inboxes reliably. Until then, you can point your domain at any email provider by setting its nameservers or MX records.</p>
    </Info>
  );
}
