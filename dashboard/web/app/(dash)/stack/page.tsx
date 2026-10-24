"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { C, Card, Loading, useActions } from "@/components/ui";
import { useCan } from "@/components/shell";

type Opt = { name: string; ver: string; use: string };

function TileGrid({ opts, isOn, pick }: { opts: Opt[]; isOn: (n: string) => boolean; pick?: (n: string) => void }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(170px,100%),1fr))", gap: 9 }}>
      {opts.map((o) => {
        const on = isOn(o.name);
        return (
          <button key={o.name} className={`tile ${on ? "on" : ""}`} onClick={() => pick?.(o.name)} aria-pressed={on}>
            <span style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 13, fontWeight: 700 }}>{o.name}</span>
              <span style={{ width: 16, height: 16, borderRadius: 5, border: `1px solid ${on ? "rgba(233,185,73,.55)" : "rgba(255,255,255,.08)"}`, background: on ? C.gold : "transparent", color: "var(--on-gold)", fontSize: 10, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center" }}>{on ? "✓" : ""}</span>
            </span>
            <span className="mono" style={{ fontSize: 10.5, color: C.gold }}>{o.ver}</span>
            <span style={{ fontSize: 11.5, lineHeight: 1.45, color: "rgba(236,237,239,.55)" }}>{o.use}</span>
          </button>
        );
      })}
    </div>
  );
}

export default function Stack() {
  const { data: opts, error } = useApi<any>("/api/stack/options");
  const [web, setWeb] = useState("Nginx");
  const [db, setDb] = useState("PostgreSQL");
  const [langs, setLangs] = useState<string[]>(["Node.js"]);
  const q = new URLSearchParams({ project: "new-project", web, db, langs: langs.join(",") }).toString();
  const { data: preview } = useApi<any>(`/api/stack/compose?${q}`);
  const can = useCan();
  const router = useRouter();
  const { setModal, modalEl, toast } = useActions();
  if (!opts) return <Loading error={error} />;

  const toggleLang = (n: string) => setLangs(langs.includes(n) ? (langs.length > 1 ? langs.filter((x) => x !== n) : langs) : [...langs, n]);
  const create = () => setModal({
    title: "Create project with this stack", cta: "Create (staging only)",
    body: `${web} · ${langs.join(" + ")} · ${db === "None" ? "no database" : db}. The compose file is generated for review and the app starts as a draft.`,
    fields: [{ key: "project", label: "Project id", placeholder: "greenfarm-shop" }, { key: "name", label: "Name", placeholder: "Greenfarm Shop" }, { key: "repo", label: "GitHub repo", placeholder: "praise-jude/greenfarm-shop" }, { key: "domain", label: "Domain (optional)" }],
    run: async (v) => {
      await api("POST", "/api/stack/projects", { project: v.project, name: v.name, repo: v.repo, domain: v.domain || undefined, web, db, langs });
      toast(`Project created with ${web} · ${langs.join(" + ")}${db === "None" ? "" : " · " + db} · staging only`);
      router.push(`/apps/${v.project}`);
    },
  });

  const lines: string[] = preview?.compose?.trimEnd().split("\n") ?? [];
  return (
    <div className="screen">
      <div className="lead">Pick the stack for each new project. Everything runs in its own container, so one site can use Apache + PHP + MySQL while another uses Nginx + Node.js + PostgreSQL on the same server.</div>
      {[
        { title: "Web server", desc: "Serves your site or app to visitors.", mode: "Pick one", body: <TileGrid opts={opts.web} isOn={(n) => n === web} pick={setWeb} /> },
        { title: "Database", desc: "Where your project stores its data.", mode: "Pick one", body: <TileGrid opts={opts.db} isOn={(n) => n === db} pick={setDb} /> },
        { title: "Programming language", desc: "Depends on what you're building — mix if needed.", mode: "Pick any", body: <TileGrid opts={opts.langs} isOn={(n) => langs.includes(n)} pick={toggleLang} /> },
        { title: "Version control", desc: "Manage your code and deploy from it.", mode: "Included", body: <TileGrid opts={opts.git} isOn={() => true} /> },
      ].map((g) => (
        <div key={g.title} className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
            <div><div className="title">{g.title}</div><div className="small" style={{ color: "rgba(236,237,239,.5)", marginTop: 3 }}>{g.desc}</div></div>
            <span style={{ fontSize: 10.5, letterSpacing: ".08em", textTransform: "uppercase", color: "rgba(236,237,239,.4)" }}>{g.mode}</span>
          </div>
          {g.body}
        </div>
      ))}

      <Card title="Security & maintenance" note="Always on for every stack — not optional.">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(200px,100%),1fr))", gap: 9, marginTop: 2 }}>
          {opts.maintenance.map((x: any) => (
            <Link key={x.name} href={`/${x.screen}`} className="tile" style={{ color: "var(--text)" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 700 }}><span className="dot" style={{ background: C.ok }} />{x.name}</span>
              <span style={{ fontSize: 11.5, lineHeight: 1.45, color: "rgba(236,237,239,.55)" }}>{x.what}</span>
              <span className="mono" style={{ fontSize: 10.5, color: "rgba(236,237,239,.4)" }}>{x.tool}</span>
            </Link>
          ))}
        </div>
      </Card>

      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
          <div><div className="title">Your stack</div><div className="small" style={{ color: "rgba(236,237,239,.5)", marginTop: 3 }}>{[web, langs.join(" + "), db === "None" ? "no database" : db, "Git"].join(" · ")}</div></div>
          {can("app.create") && <button className="btn primary" onClick={create}>Create project with this stack</button>}
        </div>
        <div className="code">
          {lines.map((l, i) => <div key={i} style={{ color: l.startsWith("#") ? "rgba(236,237,239,.35)" : /^  \S.*:\s+#/.test(l) ? C.gold : "rgba(236,237,239,.8)" }}>{l || " "}</div>)}
        </div>
      </div>
      {modalEl}
    </div>
  );
}
