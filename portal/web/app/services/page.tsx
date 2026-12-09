import ServicesView from "./view";
import { serverGet } from "@/lib/server-api";
import type { Partner, ServicePackage } from "@/lib/services";

// Rendered on the server with the packages in it, so Google reads the real services (never a loading error).
export const dynamic = "force-dynamic";

export default async function Page() {
  return <ServicesView initial={await serverGet<{ packages: ServicePackage[]; partners: Partner[] }>("/api/public/services")} />;
}
