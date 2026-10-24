// Starts one app process detached from whoever called it, prints its pid and exits.
// Because this launcher exits at once, the app is not part of the API's process tree: restarting the API
// (or the supervisor, which stops whole trees) never takes the hosted apps down with it.
// Input on stdin: { cwd, cmd, env, log } — cmd runs through cmd.exe, output is appended to `log`.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const spec = JSON.parse(input);
fs.mkdirSync(path.dirname(spec.log), { recursive: true });
const out = fs.openSync(spec.log, "a");
fs.writeSync(out, `\n=== ${new Date().toISOString()} start: ${spec.cmd}\n`);
const child = spawn("cmd.exe", ["/d", "/s", "/c", `"${spec.cmd}"`], { cwd: spec.cwd, env: spec.env, detached: true, stdio: ["ignore", out, out], windowsHide: true, windowsVerbatimArguments: true });
child.unref();
process.stdout.write(String(child.pid));
