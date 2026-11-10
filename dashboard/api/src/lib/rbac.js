// Role-based access control. Checked by the API on every request (see app.js preHandler);
// hidden buttons in the UI are never the access control.
//
// admin      everything; MFA required
// developer  deploy / restart / roll back / edit env for assigned apps only
// readonly   read dashboards, logs and alerts; never secrets, never actions

export const ROLES = ["admin", "developer", "readonly"];

export const PERMS = {
  "read": ["admin", "developer", "readonly"],
  "app.deploy": ["admin", "developer"],
  "app.restart": ["admin", "developer"],
  "app.rollback": ["admin", "developer"],
  "app.env.write": ["admin", "developer"],
  "app.stop": ["admin"],
  "app.create": ["admin"],
  "app.settings": ["admin"],
  "db.restore": ["admin"],
  "users.manage": ["admin"],
  "vps.manage": ["admin"],
  "vpn.manage": ["admin"],
  "integrations.manage": ["admin"],
  "gateway.manage": ["admin"],
  "forex.manage": ["admin"],
  "ai.manage": ["admin"],
  "home.manage": ["admin"],
  "domains.check": ["admin", "developer"],
  "approvals.decide": ["admin"],
  "billing.manage": ["admin"],
  "automation.manage": ["admin"],
  "support.reply": ["admin", "developer"], // answer customers in Live chat
  "self": ["admin", "developer", "readonly"], // own profile / own MFA only
};

// Permissions that act on one application honour the developer's app scope.
const APP_SCOPED = new Set(["app.deploy", "app.restart", "app.rollback", "app.env.write"]);

export function can(user, perm, appId) {
  if (!user || user.disabled) return false;
  const roles = PERMS[perm];
  if (!roles || !roles.includes(user.role)) return false;
  if (user.role === "developer" && APP_SCOPED.has(perm)) {
    if (!appId) return false;
    return Array.isArray(user.app_scope) && user.app_scope.includes(appId);
  }
  return true;
}
