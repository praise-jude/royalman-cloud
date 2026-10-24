import { z } from "zod";
import { audit } from "../lib/audit.js";
import { generatePassword, hashPassword } from "../lib/crypto.js";
import { ROLES } from "../lib/rbac.js";
import { publicUser } from "./auth.js";

export const ROLE_TEXT = [
  { id: "admin", name: "Admin", can: "Everything, including users, DNS change requests, restores and stopping apps. MFA required." },
  { id: "developer", name: "Developer", can: "Deploy, restart, roll back and edit env vars for assigned apps only. No restores, no user management." },
  { id: "readonly", name: "Read-only", can: "Dashboards, logs and alerts. Cannot see secret values or trigger any action." },
];

export default async function userRoutes(app, { ctx }) {
  const { db } = ctx;

  const adminsLeft = async (exceptId) =>
    (await db.query("SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND NOT disabled AND id <> $1", [exceptId])).rows[0].n;

  app.get("/api/users", { config: { perm: "read" } }, async () => {
    const { rows } = await db.query("SELECT * FROM users ORDER BY role, name");
    return { users: rows.map(publicUser), roles: ROLE_TEXT };
  });

  // The generated password is returned exactly once; the user changes it after first login.
  app.post("/api/users", { config: { perm: "users.manage" } }, async (req, reply) => {
    const b = z.object({
      email: z.string().email(), name: z.string().min(2).max(80), role: z.enum(ROLES),
      appScope: z.array(z.string()).optional(), scopeLabel: z.string().max(120).optional(),
    }).parse(req.body);
    if (b.role === "developer" && !b.appScope?.length) return reply.code(400).send({ error: "developers need at least one assigned app" });
    // New admins go through the Control Center: invite as read-only, then promote (approval + TOTP).
    if (b.role === "admin") return reply.code(400).send({ error: "invite as read-only or developer, then promote to Admin (needs approval)" });
    const password = generatePassword();
    const { rows: [u] } = await db.query(
      "INSERT INTO users (email, name, password_hash, role, app_scope, scope_label) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
      [b.email.toLowerCase(), b.name, await hashPassword(password), b.role, b.role === "developer" ? b.appScope : null, b.scopeLabel ?? (b.role === "admin" ? "All applications" : b.role === "readonly" ? "Monitoring" : b.appScope.join(", "))],
    ).catch((e) => { throw e.code === "23505" ? Object.assign(new Error("email already exists"), { statusCode: 409 }) : e; });
    await audit(db, req, "user.invite", u.email, { role: u.role });
    return reply.code(201).send({ user: publicUser(u), password });
  });

  app.patch("/api/users/:id", { config: { perm: "users.manage" } }, async (req, reply) => {
    const b = z.object({ role: z.enum(ROLES).optional(), appScope: z.array(z.string()).nullable().optional(), scopeLabel: z.string().max(120).optional(), disabled: z.boolean().optional(), name: z.string().min(2).max(80).optional() }).parse(req.body);
    const { rows: [u] } = await db.query("SELECT * FROM users WHERE id = $1", [req.params.id]).catch(() => ({ rows: [] }));
    if (!u) return reply.code(404).send({ error: "no such user" });
    const losingAdmin = u.role === "admin" && ((b.role && b.role !== "admin") || b.disabled === true);
    if (losingAdmin && (await adminsLeft(u.id)) === 0) return reply.code(409).send({ error: "can't remove the last admin" });
    if (u.id === req.user.id && b.disabled) return reply.code(409).send({ error: "you can't disable yourself" });
    if (b.role === "admin" && u.role !== "admin") {
      const r = await ctx.automation.request({ kind: "user.promote_admin", title: `Make ${u.name} an Admin`, summary: `${u.email} gets full control: users, restores, VPS deletion, approvals. They must enrol TOTP at next sign-in.`, payload: { userId: u.id }, dedupeKey: `user.promote_admin:${u.id}`, req });
      return reply.code(202).send({ pending: r.status === "pending", approvalId: r.approvalId });
    }
    const role = b.role ?? u.role;
    const scope = role === "developer" ? (b.appScope !== undefined ? b.appScope : u.app_scope) : null;
    if (role === "developer" && !scope?.length) return reply.code(400).send({ error: "developers need at least one assigned app" });
    const { rows: [n] } = await db.query(
      "UPDATE users SET role = $2, app_scope = $3, scope_label = COALESCE($4, scope_label), disabled = COALESCE($5, disabled), name = COALESCE($6, name) WHERE id = $1 RETURNING *",
      [u.id, role, scope, b.scopeLabel ?? null, b.disabled ?? null, b.name ?? null]);
    if (b.disabled || b.role) await db.query("DELETE FROM sessions WHERE user_id = $1", [u.id]);
    await audit(db, req, "user.update", u.email, { role: b.role, disabled: b.disabled, appScope: b.appScope });
    return publicUser(n);
  });

  ctx.automation.register("user.promote_admin", async ({ userId }) => {
    await db.query("UPDATE users SET role = 'admin', app_scope = NULL, scope_label = 'All applications' WHERE id = $1", [userId]);
    await db.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
    return { ok: true };
  });

  app.post("/api/users/:id/reset-mfa", { config: { perm: "users.manage" } }, async (req, reply) => {
    const { rows: [u] } = await db.query("UPDATE users SET totp_enabled = false, totp_secret_enc = NULL, totp_last_counter = NULL WHERE id = $1 RETURNING email", [req.params.id]).catch(() => ({ rows: [] }));
    if (!u) return reply.code(404).send({ error: "no such user" });
    await db.query("DELETE FROM sessions WHERE user_id = $1", [req.params.id]);
    await audit(db, req, "user.reset_mfa", u.email);
    return { ok: true };
  });

  app.post("/api/users/:id/reset-password", { config: { perm: "users.manage" } }, async (req, reply) => {
    const password = generatePassword();
    const { rows: [u] } = await db.query("UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING email", [req.params.id, await hashPassword(password)]).catch(() => ({ rows: [] }));
    if (!u) return reply.code(404).send({ error: "no such user" });
    await db.query("DELETE FROM sessions WHERE user_id = $1", [req.params.id]);
    await audit(db, req, "user.reset_password", u.email);
    return { password };
  });
}
