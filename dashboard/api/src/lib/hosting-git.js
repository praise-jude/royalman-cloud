// Deploy a hosting website from GitHub: the API side. hostctl's git_deploy does the clone and the swap on the
// server; here we read a branch's newest commit (to know when to deploy) and tidy up what customers type in.
import { isGitBranch, isGitDir, isGitRepo } from "./hosting-config.js";

// "https://github.com/ada/shop.git", "github.com/ada/shop", "git@github.com:ada/shop.git" or "ada/shop" → "ada/shop".
export function normaliseRepo(input) {
  let r = String(input ?? "").trim();
  r = r.replace(/^git@github\.com:/i, "").replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "");
  r = r.replace(/\.git$/i, "").replace(/\/+$/, "");
  r = r.split(/[?#]/)[0].split("/").slice(0, 2).join("/");
  return isGitRepo(r) ? r : null;
}
export const normaliseDir = (d) => {
  const s = String(d ?? "").trim().replace(/^\.?\/+/, "").replace(/\/+$/, "");
  return isGitDir(s) ? s : null;
};
export const normaliseBranch = (b) => { const s = String(b ?? "").trim() || "main"; return isGitBranch(s) ? s : null; };

const gitError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

// The newest commit on a branch, the way `git ls-remote` reads it (GitHub's smart-HTTP refs list: no API rate
// limit, and the token goes in a header, never a URL). Throws a message a customer can act on.
export async function remoteHead(repo, branch, token = null, { fetchImpl = fetch } = {}) {
  const headers = { "user-agent": "git/2.43.0 (Royalman hosting)", accept: "*/*" };
  if (token) headers.authorization = "Basic " + Buffer.from(`x-access-token:${token}`).toString("base64");
  let res;
  try { res = await fetchImpl(`https://github.com/${repo}.git/info/refs?service=git-upload-pack`, { headers, redirect: "follow", signal: AbortSignal.timeout(15000) }); }
  catch { throw gitError("we couldn't reach GitHub just now — try again in a minute", 502); }
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw gitError(token ? `GitHub didn't accept the token for ${repo} — make sure it can read this repository's contents` : `we can't see ${repo} — check the name, or if it's private add a read-only token`);
  }
  if (!res.ok) throw gitError(`GitHub answered ${res.status} — try again in a minute`, 502);
  const text = await res.text();
  const esc = branch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`([0-9a-f]{40}) refs/heads/${esc}(?:\\x00|\\n)`).exec(text);
  if (!m) throw gitError(`there's no branch "${branch}" in ${repo}`);
  return m[1];
}
