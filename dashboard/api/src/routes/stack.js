// Software stack picker → generated infra/apps/<project>.compose.yml (from infra/stacks/stack-templates.compose.yml).
import { z } from "zod";
import { audit } from "../lib/audit.js";

export const STACK = {
  web: [
    { name: "Nginx", ver: "nginx 1.26", image: "nginx:1.26-alpine", use: "Fast static files and reverse proxy. Best default for Node, Python, PHP-FPM." },
    { name: "Apache", ver: "httpd 2.4", image: "httpd:2.4-alpine", use: "Classic PHP hosting, .htaccess support. WordPress, Laravel, older sites." },
    { name: "Caddy", ver: "caddy 2.8", image: "caddy:2.8-alpine", use: "Edge proxy in front of everything. Automatic HTTPS certificates." },
  ],
  db: [
    { name: "PostgreSQL", ver: "postgres 16", image: "postgres:16-alpine", use: "Default for new apps. Strong for finance, inventory, analytics." },
    { name: "MySQL", ver: "mysql 8.4 LTS", image: "mysql:8.4", use: "Best for WordPress, Laravel and PHP apps that expect MySQL." },
    { name: "None", ver: "—", image: null, use: "Static site, or the app uses a managed DB like Supabase." },
  ],
  langs: [
    { name: "PHP", ver: "php 8.3-fpm", image: "php:8.3-fpm-alpine", port: 9000, user: "82:82", use: "WordPress, Laravel. Pairs with Apache or Nginx + PHP-FPM." },
    { name: "Python", ver: "python 3.12", image: "python:3.12-slim", port: 8000, user: "1000:1000", use: "FastAPI, Django, AI/ML services like Forex AI and FraudShield." },
    { name: "Node.js", ver: "node 22 LTS", image: "node:22-alpine", port: 3000, user: "node", use: "Next.js, React, Express APIs, WebSockets. Inventra, Vidora." },
    { name: "Ruby", ver: "ruby 3.3", image: "ruby:3.3-slim", port: 3000, user: "1000:1000", use: "Ruby on Rails apps, served with Puma behind Nginx." },
  ],
  git: [{ name: "Git + GitHub", ver: "git 2.43 · GitHub App", use: "Push to main → auto build, test and deploy. Every version kept for rollback." }],
  maintenance: [
    { name: "SSL certificate", what: "Encrypts traffic. Free certificates, renewed automatically.", tool: "Let's Encrypt via Caddy", screen: "domains" },
    { name: "Firewall", what: "Only ports 80, 443 and the VPN are open. Databases stay private.", tool: "UFW + fail2ban", screen: "security" },
    { name: "Backups", what: "Nightly, encrypted, kept on the server and off-site.", tool: "restic → Backblaze B2", screen: "backups" },
    { name: "Updates", what: "Security patches install themselves; app updates need approval.", tool: "unattended-upgrades", screen: "security" },
  ],
};

const pick = z.object({
  project: z.string().regex(/^[a-z][a-z0-9-]{1,38}$/).default("new-project"),
  web: z.enum(["Nginx", "Apache", "Caddy"]),
  db: z.enum(["PostgreSQL", "MySQL", "None"]),
  langs: z.array(z.enum(["PHP", "Python", "Node.js", "Ruby"])).min(1),
});

const slug = (l) => l.toLowerCase().replace(".", "");

export function generateCompose({ project, web, db, langs }) {
  const w = STACK.web.find((x) => x.name === web);
  const L = langs.map((n) => STACK.langs.find((x) => x.name === n));
  const net = project;
  const y = [];
  y.push(`# generated: infra/apps/${project}.compose.yml — review before use`);
  y.push(`# docker compose -p ${project} -f infra/apps/${project}.compose.yml up -d`);
  y.push(`name: ${project}`, "", "x-base: &base", "  restart: unless-stopped", '  security_opt: ["no-new-privileges:true"]', '  logging: { driver: json-file, options: { max-size: "20m", max-file: "5" } }', "", "services:");
  if (web !== "Caddy") {
    y.push(`  ${project}-web:   # ${web} behind the Caddy edge`, "    <<: *base", `    image: ${w.image}`);
    y.push(web === "Apache"
      ? `    volumes: ["./${project}/apache/site.conf:/usr/local/apache2/conf/extra/site.conf:ro", "site_public:/usr/local/apache2/htdocs:ro"]`
      : `    volumes: ["./${project}/nginx/site.conf:/etc/nginx/conf.d/default.conf:ro", "site_public:/var/www/html:ro"]`);
    y.push(`    networks: [edge, ${net}]`, '    deploy: { resources: { limits: { cpus: "0.5", memory: 256M } } }');
  }
  for (const l of L) {
    y.push(`  ${project}-${slug(l.name)}:   # ${l.name} → port ${l.port}`, "    <<: *base", `    image: ${l.image}`, `    env_file: ../env/${project}.env   # chmod 600, never committed`, `    user: "${l.user}"`);
    if (l.name === "PHP") y.push('    volumes: ["site_public:/var/www/html"]');
    y.push(`    networks: [${web === "Caddy" ? "edge, " : ""}${net}]`, '    deploy: { resources: { limits: { cpus: "1", memory: 1G } } }');
  }
  if (db === "PostgreSQL") {
    y.push(`  ${project}-db:   # PostgreSQL · private network, no public port`, "    <<: *base", "    image: postgres:16-alpine",
      '    environment: { POSTGRES_DB: "${DB_NAME}", POSTGRES_USER: "${DB_USER}", POSTGRES_PASSWORD: "${DB_PASSWORD}" }',
      '    volumes: ["pg_data:/var/lib/postgresql/data"]', `    networks: [${net}]`);
  } else if (db === "MySQL") {
    y.push(`  ${project}-db:   # MySQL · private network, no public port · backed up with mysqldump --single-transaction`, "    <<: *base", "    image: mysql:8.4",
      '    environment: { MYSQL_DATABASE: "${DB_NAME}", MYSQL_USER: "${DB_USER}", MYSQL_PASSWORD: "${DB_PASSWORD}", MYSQL_ROOT_PASSWORD: "${DB_ROOT_PASSWORD}" }',
      '    volumes: ["mysql_data:/var/lib/mysql"]', `    labels: { royalman.backup: mysqldump }`, `    networks: [${net}]`);
  }
  y.push("", "networks:", "  edge: { external: true }", `  ${net}: { name: ${net}, internal: true }`);
  const vols = [web !== "Caddy" || L.some((l) => l.name === "PHP") ? "site_public" : null, db === "PostgreSQL" ? "pg_data" : null, db === "MySQL" ? "mysql_data" : null].filter(Boolean);
  if (vols.length) y.push("", "volumes:", ...vols.map((v) => `  ${v}: {}`));
  y.push("", "# deploy: git push origin main  →  build · test · health check · switch");
  return y.join("\n") + "\n";
}

export default async function stackRoutes(app, { ctx }) {
  const { db } = ctx;
  app.get("/api/stack/options", { config: { perm: "read" } }, async () => STACK);

  // Preview only (no side effects), so it's a GET: ?project=shop&web=Nginx&db=MySQL&langs=PHP,Node.js
  app.get("/api/stack/compose", { config: { perm: "read" } }, async (req) =>
    ({ compose: generateCompose(pick.parse({ ...req.query, langs: String(req.query.langs || "").split(",").filter(Boolean) })) }));

  // Creates a draft app with this stack. The first deploy always goes to staging.
  app.post("/api/stack/projects", { config: { perm: "app.create" } }, async (req, reply) => {
    const b = pick.extend({ name: z.string().min(2).max(60), repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/), domain: z.string().optional() }).parse(req.body);
    const primary = STACK.langs.find((l) => l.name === b.langs[0]);
    const compose = generateCompose(b);
    await db.query(
      `INSERT INTO apps (id, name, repo, domain, stack, container_port, stack_config, status) VALUES ($1,$2,$3,$4,$5,$6,$7,'draft')`,
      [b.project, b.name, b.repo, b.domain ?? null, b.langs.join(" + "), primary.port === 9000 ? 80 : primary.port, JSON.stringify({ web: b.web, db: b.db, langs: b.langs, networks: [b.project], compose })],
    ).catch((e) => { throw e.code === "23505" ? Object.assign(new Error(`project ${b.project} already exists`), { statusCode: 409 }) : e; });
    await audit(db, req, "stack.project_create", b.project, { web: b.web, db: b.db, langs: b.langs });
    return reply.code(201).send({ id: b.project, compose });
  });
}
