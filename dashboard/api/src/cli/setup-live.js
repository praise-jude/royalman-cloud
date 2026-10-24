// One-time setup of a real (non-demo) installation on a database that already has the schema:
//   node --env-file=.env.production src/cli/setup-live.js
// Creates the registrar provider row, the domain catalogue (com/net/org on sale; .ng/.com.ng off until a NiRA
// registrar is connected), hosting plans (not on sale), and applies the pricing policy from live registrar costs.
// Safe to run again: existing rows are kept; prices are recalculated from the registrar.
import { loadConfig } from "../config.js";
import { createDb, migrate } from "../db.js";
import { createRegistrar } from "../lib/registrar.js";
import { applyPricingPolicy } from "../lib/pricing-policy.js";
import { seedCatalog } from "../seed.js";

const cfg = loadConfig();
if (cfg.demo) { console.error("DEMO_MODE must be off for a live setup."); process.exit(1); }
const db = await createDb(cfg);
await migrate(db);
const reg = createRegistrar(cfg, db);
await db.query("INSERT INTO domain_providers (id, name, kind, mode, enabled) VALUES ($1,$2,$1,$3,true) ON CONFLICT (id) DO UPDATE SET mode = EXCLUDED.mode",
  [cfg.registrar.provider, cfg.registrar.provider === "resellerclub" ? "ResellerClub" : cfg.registrar.provider, cfg.registrar.mode]);
await seedCatalog(db, cfg.registrar.provider);
console.log(`Catalogue ready for ${cfg.registrar.provider} (${cfg.registrar.mode}).`);
if (reg && cfg.pricing.fx && cfg.pricing.markupPct !== null) {
  const r = await applyPricingPolicy(db, reg, cfg.registrar.provider, cfg.pricing, "setup-live");
  for (const a of r.applied) console.log(`  .${a.tld.padEnd(4)} register ₦${a.retailNgn.register.toLocaleString()}  renew ₦${a.retailNgn.renew.toLocaleString()}`);
  for (const s of r.skipped) console.log(`  .${s.tld} skipped: ${s.reason}`);
} else console.log("Registrar or pricing policy not configured — set prices later in the admin Pricing screen.");
await db.close();
