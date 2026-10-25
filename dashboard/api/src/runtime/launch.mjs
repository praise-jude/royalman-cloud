// Starts one app process detached from whoever called it, prints its pid and exits.
// Because this launcher exits at once, the app is not part of the API's process tree: restarting the API
// (or the supervisor, which stops whole trees) never takes the hosted apps down with it.
// Input on stdin: { cwd, cmd, env, log } — cmd runs through cmd.exe, output is appended to `log`.
// Node's own detached spawn can't hide the app's console on Windows (a visible "next-server" window that stops the app
// if closed), so PowerShell's Start-Process starts it in a hidden console; that process is outside this launcher's job.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const spec = JSON.parse(input);
fs.mkdirSync(path.dirname(spec.log), { recursive: true });
fs.appendFileSync(spec.log, `\n=== ${new Date().toISOString()} start: ${spec.cmd}\n`);
// cmd, log and cwd travel as environment variables (removed before the app starts), so nothing needs escaping.
const ps = `$ProgressPreference = "SilentlyContinue"; $c = $env:RM_LAUNCH_CMD; $l = $env:RM_LAUNCH_LOG; $d = $env:RM_LAUNCH_CWD
Remove-Item Env:RM_LAUNCH_CMD, Env:RM_LAUNCH_LOG, Env:RM_LAUNCH_CWD
(Start-Process cmd.exe -ArgumentList "/d /s /c \`"$c >> \`"$l\`" 2>&1\`"" -WorkingDirectory $d -WindowStyle Hidden -PassThru).Id`;
const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")],
  { env: { ...spec.env, RM_LAUNCH_CMD: spec.cmd, RM_LAUNCH_LOG: spec.log, RM_LAUNCH_CWD: spec.cwd }, encoding: "utf8", windowsHide: true });
process.stderr.write(r.stderr || "");
process.stdout.write(String(Number((r.stdout || "").trim()) || ""));
