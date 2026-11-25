import { redirect } from "next/navigation";

// Airtime, data & bills was withdrawn (offered on Wealthora Bet instead); old links go home.
export default function Page() { redirect("/"); }
