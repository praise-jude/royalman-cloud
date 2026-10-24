// Email + password (argon2id) → TOTP. Admins must enrol TOTP before anything else works.
import { z } from "zod";
import { burnPasswordCheck, hashPassword, newTotpSecret, otpauthUrl, randomToken, sha256, verifyPassword, verifyTotp } from "../lib/crypto.js";
import { PERMS, can } from "../lib/rbac.js";
import { audit } from "../lib/audit.js";

const LOCK_AFTER = 10, LOCK_WINDOW_MS = 15 * 60 * 1000;

export function publicUser(u) {
  return {
    id: u.id, email: u.email, name: u.name, role: u.role, appScope: u.app_scope, scopeLabel: u.scope_label,
    totpEnabled: u.totp_enabled, disabled: u.disabled, lastLoginAt: u.last_login_at,
  };
}

export default async function authRoutes(app, { ctx }) {
  const { db, cfg, sealer } = ctx;
  const failures = new Map(); // `${ip}|${email}` → { n, first }

  const setCookie = (reply, token) => reply.setCookie(cfg.cookieName, token, {
    httpOnly: true, secure: cfg.cookieSecure, sameSite: "strict", path: "/", maxAge: cfg.sessionHours * 3600,
  });

  app.post("/api/auth/login", { config: { public: true } }, async (req, reply) => {
    const body = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(500) }).parse(req.body);
    const email = body.email.toLowerCase();
    const key = `${req.ip}|${email}`;
    const f = failures.get(key);
    if (f && f.n >= LOCK_AFTER && Date.now() - f.first < LOCK_WINDOW_MS) return reply.code(429).header("retry-after", "900").send({ error: "too many attempts, try again in 15 minutes" });

    const { rows: [u] } = await db.query("SELECT * FROM users WHERE email = $1", [email]);
    const ok = u && !u.disabled ? await verifyPassword(u.password_hash, body.password) : (await burnPasswordCheck(body.password), false);
    if (!ok) {
      const cur = f && Date.now() - f.first < LOCK_WINDOW_MS ? f : { n: 0, first: Date.now() };
      cur.n++; failures.set(key, cur);
      await audit(db, req, "auth.login_failed", email);
      return reply.code(401).send({ error: "wrong email or password" });
    }
    failures.delete(key);
    const mfa = u.totp_enabled ? "required" : u.role === "admin" && cfg.adminMfaRequired ? "enrol" : "ok";
    const token = randomToken();
    await db.query("INSERT INTO sessions (token_hash, user_id, mfa_verified, ip, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5))",
      [sha256(token), u.id, mfa === "ok", req.ip, cfg.sessionHours]);
    await db.query("UPDATE users SET last_login_at = now() WHERE id = $1", [u.id]);
    req.user = u;
    await audit(db, req, "auth.login", u.email, { mfa });
    setCookie(reply, token);
    return { user: publicUser(u), mfa };
  });

  app.post("/api/auth/totp", { config: { allowPendingMfa: true } }, async (req, reply) => {
    const { code } = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    const u = req.user;
    if (!u.totp_enabled) return reply.code(400).send({ error: "TOTP is not enrolled" });
    const counter = verifyTotp(await sealer.open(u.totp_secret_enc), code);
    if (counter === null || (u.totp_last_counter !== null && counter <= Number(u.totp_last_counter))) {
      await audit(db, req, "auth.totp_failed", u.email);
      return reply.code(401).send({ error: "invalid code" });
    }
    await db.query("UPDATE users SET totp_last_counter = $2 WHERE id = $1", [u.id, counter]);
    await db.query("UPDATE sessions SET mfa_verified = true WHERE id = $1", [req.session.id]);
    await audit(db, req, "auth.mfa_verified", u.email);
    return { ok: true };
  });

  // Start enrolment: a new secret is stored sealed but not active until confirmed with a valid code.
  app.post("/api/auth/totp/setup", { config: { allowPendingMfa: true } }, async (req, reply) => {
    const u = req.user;
    if (u.totp_enabled && !req.session.mfaVerified) return reply.code(403).send({ error: "verify your current code first" });
    if (u.totp_enabled) return reply.code(409).send({ error: "TOTP already enrolled; an admin can reset it" });
    const secret = newTotpSecret();
    await db.query("UPDATE users SET totp_secret_enc = $2 WHERE id = $1", [u.id, await sealer.seal(secret)]);
    return { secret, otpauthUrl: otpauthUrl(secret, u.email) };
  });

  app.post("/api/auth/totp/enable", { config: { allowPendingMfa: true } }, async (req, reply) => {
    const { code } = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(req.body);
    const u = req.user;
    if (u.totp_enabled) return reply.code(409).send({ error: "already enrolled" });
    if (!u.totp_secret_enc) return reply.code(400).send({ error: "call setup first" });
    const counter = verifyTotp(await sealer.open(u.totp_secret_enc), code);
    if (counter === null) return reply.code(401).send({ error: "invalid code" });
    await db.query("UPDATE users SET totp_enabled = true, totp_last_counter = $2 WHERE id = $1", [u.id, counter]);
    await db.query("UPDATE sessions SET mfa_verified = true WHERE id = $1", [req.session.id]);
    await audit(db, req, "auth.mfa_enrolled", u.email);
    return { ok: true };
  });

  app.post("/api/auth/logout", { config: { allowPendingMfa: true } }, async (req, reply) => {
    await db.query("DELETE FROM sessions WHERE id = $1", [req.session.id]);
    reply.clearCookie(cfg.cookieName, { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/me", { config: { allowPendingMfa: true } }, async (req) => {
    const u = req.user;
    const verified = req.session.mfaVerified || (!cfg.adminMfaRequired && !u.totp_enabled);
    const mfa = verified && (u.role !== "admin" || u.totp_enabled || !cfg.adminMfaRequired) ? "ok" : u.totp_enabled ? "required" : "enrol";
    return {
      user: publicUser(u), mfa, ip: req.ip,
      perms: Object.keys(PERMS).filter((p) => can(u, p, u.app_scope?.[0])),
      server: { name: cfg.server.name, description: cfg.server.description, os: cfg.server.os },
      demo: cfg.demo,
    };
  });

  app.post("/api/auth/password", { config: { perm: "self" } }, async (req, reply) => {
    const { current, next } = z.object({ current: z.string(), next: z.string().min(12).max(500) }).parse(req.body);
    if (!(await verifyPassword(req.user.password_hash, current))) return reply.code(401).send({ error: "current password is wrong" });
    await db.query("UPDATE users SET password_hash = $2 WHERE id = $1", [req.user.id, await hashPassword(next)]);
    await db.query("DELETE FROM sessions WHERE user_id = $1 AND id <> $2", [req.user.id, req.session.id]);
    await audit(db, req, "auth.password_changed", req.user.email);
    return { ok: true };
  });
}
