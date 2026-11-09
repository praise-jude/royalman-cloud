// Off-server copy of the nightly database backup: encrypts the newest dump in /var/backups/royalman with the
// owner's age public key (BACKUP_AGE_RECIPIENT) and sends it to the owner's Telegram chat. The server can lock
// backups but never open them: the matching private key stays on the owner's laptop
// (dashboard/api/.secrets/backup.key). Run as root by /etc/cron.daily/royalman-db-backup after the dump.
//   node backup-offsite.mjs            send the newest dump
// Restore: decrypt the .age file on the laptop with backup.key (scripts/windows/restore.mjs or `age -d -i`).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const API_DIR = "/srv/royalman/app/dashboard/api";
const DIR = "/var/backups/royalman";
const STATE = "/var/lib/royalman/offsite.json";
const env = Object.fromEntries(fs.readFileSync(`${API_DIR}/.env.production`, "utf8").split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
const { BACKUP_AGE_RECIPIENT: recipient, TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat } = env;
const save = (s) => { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify({ at: new Date().toISOString(), ...s })); };
const tell = (text) => fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chat, text }), signal: AbortSignal.timeout(20000) }).catch(() => {});

if (!recipient || !token || !chat) { save({ ok: false, error: "BACKUP_AGE_RECIPIENT, TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are needed" }); process.exit(1); }
// newest dump of each database: royalman-2026-11-10.dump, app_shop-2026-11-10.dump, …
const newest = new Map();
for (const f of fs.readdirSync(DIR).filter((f) => f.endsWith(".dump")).sort()) newest.set(f.replace(/-\d{4}-\d{2}-\d{2}\.dump$/, ""), f);
const names = [...newest.values()];
if (!names.length) { save({ ok: false, error: "no dump to send" }); process.exit(1); }

let name = null, bytes = 0;
try {
  const { Encrypter } = await import(pathToFileURL(`${API_DIR}/node_modules/age-encryption/dist/index.js`).href);
  for (name of names) {
    const e = new Encrypter();
    e.addRecipient(recipient);
    const sealed = await e.encrypt(fs.readFileSync(path.join(DIR, name)));
    if (sealed.length > 45 * 1024 * 1024) throw new Error(`encrypted backup ${name} is ${Math.round(sealed.length / 1048576)} MB, over Telegram's 50 MB bot limit`);
    const form = new FormData();
    form.append("chat_id", chat);
    form.append("caption", `🗄 Database backup ${name.replace(/\.dump$/, "")} · ${Math.max(1, Math.round(sealed.length / 1024))} KB · encrypted — open with backup.key on the laptop`);
    form.append("document", new Blob([sealed]), `${name}.age`);
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: "POST", body: form, signal: AbortSignal.timeout(120000) });
    const j = await res.json().catch(() => ({}));
    if (!j.ok) throw new Error(`Telegram: ${j.description || res.status} (${name})`);
    bytes += sealed.length;
    console.log(`sent ${name}.age (${sealed.length} bytes)`);
  }
  save({ ok: true, file: names.join(", "), bytes });
} catch (err) {
  save({ ok: false, file: name, error: err.message });
  await tell(`🔴 Royalman off-server backup failed: ${err.message}`);
  console.error(err.message);
  process.exit(1);
}
