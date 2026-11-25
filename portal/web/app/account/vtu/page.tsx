import { redirect } from "next/navigation";

// Airtime & bills was withdrawn; the wallet is funded and used on Phone numbers now.
export default function Page() { redirect("/account/numbers"); }
