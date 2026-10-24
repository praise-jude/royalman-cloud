// Secrets at rest (age), password hashing (argon2id), TOTP (RFC 6238) and token helpers.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import * as age from "age-encryption";
import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";

// ---------- age ----------
export async function createSealer(cfg) {
  let identity;
  if (fs.existsSync(cfg.ageIdentityFile)) {
    identity = fs.readFileSync(cfg.ageIdentityFile, "utf8").split(/\r?\n/).find((l) => l.startsWith("AGE-SECRET-KEY-"));
    if (!identity) throw new Error(`No AGE-SECRET-KEY in ${cfg.ageIdentityFile}`);
  } else if (cfg.env === "production") {
    throw new Error(`AGE_IDENTITY_FILE ${cfg.ageIdentityFile} not found (generate with age-keygen, chmod 600)`);
  } else {
    identity = await age.generateIdentity();
    fs.mkdirSync(path.dirname(cfg.ageIdentityFile), { recursive: true });
    fs.writeFileSync(cfg.ageIdentityFile, identity + "\n", { mode: 0o600 });
  }
  const recipient = await age.identityToRecipient(identity);
  return {
    recipient,
    async seal(plain) {
      const e = new age.Encrypter();
      e.addRecipient(recipient);
      return Buffer.from(await e.encrypt(String(plain))).toString("base64");
    },
    async open(sealed) {
      const d = new age.Decrypter();
      d.addIdentity(identity);
      return d.decrypt(Buffer.from(sealed, "base64"), "text");
    },
  };
}

// ---------- passwords ----------
// OWASP argon2id baseline: m=19 MiB, t=2, p=1.
const ARGON = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 };
export const hashPassword = (pw) => argonHash(pw, ARGON);
export const verifyPassword = (hash, pw) => argonVerify(hash, pw).catch(() => false);
// Used when the email is unknown so response time doesn't reveal which accounts exist.
let dummyHash;
export async function burnPasswordCheck(pw) {
  dummyHash ||= await hashPassword("not-a-real-password-" + crypto.randomUUID());
  await verifyPassword(dummyHash, pw);
}

// ---------- tokens ----------
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
export const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
export const generatePassword = () => randomToken(18);

// ---------- TOTP (RFC 6238, SHA-1, 30 s, 6 digits — what every authenticator app supports) ----------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(str) {
  const clean = str.replace(/=+$/, "").replace(/\s/g, "").toUpperCase();
  let bits = 0, value = 0; const out = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("invalid base32");
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
export const newTotpSecret = () => base32Encode(crypto.randomBytes(20));

export function totpAt(secret, counter) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString();
  return code.padStart(6, "0");
}
export function totpNow(secret, at = Date.now()) {
  return totpAt(secret, Math.floor(at / 30000));
}
// Accepts the current step ±1 (clock drift). Returns the matched counter, or null.
export function verifyTotp(secret, code, at = Date.now()) {
  if (!/^\d{6}$/.test(String(code || ""))) return null;
  const c = Math.floor(at / 30000);
  for (const d of [0, -1, 1]) if (safeEqual(totpAt(secret, c + d), code)) return c + d;
  return null;
}
export const otpauthUrl = (secret, email, issuer = "Royalman Cloud") =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
