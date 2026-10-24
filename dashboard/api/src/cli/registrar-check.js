// Read-only connection test for the configured registrar. Registers nothing, charges nothing.
//   npm run registrar:check                 (uses .env.local)
//   npm run registrar:check -- mybrand      (checks mybrand.com / .net / .org / .com.ng / .ng)
import { loadConfig } from "../config.js";
import { resellerClub } from "../lib/registrar.js";

const cfg = loadConfig();
const r = cfg.registrar;
if (r.provider !== "resellerclub" || !r.userId || !r.apiKey) {
  console.error("Set REGISTRAR_PROVIDER=resellerclub, RESELLERCLUB_USER_ID and RESELLERCLUB_API_KEY in dashboard/api/.env.local first.");
  process.exit(1);
}
const label = (process.argv[2] || `royalman-test-${Date.now().toString(36)}`).toLowerCase();
const tlds = ["com", "net", "org", "com.ng", "ng"];
const reg = resellerClub({ userId: r.userId, apiKey: r.apiKey, mode: r.mode });
console.log(`ResellerClub · ${r.mode.toUpperCase()} (${r.mode === "live" ? "httpapi.com" : "test.httpapi.com"}) · reseller ${r.userId}\n`);

try {
  const res = await reg.check(label, tlds);
  console.log("Availability check:");
  for (const x of res) console.log(`  ${x.domain.padEnd(40)} ${x.status}${x.status === "unknown" ? "   ← TLD not offered on this account, or not supported" : ""}`);
} catch (e) {
  console.error(`Availability check FAILED: ${e.message}`);
  if (/cloudflare/i.test(e.message)) console.error("→ Your internet address is blocked by Cloudflare in front of ResellerClub. Try another connection (e.g. phone hotspot or restart your router), or email ResellerClub support with the Ray ID.");
  else if (/ip|access|denied|auth|whitelist/i.test(e.message)) console.error("→ Add this computer's public IP to the API whitelist in your ResellerClub panel, and check the reseller ID / API key.");
  process.exit(2);
}

try {
  const prices = await reg.costPrices();
  const keys = Object.keys(prices);
  console.log(`\nYour cost prices (account currency) — ${keys.length} products:`);
  for (const k of keys.filter((k) => /com|net|org|ng/i.test(k)).slice(0, 25)) {
    const p = prices[k];
    console.log(`  ${k.padEnd(18)} register ${p.register ?? "-"}  renew ${p.renew ?? "-"}  transfer ${p.transfer ?? "-"}`);
  }
  console.log("\nThe product keys above go in domain_extensions.provider_product_key so price sync can match them.");
} catch (e) {
  console.error(`\nCost price lookup failed: ${e.message} (availability works; prices can be entered manually).`);
}
console.log("\nNothing was registered or charged.");
