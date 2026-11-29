// Deploy from GitHub: what a repository needs, worked out from its files (pure — hostctl.mjs reads the files as the
// customer and passes them in). The customer's own settings in the panel always win over what is detected here.
//   static  files served by nginx (a plain site, PHP, or a built React/Vue/Astro… site's output folder)
//   node    a Node.js server (Next.js, Nuxt, Express…), run as a service behind nginx on $PORT
//   python  a Python server (Flask, FastAPI, Django…) in its own .venv, run the same way
const has = (deps, ...names) => names.some((n) => Object.hasOwn(deps, n));
export const PYTHON = "python3.12";

// Package manager from the lock file, and how to run its commands.
function manager(files) {
  if (files.has("pnpm-lock.yaml")) return { name: "pnpm", install: "npx --yes pnpm@9 install --frozen-lockfile", run: (s) => `npx --yes pnpm@9 run ${s}` };
  if (files.has("yarn.lock")) return { name: "yarn", install: "npx --yes yarn@1 install --frozen-lockfile --non-interactive", run: (s) => `npx --yes yarn@1 run ${s}` };
  if (files.has("package-lock.json") || files.has("npm-shrinkwrap.json")) return { name: "npm", install: "npm ci --no-audit --no-fund", run: (s) => `npm run ${s}` };
  return { name: "npm", install: "npm install --no-audit --no-fund", run: (s) => `npm run ${s}` };
}

// Procfile "web: <command>" (the Heroku convention many projects already have).
export const procfileWeb = (text) => /^web:\s*(.+)$/m.exec(String(text ?? ""))?.[1]?.trim().slice(0, 500) || null;

/**
 * files: Set of the names at the top of the repo; pkg: parsed package.json or null; extra: { procfile, nextConfig, requirements }
 * Returns { runtime, framework, install, build, start, out } — out is a folder to look for after the build ("" = whole repo,
 * null = find it), start only for node/python.
 */
export function detect(files, pkg, extra = {}) {
  const web = procfileWeb(extra.procfile);
  if (pkg) {
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    const scripts = pkg.scripts ?? {};
    const pm = manager(files);
    const build = scripts.build ? pm.run("build") : "";
    const start = web || (scripts.start ? pm.run("start") : "");
    const node = (framework, startCmd) => ({ runtime: "node", framework, install: pm.install, build, start: web || startCmd, out: "" });
    const stat = (framework, out) => ({ runtime: "static", framework, install: pm.install, build, start: "", out: build ? out : "" });
    if (has(deps, "next")) {
      if (/output\s*:\s*["'`]export["'`]/.test(String(extra.nextConfig ?? ""))) return stat("Next.js (static export)", "out");
      return node("Next.js", scripts.start ? pm.run("start") : "npx next start -H 127.0.0.1 -p $PORT");
    }
    if (has(deps, "nuxt", "nuxt3")) {
      if (/\bnuxt\s+generate\b/.test(scripts.build ?? "") || /\bnuxi\s+generate\b/.test(scripts.build ?? "")) return stat("Nuxt (static)", ".output/public");
      return node("Nuxt", "node .output/server/index.mjs");
    }
    if (has(deps, "@sveltejs/kit")) {
      if (has(deps, "@sveltejs/adapter-node")) return node("SvelteKit", "node build");
      return stat("SvelteKit", "build");
    }
    if (has(deps, "@remix-run/serve", "@react-router/serve")) return node("Remix", start || pm.run("start"));
    if (has(deps, "astro")) return has(deps, "@astrojs/node") ? node("Astro (server)", "node ./dist/server/entry.mjs") : stat("Astro", "dist");
    if (has(deps, "gatsby")) return stat("Gatsby", "public");
    if (has(deps, "@angular/core")) return stat("Angular", null);
    if (has(deps, "react-scripts")) return stat("Create React App", "build");
    if (has(deps, "@docusaurus/core")) return stat("Docusaurus", "build");
    if (has(deps, "vitepress")) return stat("VitePress", null);
    if (has(deps, "@11ty/eleventy")) return stat("Eleventy", "_site");
    if (has(deps, "@vue/cli-service")) return stat("Vue", "dist");
    if (has(deps, "vite")) return stat("Vite", "dist");
    // A server (Express, Fastify, NestJS, Hono…). Otherwise a build makes website files (a start script like
    // "sirv public" only serves them); a start script with no build is an app.
    const server = has(deps, "express", "fastify", "koa", "@nestjs/core", "hono", "@hapi/hapi");
    if (server || (start && !build) || web) {
      const main = pkg.main && /^[\w./-]+\.(c|m)?js$/.test(pkg.main) ? `node ${pkg.main}` : files.has("server.js") ? "node server.js" : files.has("index.js") ? "node index.js" : files.has("app.js") ? "node app.js" : "";
      return node(has(deps, "@nestjs/core") ? "NestJS" : has(deps, "fastify") ? "Fastify" : has(deps, "express") ? "Express" : "Node.js", start || main);
    }
    if (build) return stat("Node.js build", null);
    return { runtime: "static", framework: "Static site", install: "", build: "", start: "", out: "" };
  }
  const py = files.has("requirements.txt") || files.has("pyproject.toml") || files.has("manage.py");
  if (py) {
    const req = String(extra.requirements ?? "").toLowerCase();
    const install = `${PYTHON} -m venv .venv && .venv/bin/pip install --no-cache-dir --disable-pip-version-check ${files.has("requirements.txt") ? "-r requirements.txt" : "."}`;
    const entry = ["app", "main", "wsgi", "server"].find((n) => files.has(`${n}.py`)) ?? "app";
    let framework = "Python", start = web;
    if (files.has("manage.py")) { framework = "Django"; start ||= "python manage.py runserver 127.0.0.1:$PORT --noreload"; }
    else if (/\bfastapi\b/.test(req)) { framework = "FastAPI"; start ||= `uvicorn ${entry}:app --host 127.0.0.1 --port $PORT`; }
    else if (/\bflask\b/.test(req)) { framework = "Flask"; start ||= /\bgunicorn\b/.test(req) ? `gunicorn -b 127.0.0.1:$PORT ${entry}:app` : `flask --app ${entry} run --host 127.0.0.1 --port $PORT`; }
    else start ||= `python ${entry}.py`;
    return { runtime: "python", framework, install, build: "", start, out: "" };
  }
  if (web) return { runtime: "node", framework: "Procfile", install: "", build: "", start: web, out: "" };
  return { runtime: "static", framework: files.has("index.php") ? "PHP" : "Static site", install: "", build: "", start: "", out: "" };
}

// Settings from the panel over what was detected. mode: auto | static | app; dir: the folder to publish ("" = detect).
export function plan(detected, { mode = "auto", install = "", build = "", start = "", dir = "" } = {}) {
  const p = { ...detected };
  if (install) p.install = install;
  if (build) p.build = build;
  if (start) p.start = start;
  if (mode === "static" && p.runtime !== "static") { p.runtime = "static"; p.start = ""; if (p.out === "") p.out = p.build ? null : ""; }
  if (mode === "app" && p.runtime === "static") { p.runtime = detected.install.startsWith(PYTHON) ? "python" : "node"; p.out = ""; }
  if (dir) p.out = dir;
  if (p.runtime !== "static") p.out = "";
  return p;
}

// Folders a static build usually ends up in, best first.
export const OUTPUT_GUESSES = ["dist", "build", "out", "_site", "public", ".output/public", "docs/.vitepress/dist"];

// The env file a build sources (as the customer, mode 600, removed straight after): export KEY='value'.
export const shellEnv = (env = {}) => Object.entries(env).map(([k, v]) => `export ${k}='${String(v).replace(/'/g, "'\\''")}'`).join("\n") + "\n";

// Keeps the end of a long build log (the error is nearly always there) and anything that looks like the token out.
export function trimLog(text, secrets = [], max = 60_000) {
  let t = String(text ?? "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r(?!\n)/g, "\n");
  for (const s of secrets) if (s && s.length >= 8) t = t.split(s).join("••••");
  return t.length > max ? `… (start of the log cut)\n${t.slice(-max)}` : t;
}
