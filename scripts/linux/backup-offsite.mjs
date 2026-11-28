// Off-server copy of the backups: encrypts them with the owner's age public key (BACKUP_AGE_RECIPIENT) and sends
// them to the owner's Telegram chat. The server can lock backups but never open them: the matching private key
// stays on the owner's laptop (dashboard/api/.secrets/backup.key). Run as root by /etc/cron.daily/royalman-db-backup
// after the nightly dump.
//   - the newest dump of every database in /var/backups/royalman (every night)
//   - the newest hosting backup of every account in /srv/hosting-backups (website files + its MySQL databases),
//     sent only when it is new, so a weekly backup goes out once, not seven times
//   node backup-offsite.mjs                 send both
//   node backup-offsite.mjs --hosting-only  only hosting backups that haven't been sent yet
// Restore: decrypt the .age file on the laptop with backup.key (scripts/windows/restore.mjs or `age -d -i`).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const API_DIR = "/srv/royalman/app/dashboard/api";
const DIR = "/var/backups/royalman";
const HOSTING_DIR = "/srv/hosting-backups";
const STATE = "/var/lib/royalman/offsite.json";
const LIMIT = 45 * 1024 * 1024; // Telegram bots may send files up to 50 MB; bigger backups go in parts of this size
const MAX_TOTAL = 10 * LIMIT;   // past ~450 MB, parts in a chat stop being a sensible backup
const env = Object.fromEntries(fs.readFileSync(`${API_DIR}/.env.production`, "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const { BACKUP_AGE_RECIPIENT: recipient, TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat } = env;
const prev = (() => { try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { return {}; } })();
const save = (s) => { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify({ ...prev, at: new Date().toISOString(), ...s })); };
const tell = (text) => fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chat, text }), signal: AbortSignal.timeout(20000) }).catch(() => {});
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

if (!recipient || !token || !chat) { save({ ok: false, error: "BACKUP_AGE_RECIPIENT, TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are needed" }); process.exit(1); }
const hostingOnly = process.argv.includes("--hosting-only");
const { Encrypter } = await import(pathToFileURL(`${API_DIR}/node_modules/age-encryption/dist/index.js`).href);

async function send(file, uploadName, caption) {
  const e = new Encrypter();
  e.addRecipient(recipient);
  const sealed = Buffer.from(await e.encrypt(fs.readFileSync(file)));
  if (sealed.length > MAX_TOTAL) throw new Error(`${uploadName} is ${kb(sealed.length)} encrypted — too big to send in parts to Telegram; it needs cloud storage instead`);
  // Over Telegram's 50 MB: sent as numbered parts. Join them in order on the laptop, then open with backup.key:
  //   Windows: copy /b name.age.part1+name.age.part2 name.age     Linux/Mac: cat name.age.part* > name.age
  const parts = Math.ceil(sealed.length / LIMIT);
  for (let i = 0; i < parts; i++) {
    const chunk = sealed.subarray(i * LIMIT, (i + 1) * LIMIT);
    const name = parts === 1 ? `${uploadName}.age` : `${uploadName}.age.part${i + 1}`;
    const form = new FormData();
    form.append("chat_id", chat);
    form.append("caption", parts === 1
      ? `${caption} · ${kb(sealed.length)} · encrypted — open with backup.key on the laptop`
      : `${caption} · part ${i + 1} of ${parts} (${kb(sealed.length)} in all) · encrypted — download all ${parts} parts, join them (Windows: copy /b ${uploadName}.age.part1+${uploadName}.age.part2${parts > 2 ? "+…" : ""} ${uploadName}.age), then open with backup.key`);
    form.append("document", new Blob([chunk]), name);
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: "POST", body: form, signal: AbortSignal.timeout(300000) });
    const j = await res.json().catch(() => ({}));
    if (!j.ok) throw new Error(`Telegram: ${j.description || res.status} (${name})`);
    console.log(`sent ${name} (${chunk.length} bytes)`);
  }
  return sealed.length;
}

const errors = [];
const out = {};

// 1. Databases: newest dump of each (royalman-2026-11-10.dump, app_shop-2026-11-10.dump, …).
if (!hostingOnly) {
  const newest = new Map();
  for (const f of fs.readdirSync(DIR).filter((f) => f.endsWith(".dump")).sort()) newest.set(f.replace(/-\d{4}-\d{2}-\d{2}\.dump$/, ""), f);
  const names = [...newest.values()];
  let bytes = 0;
  if (!names.length) errors.push("no database dump to send");
  for (const name of names) {
    try { bytes += await send(path.join(DIR, name), name, `🗄 Database backup ${name.replace(/\.dump$/, "")}`); }
    catch (err) { errors.push(err.message); }
  }
  Object.assign(out, { file: names.join(", "), bytes });
}

// 2. Hosting accounts: newest full backup of each, only if it hasn't been sent before.
const sentHosting = { ...(prev.sentHosting ?? {}) };
const hostingSent = [];
if (fs.existsSync(HOSTING_DIR)) {
  for (const acct of fs.readdirSync(HOSTING_DIR).filter((a) => /^[a-z0-9]{3,16}$/.test(a)).sort()) {
    const dir = path.join(HOSTING_DIR, acct);
    const files = fs.readdirSync(dir).filter((f) => /^\d{8}-\d{6}-(daily|weekly|manual)\.tar\.gz$/.test(f)).sort();
    const latest = files.at(-1);
    if (!latest || sentHosting[acct] === latest) continue;
    try {
      await send(path.join(dir, latest), `hosting-${acct}-${latest}`, `🌐 Hosting backup ${acct} (${latest.slice(0, 8)}) — website files + databases`);
      sentHosting[acct] = latest;
      hostingSent.push(`${acct}/${latest}`);
    } catch (err) { errors.push(err.message); }
  }
}
// 3. Customer databases (Managed PostgreSQL, port 5433): the newest nightly dump of each, sent once.
//    One bigger than Telegram allows is listed as "too big" (it stays in the server's 7 nightly copies) — not a failure.
const CUSTOMER_DIR = "/var/backups/royalman-customers";
const sentCustomerDb = { ...(prev.sentCustomerDb ?? {}) };
const tooBig = [];
if (fs.existsSync(CUSTOMER_DIR)) {
  const newestDb = new Map();
  for (const f of fs.readdirSync(CUSTOMER_DIR).filter((f) => /^c_[a-z0-9_]+-\d{4}-\d{2}-\d{2}\.dump$/.test(f)).sort()) newestDb.set(f.replace(/-\d{4}-\d{2}-\d{2}\.dump$/, ""), f);
  for (const [db, file] of newestDb) {
    if (sentCustomerDb[db] === file) continue;
    if (fs.statSync(path.join(CUSTOMER_DIR, file)).size > MAX_TOTAL) { tooBig.push(db); continue; }
    try { await send(path.join(CUSTOMER_DIR, file), `customerdb-${file}`, `🗃 Customer database ${db}`); sentCustomerDb[db] = file; }
    catch (err) { if (/too big/.test(err.message)) tooBig.push(db); else errors.push(err.message); }
  }
}
out.sentCustomerDb = sentCustomerDb;
out.customerDbTooBig = tooBig;
out.sentHosting = sentHosting;
out.hostingSent = hostingSent;
// A hosting-only run doesn't make the nightly database copy look newer than it is.
if (hostingOnly && prev.at) out.at = prev.at;

if (errors.length) {
  save({ ...out, ok: false, error: errors.join("; ") });
  await tell(`🔴 Royalman off-server backup problem: ${errors.join("; ")}`);
  console.error(errors.join("\n"));
  process.exit(1);
}
save({ ...out, ok: true, error: null });
