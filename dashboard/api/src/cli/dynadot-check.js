// Read-only Dynadot check against the configured environment (sandbox unless DYNADOT_ENV=production):
// one availability search, the account balance and the .com/.net/.org prices. Never buys anything.
//   node --env-file=.env.production src/cli/dynadot-check.js [label]
// Must run on a machine whose IP is whitelisted at Dynadot (the server). Keys are never printed.
import { dynadot } from "../lib/dynadot.js";
import { loadConfig } from "../config.js";

const d = loadConfig().registrar.dynadot;
if (!d.apiKey) { console.error("DYNADOT_API_KEY is not set"); process.exit(1); }
const label = process.argv[2] || `royalman-check-${Date.now().toString(36)}`;
const reg = dynadot({ apiKey: d.apiKey, env: d.env, allowPurchases: false });
console.log(`Dynadot ${d.env} (purchases ${d.allowPurchases ? "ALLOWED" : "off"})`);
let failed = 0;
const step = async (name, fn) => {
  try { console.log(`ok    ${name}:`, JSON.stringify(await fn())); }
  catch (e) { failed++; console.log(`FAIL  ${name}: ${e.message}`); }
};
await step(`search ${label}.com`, () => reg.check(label, ["com"]));
await step("balance", () => reg.balance());
await step("prices (USD)", async () => { const p = await reg.costPrices(); return { com: p.com, net: p.net, org: p.org }; });
process.exit(failed ? 1 : 0);
