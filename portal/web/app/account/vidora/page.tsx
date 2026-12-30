import { VidoraAccount } from "./vidora-client";

// Vidora AI video (vidora.royalmancloud.com) makes the videos; credits are paid here from the Royalman wallet, and
// "Open Vidora AI" signs the customer in there with the same email.
export const metadata = { title: "Vidora AI video", robots: { index: false } };

export default function Page() {
  return <VidoraAccount />;
}
