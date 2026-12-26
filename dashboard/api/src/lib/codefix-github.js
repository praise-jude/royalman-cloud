// CodeFix on GitHub: with the customer's own token (a fine-grained token for the repositories they choose, with
// Contents and Pull requests read & write), CodeFix lists their repositories and files, reads the files they pick, and
// opens a pull request with the fix on a new branch. Nothing is ever written to their main branch: they review and merge.
// "Build a website" is the one exception: CodeFix creates a NEW repository for it, puts the site in, and switches on
// GitHub Pages (free hosting at <login>.github.io/<name>) — no existing repository is touched.
const API = "https://api.github.com";
const TEXT_FILE = /\.(php|phtml|js|jsx|mjs|cjs|ts|tsx|vue|svelte|py|rb|go|java|kt|kts|swift|dart|cs|c|cc|cpp|h|hpp|rs|sql|html?|css|scss|sass|less|json|ya?ml|toml|ini|env\.example|xml|sh|bash|ps1|md|txt|twig|blade\.php|liquid|astro|gradle|properties)$/i;
const SKIP_DIR = /(^|\/)(node_modules|vendor|\.git|dist|build|\.next|out|coverage|__pycache__|\.venv|venv|bower_components|wp-includes|wp-admin)\//;

export function createGithub(token, fetchImpl = fetch) {
  async function gh(method, path, body, { raw = false } = {}) {
    const res = await fetchImpl(`${API}${path}`, { method, signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "Royalman-CodeFix", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const j = await res.json().catch(() => ({}));
    if (!res.ok && raw) throw Object.assign(new Error(j.message ?? String(res.status)), { status: res.status, statusCode: 400 });
    if (!res.ok) {
      const msg = res.status === 401 ? "GitHub refused the token — it may have expired; connect GitHub again"
        : res.status === 403 || res.status === 404 ? "GitHub says this token can't reach that repository — give the token access to it (Contents and Pull requests: read and write)"
        : `GitHub: ${j.message ?? res.status}`;
      throw Object.assign(new Error(msg), { statusCode: res.status === 401 ? 401 : 400 });
    }
    return j;
  }
  const enc = (p) => p.split("/").map(encodeURIComponent).join("/");
  return {
    me: async () => (await gh("GET", "/user")).login,
    async repos() {
      const list = await gh("GET", "/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member");
      return list.map((r) => ({ name: r.full_name, private: r.private, branch: r.default_branch, pushedAt: r.pushed_at }));
    },
    async files(repo, branch) {
      const t = await gh("GET", `/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
      return t.tree.filter((x) => x.type === "blob" && TEXT_FILE.test(x.path) && !SKIP_DIR.test(`${x.path}`) && (x.size ?? 0) <= 200_000)
        .map((x) => ({ path: x.path, size: x.size })).slice(0, 3000);
    },
    async read(repo, branch, path) {
      const f = await gh("GET", `/repos/${repo}/contents/${enc(path)}?ref=${encodeURIComponent(branch)}`);
      if (f.type !== "file" || f.encoding !== "base64") throw Object.assign(new Error(`${path} isn't a text file`), { statusCode: 400 });
      return { path, code: Buffer.from(f.content, "base64").toString("utf8"), sha: f.sha };
    },
    // A new public repository with a first commit (GitHub Pages on free accounts needs a public repository).
    async createRepo(name, description) {
      try {
        const r = await gh("POST", "/user/repos", { name, description: description.slice(0, 300), private: false, auto_init: true, has_wiki: false }, { raw: true });
        return { repo: r.full_name, branch: r.default_branch || "main", url: r.html_url, owner: r.owner?.login };
      } catch (e) {
        if (e.status === 422) throw Object.assign(new Error(`you already have a repository called ${name} — choose another name`), { statusCode: 400 });
        if (e.status === 401) throw Object.assign(new Error("GitHub refused the token — it may have expired; connect GitHub again"), { statusCode: 401 });
        throw Object.assign(new Error("GitHub didn't let this token create a repository. Make a new token with Repository access: All repositories, and Administration, Contents, Pages and Pull requests set to Read and write, then connect GitHub again"), { statusCode: 400 });
      }
    },
    // Puts files straight on a branch (only used for a repository CodeFix just created).
    async putFiles(repo, branch, files, message) {
      for (const f of files) {
        let sha;
        for (let i = 0; i < 3; i++) { // a brand-new repository can take a moment to accept writes
          try {
            sha ??= await gh("GET", `/repos/${repo}/contents/${enc(f.path)}?ref=${encodeURIComponent(branch)}`, undefined, { raw: true }).then((x) => x.sha).catch(() => undefined);
            await gh("PUT", `/repos/${repo}/contents/${enc(f.path)}`, { message: `${message}: ${f.path}`, content: Buffer.from(f.code, "utf8").toString("base64"), branch, ...(sha ? { sha } : {}) }, { raw: true });
            break;
          } catch (e) { if (i === 2) throw Object.assign(new Error(`GitHub didn't accept ${f.path} (${e.message})`), { statusCode: 400 }); await new Promise((r) => setTimeout(r, 1500)); }
        }
      }
    },
    // GitHub Pages from the branch's top folder; null when the token can't switch it on (the files are still there).
    async enablePages(repo, branch) {
      try {
        const p = await gh("POST", `/repos/${repo}/pages`, { build_type: "legacy", source: { branch, path: "/" } }, { raw: true });
        return p.html_url ?? null;
      } catch (e) {
        if (e.status === 409) return (await gh("GET", `/repos/${repo}/pages`, undefined, { raw: true }).catch(() => ({}))).html_url ?? null; // already on
        return null;
      }
    },
    // A new branch from the base, one commit per changed file, and the pull request.
    async pullRequest(repo, base, files, { title, body, shas = {} }) {
      const head = (await gh("GET", `/repos/${repo}/git/ref/heads/${encodeURIComponent(base)}`)).object.sha;
      const branch = `codefix/${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 8)}`;
      await gh("POST", `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: head });
      for (const f of files) {
        let sha = shas[f.path];
        if (sha === undefined) sha = await gh("GET", `/repos/${repo}/contents/${enc(f.path)}?ref=${encodeURIComponent(base)}`).then((x) => x.sha).catch(() => undefined);
        await gh("PUT", `/repos/${repo}/contents/${enc(f.path)}`, { message: `CodeFix: ${f.path}`, content: Buffer.from(f.code, "utf8").toString("base64"), branch, ...(sha ? { sha } : {}) });
      }
      const pr = await gh("POST", `/repos/${repo}/pulls`, { title, head: branch, base, body });
      return { url: pr.html_url, number: pr.number, branch };
    },
  };
}
