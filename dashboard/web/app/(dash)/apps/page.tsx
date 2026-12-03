"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, fmtBytes, fmtPct, useApi } from "@/lib/api";
import { C, Loading, STATUS_COLOR, Status, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

const COLS = "minmax(150px,2fr) minmax(0,1.4fr) 64px 72px 96px";

export default function Apps() {
  const { data, error } = useApi<any[]>("/api/apps", { interval: 15000 });
  const can = useCan();
  const router = useRouter();
  const { setModal, modalEl, toast } = useActions();
  const newApp = () => setModal({
    title: "New application", cta: "Create draft",
    body: "Pick a GitHub repo and branch. Set env vars on the app page, then press Deploy once — after that every push to the branch deploys by itself. The app id becomes its address: <id>.royalmancloud.com.",
    fields: [
      { key: "id", label: "App id (lowercase, dashes)", placeholder: "my-shop" }, { key: "name", label: "Name", placeholder: "My Shop" },
      { key: "repo", label: "GitHub repo", placeholder: "praise-jude/my-shop" }, { key: "branch", label: "Branch", placeholder: "main" },
      { key: "stack", label: "Stack", options: ["Node.js", "Python", "PHP", "Ruby", "Static"] }, { key: "port", label: "Container port", placeholder: "3000" },
      { key: "health", label: "Health check path", placeholder: "/" }, { key: "domain", label: "Own domain (optional)", placeholder: "shop.example.com" },
      { key: "build", label: "Build command (optional)", placeholder: "npm run build" }, { key: "start", label: "Start command (optional)", placeholder: "npm start" },
    ],
    run: async (v) => {
      await api("POST", "/api/apps", { id: v.id, name: v.name, repo: v.repo, branch: v.branch || "main", stack: v.stack || "Node.js", container_port: Number(v.port) || (v.stack === "Static" ? 8080 : 3000), health_path: v.health || "/", domain: v.domain || undefined, build_cmd: v.build || undefined, start_cmd: v.start || undefined });
      toast("App created · press Deploy to put it live");
      router.push(`/apps/${v.id}`);
    },
  });

  return (
    <div className="screen" style={{ gap: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div className="lead">Each app runs in its own container, network, env file and database credentials.</div>
        {can("app.create") && <button className="btn primary" style={{ height: 36 }} onClick={newApp}>+ New application</button>}
      </div>
      <div className="card flush">
        <div className="thead" style={{ display: "grid", gridTemplateColumns: COLS, gap: 12 }}><span>Application</span><span>Domain</span><span>CPU</span><span>RAM</span><span>Status</span></div>
        {!data && <Loading error={error} />}
        {data?.map((a) => (
          <Link key={a.id} href={a.href ?? `/apps/${a.id}`} className="trow collapse" style={{ gridTemplateColumns: COLS, color: "var(--text)" }}>
            <span style={{ minWidth: 0 }}><span style={{ display: "block", fontSize: 13, fontWeight: 600 }}>{a.name}</span><span className="mono note">{a.stack} · {a.branch}</span></span>
            <span style={{ fontSize: 12, color: "rgba(236,237,239,.7)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{a.domain ?? "—"}</span>
            <span className="mono" style={{ fontSize: 12 }}>{fmtPct(a.cpuPct)}</span>
            <span className="mono" style={{ fontSize: 12 }}>{fmtBytes(a.memBytes)}</span>
            <Status color={STATUS_COLOR[a.status] ?? C.dim}>{a.statusLabel}</Status>
          </Link>
        ))}
      </div>
      {modalEl}
    </div>
  );
}
