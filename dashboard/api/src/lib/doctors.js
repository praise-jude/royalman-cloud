// The four Support Centre doctors in one place, so the public page and the admin screen run exactly the same checks.
import { runEmailDoctor } from "./email-doctor.js";
import { runApiDoctor } from "./api-doctor.js";
import { runWebGuard, runSpeedDoctor } from "./web-doctors.js";
import { publicNet } from "./seo-scan.js";

export const DOCTORS = {
  email: { label: "Email Doctor", fix: "email-doctor-fix", run: (t, ctx) => runEmailDoctor(t, { resolver: ctx.checkResolver }) },
  api: { label: "API Doctor", fix: "api-doctor-fix", run: (t, ctx) => runApiDoctor(t, { net: ctx.checkNet ?? publicNet() }) },
  security: { label: "WebGuard", fix: "webguard-fix", run: (t, ctx) => runWebGuard(t, { net: ctx.checkNet ?? publicNet() }) },
  speed: { label: "Speed Booster", fix: "speed-booster-fix", run: (t, ctx) => runSpeedDoctor(t, { net: ctx.checkNet ?? publicNet() }) },
};
export const KINDS = Object.keys(DOCTORS);

export function runDoctor(kind, target, ctx) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error("The check took too long. Please try again.")), 90_000); timer.unref?.(); });
  return Promise.race([DOCTORS[kind].run(target, ctx), late]).finally(() => clearTimeout(timer));
}
