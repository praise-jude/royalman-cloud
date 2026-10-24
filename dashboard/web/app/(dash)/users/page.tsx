"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { BADGE, Loading, useActions } from "@/components/ui";
import { useCan, useMe } from "@/components/shell";

const ROLE: Record<string, [string, string]> = { admin: ["gold", "Admin"], developer: ["ok", "Developer"], readonly: ["dim", "Read-only"] };
const ini = (n: string) => n.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

export default function Users() {
  const { data, error, reload } = useApi<any>("/api/users");
  const can = useCan();
  const me = useMe();
  const { setModal, modalEl, toast, report } = useActions();
  const [secret, setSecret] = useState<{ who: string; password: string } | null>(null);
  if (!data) return <Loading error={error} />;
  const manage = can("users.manage");

  const invite = () => setModal({
    title: "Invite a user", cta: "Create account",
    body: "A one-time password is generated and shown once. Admins must set up two-factor at first sign-in; admin promotion needs approval.",
    fields: [{ key: "name", label: "Name" }, { key: "email", label: "Email", type: "email" }, { key: "role", label: "Role", options: ["developer", "readonly"] }, { key: "apps", label: "Assigned apps for developers (comma-separated ids)", placeholder: "forex, vidora" }],
    run: async (v) => {
      const r = await api("POST", "/api/users", { name: v.name, email: v.email, role: v.role || "readonly", appScope: v.apps ? v.apps.split(",").map((s) => s.trim()).filter(Boolean) : undefined });
      setSecret({ who: r.user.email, password: r.password });
      reload();
    },
  });
  const edit = (u: any) => setModal({
    title: `Edit ${u.name}`, cta: "Save",
    body: "Role changes sign the user out everywhere. Making someone Admin waits for approval in the Control Center.",
    fields: [{ key: "role", label: "Role", options: ["admin", "developer", "readonly"] }, { key: "apps", label: "Assigned apps (developers)", placeholder: (u.appScope ?? []).join(", ") }],
    run: async (v) => {
      const body: any = {};
      if (v.role) body.role = v.role;
      if (v.apps) body.appScope = v.apps.split(",").map((s) => s.trim()).filter(Boolean);
      report(await api("PATCH", `/api/users/${u.id}`, body), "Saved");
      reload();
    },
  });
  const act = (u: any, path: string, done: string, danger = true) => setModal({
    title: `${done.split(" ")[0]} — ${u.name}?`, cta: "Confirm", danger, body: path === "reset-password" ? "A new one-time password is generated and shown once. All their sessions end." : path === "reset-mfa" ? "Their authenticator is removed; they enrol again at next sign-in. All their sessions end." : "",
    run: async () => {
      if (path === "disable" || path === "enable") await api("PATCH", `/api/users/${u.id}`, { disabled: path === "disable" });
      else { const r = await api("POST", `/api/users/${u.id}/${path}`, {}); if (r.password) setSecret({ who: u.email, password: r.password }); }
      toast(done); reload();
    },
  });

  return (
    <div className="screen" style={{ gap: 14 }}>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button className="btn" onClick={() => setModal({
          title: "Change my password", cta: "Change password",
          body: "At least 12 characters. Your other signed-in sessions are signed out.",
          fields: [{ key: "current", label: "Current password", type: "password" }, { key: "next", label: "New password", type: "password" }, { key: "again", label: "New password again", type: "password" }],
          run: async (v) => {
            if (v.next !== v.again) throw new Error("the new passwords don't match");
            await api("POST", "/api/auth/password", { current: v.current, next: v.next });
            toast("Password changed");
          },
        })}>Change my password</button>
        {manage && <button className="btn primary" onClick={invite}>+ Invite user</button>}
      </div>
      {secret && (
        <div className="card gold">
          <div className="title">One-time password for {secret.who}</div>
          <div className="code" style={{ marginTop: 8, userSelect: "all" }}><div>{secret.password}</div></div>
          <div className="note" style={{ marginTop: 8 }}>Send it over a secure channel. It isn't stored and won't be shown again.</div>
          <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setSecret(null)}>Done</button>
        </div>
      )}
      <div className="card flush">
        {data.users.map((u: any) => {
          const [k, label] = ROLE[u.role];
          return (
            <div key={u.id} className="row" style={{ padding: "12px 16px", opacity: u.disabled ? 0.5 : 1 }}>
              <span style={{ width: 32, height: 32, borderRadius: "50%", background: "rgba(233,185,73,.15)", color: "var(--gold)", fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>{ini(u.name)}</span>
              <span style={{ flex: 1, minWidth: 160 }}><span style={{ display: "block", fontSize: 13, fontWeight: 600 }}>{u.name}{u.disabled && " · disabled"}</span><span className="note" style={{ marginTop: 1 }}>{u.email} · {u.totpEnabled ? "MFA on" : u.role === "admin" ? "MFA pending" : "MFA off"}</span></span>
              <span className="small" style={{ color: "rgba(236,237,239,.6)", minWidth: 120 }}>{u.scopeLabel}</span>
              <span className="tag" style={{ height: 24, padding: "0 9px", fontSize: 11, background: BADGE[k][0], color: BADGE[k][1] }}>{label}</span>
              {manage && u.id !== me.user.id && <span style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                <button className="btn sm" onClick={() => edit(u)}>Edit</button>
                <button className="btn sm" onClick={() => act(u, "reset-password", "Password reset", false)}>Reset password</button>
                {u.totpEnabled && <button className="btn sm" onClick={() => act(u, "reset-mfa", "MFA reset")}>Reset MFA</button>}
                <button className="btn sm danger" onClick={() => act(u, u.disabled ? "enable" : "disable", u.disabled ? "Enabled" : "Disabled", !u.disabled)}>{u.disabled ? "Enable" : "Disable"}</button>
              </span>}
            </div>
          );
        })}
      </div>
      <div className="grid g220">
        {data.roles.map((r: any) => <div key={r.id} className="card" style={{ padding: "14px 16px" }}><div style={{ fontSize: 13, fontWeight: 700 }}>{r.name}</div><div className="small" style={{ color: "rgba(236,237,239,.55)", marginTop: 5, lineHeight: 1.5 }}>{r.can}</div></div>)}
      </div>
      <div className="footnote">Permissions are enforced by the API on every request — hidden buttons are never the access control.</div>
      {modalEl}
    </div>
  );
}
