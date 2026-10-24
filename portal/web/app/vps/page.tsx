import { ComingSoon, Info } from "@/components/info";
export const metadata = { title: "VPS hosting" };
export default function Page() {
  return (
    <Info title="VPS hosting" lead="Your own virtual server in Lagos or Europe, with root access, a web console and nightly snapshots.">
      <ComingSoon what="VPS hosting" />
      <h2>Planned plans</h2>
      <p>Starter (1 vCPU · 2 GB), Business (2 vCPU · 4 GB), Pro (4 vCPU · 8 GB) and a Windows plan for MT5 traders. Final prices are published when the service opens.</p>
    </Info>
  );
}
