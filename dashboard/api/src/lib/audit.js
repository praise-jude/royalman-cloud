// Every dashboard action is written to the audit log. Never put secret values in `detail`.
export async function audit(db, req, action, target, detail) {
  const u = req?.user;
  await db.query(
    "INSERT INTO audit_log (user_id, actor, action, target, detail, ip) VALUES ($1, $2, $3, $4, $5, $6)",
    [u?.id ?? null, u ? u.name : "system", action, target ?? null, detail ? JSON.stringify(detail) : null, req?.ip ?? null],
  );
}
