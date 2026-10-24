// Bootstrap the first admin on a fresh install:
//   docker compose exec dashboard-api node src/cli/create-admin.js you@example.com "Your Name"
// Prints a one-time password. TOTP enrolment is forced at first sign-in.
import { loadConfig } from "../config.js";
import { createDb, migrate } from "../db.js";
import { generatePassword, hashPassword } from "../lib/crypto.js";

const [email, ...nameParts] = process.argv.slice(2);
if (!email || !nameParts.length) { console.error('usage: create-admin.js <email> "<name>"'); process.exit(1); }
const db = await createDb(loadConfig());
await migrate(db);
const password = generatePassword();
await db.query(
  `INSERT INTO users (email, name, password_hash, role, scope_label) VALUES ($1, $2, $3, 'admin', 'All applications')
   ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin', disabled = false`,
  [email.toLowerCase(), nameParts.join(" "), await hashPassword(password)]);
await db.query("INSERT INTO audit_log (actor, action, target) VALUES ('cli', 'user.bootstrap_admin', $1)", [email.toLowerCase()]);
console.log(`admin ${email} ready. One-time password (change it after login):\n\n  ${password}\n`);
await db.close();
