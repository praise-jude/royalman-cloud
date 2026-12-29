// "Look around" for a GitHub chat on the website, like VS Code 0.8.0 does in the open folder: the AI asks to search,
// read or list, and this does it in the customer's repository (read-only, with their own token) and returns the text
// that goes back to the AI as WHAT YOU LOOKED AT. Secret files (.env, keys) are never read.
import { SECRET_FILE } from "./codefix.js";

const MAX_SEARCH_FILES = 60;   // files read for one search (smallest first, names that match the words first)
const MAX_HITS = 40;

const clean = (p) => String(p ?? "").replace(/\\/g, "/").replace(/^\.?\//, "").replace(/\/+$/, "").trim();

// gh: createGithub(token); asks: [{ op: "search" | "read" | "list", arg }]. Returns { text, steps: [{ what, n, miss? }] }.
export async function lookInRepo(gh, repo, branch, asks) {
  let tree = null;
  const files = async () => (tree ??= await gh.files(repo, branch));
  const out = [], steps = [];
  for (const a of asks.slice(0, 6)) {
    try {
      if (a.op === "list") {
        const dir = clean(a.arg) === "." ? "" : clean(a.arg);
        const inDir = (await files()).filter((f) => !dir || f.path.startsWith(dir + "/"));
        const names = [...new Set(inDir.map((f) => { const rest = dir ? f.path.slice(dir.length + 1) : f.path; const i = rest.indexOf("/"); return i < 0 ? rest : rest.slice(0, i + 1); }))].sort().slice(0, 200);
        steps.push({ what: `Listed ${dir || "the top folder"}`, n: names.length, ...(names.length ? {} : { miss: true }) });
        out.push(`list: ${dir || "."}\n${names.length ? names.join("\n") : "(no such folder, or nothing CodeFix can read in it)"}`);
      } else if (a.op === "read") {
        const m = /^(.+?)(?::(\d+)(?:-(\d+))?)?$/.exec(clean(a.arg));
        const want = m[1];
        const all = await files();
        const hit = all.find((f) => f.path === want) ?? all.find((f) => f.path.endsWith("/" + want)) ?? null;
        if (!hit || SECRET_FILE.test(want)) {
          steps.push({ what: `Couldn't read ${want}${SECRET_FILE.test(want) ? " (it can hold passwords or keys)" : " (not found)"}`, n: 0, miss: true });
          out.push(`read: ${want}\n(${SECRET_FILE.test(want) ? "a secret file: not sent" : "no such file in the repository"})`);
          continue;
        }
        const lines = (await gh.read(repo, branch, hit.path)).code.split(/\r?\n/);
        const from = m[2] ? Math.max(1, Number(m[2])) : 1, to = Math.min(lines.length, m[3] ? Number(m[3]) : m[2] ? from + 80 : 600);
        steps.push({ what: `Read ${hit.path}${m[2] || lines.length > 600 ? ` (lines ${from}–${to})` : ""}`, n: to - from + 1 });
        out.push(`read: ${hit.path} (lines ${from}-${to} of ${lines.length})\n` + lines.slice(from - 1, to).map((l, i) => `${from + i}| ${l}`).join("\n").slice(0, 40_000));
      } else if (a.op === "search") {
        const q = String(a.arg).slice(0, 120), low = q.toLowerCase();
        const words = low.split(/[^a-z0-9_]+/).filter((w) => w.length >= 3);
        const pool = (await files()).filter((f) => !SECRET_FILE.test(f.path) && (f.size ?? 0) <= 100_000)
          .map((f) => ({ ...f, rank: words.some((w) => f.path.toLowerCase().includes(w)) ? 0 : 1 }))
          .sort((x, y) => x.rank - y.rank || (x.size ?? 0) - (y.size ?? 0)).slice(0, MAX_SEARCH_FILES);
        const hits = [];
        for (let i = 0; i < pool.length && hits.length < MAX_HITS; i += 8) {
          const got = await Promise.all(pool.slice(i, i + 8).map((f) => gh.read(repo, branch, f.path).catch(() => null)));
          for (const g of got) {
            if (!g || !g.code.toLowerCase().includes(low)) continue;
            g.code.split(/\r?\n/).forEach((line, k) => { if (hits.length < MAX_HITS && line.toLowerCase().includes(low)) hits.push(`${g.path}:${k + 1}: ${line.trim().slice(0, 200)}`); });
          }
        }
        const total = (await files()).length;
        steps.push({ what: `Searched the repository for “${q}”`, n: hits.length });
        out.push(`search: ${q}\n${hits.length ? hits.join("\n") : "(nothing found)"}${total > pool.length ? `\n(searched ${pool.length} of ${total} files: the smallest, and those whose names match)` : ""}`);
      }
    } catch (e) {
      steps.push({ what: `Couldn't ${a.op} ${a.arg} (${e.message})`, n: 0, miss: true });
      out.push(`${a.op}: ${a.arg}\n(GitHub error: ${e.message})`);
    }
  }
  return { text: out.join("\n\n"), steps };
}
