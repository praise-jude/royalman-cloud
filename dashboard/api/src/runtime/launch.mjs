// Starts one app process detached from whoever called it, prints its pid and exits.
// Because this launcher exits at once, the app is not part of the API's process tree: restarting the API
// (or the supervisor, which stops whole trees) never takes the hosted apps down with it.
// Input on stdin: { cwd, cmd, env, log } — cmd runs through the shell (cmd.exe / sh), output is appended to `log`.
// Windows: Node's own detached spawn can't hide the app's console (a visible "next-server" window that stops the app
// if closed), so PowerShell's Start-Process starts it in a hidden console; that process is outside this launcher's job.
// Linux: a detached `sh -c` in its own process group (pid = group id, so the runtime can stop the whole group).
// The API's systemd unit uses KillMode=process, so restarting the API leaves the apps running.
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const spec = JSON.parse(input);
fs.mkdirSync(path.dirname(spec.log), { recursive: true });
fs.appendFileSync(spec.log, `\n=== ${new Date().toISOString()} start: ${spec.cmd}\n`);

if (process.platform !== "win32") {
  const out = fs.openSync(path.resolve(spec.log), "a");
  const child = spawn("/bin/sh", ["-c", spec.cmd], { cwd: path.resolve(spec.cwd), env: spec.env, detached: true, stdio: ["ignore", out, out] });
  child.unref();
  process.stdout.write(String(child.pid || ""));
  process.exit(0);
}
// cmd, log and cwd travel as environment variables (removed before the app starts), so nothing needs escaping.
const ps = `$ProgressPreference = "SilentlyContinue"; $c = $env:RM_LAUNCH_CMD; $l = $env:RM_LAUNCH_LOG; $d = $env:RM_LAUNCH_CWD
Remove-Item Env:RM_LAUNCH_CMD, Env:RM_LAUNCH_LOG, Env:RM_LAUNCH_CWD
(Start-Process cmd.exe -ArgumentList "/d /s /c \`"$c >> \`"$l\`" 2>&1\`"" -WorkingDirectory $d -WindowStyle Hidden -PassThru).Id`;
// Start-Process refuses an environment holding one name twice in different case (SystemRoot/SYSTEMROOT): keep the first.
const env = {};
for (const [k, v] of Object.entries({ ...spec.env, RM_LAUNCH_CMD: spec.cmd, RM_LAUNCH_LOG: path.resolve(spec.log), RM_LAUNCH_CWD: path.resolve(spec.cwd) })) {
  if (!Object.keys(env).some((e) => e.toLowerCase() === k.toLowerCase())) env[k] = v;
}
const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")], { env, encoding: "utf8", windowsHide: true });
process.stderr.write(r.stderr || "");
process.stdout.write(String(Number((r.stdout || "").trim()) || ""));
