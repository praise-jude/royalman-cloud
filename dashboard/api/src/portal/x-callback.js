// X sends the admin back here after "Connect X" (Admin → Marketing). Lives on the portal because that is the address registered
// in the X app. Only a connect attempt started by a signed-in admin has a valid one-time state; nothing else is accepted.
import { xAbort, xFinish } from "../lib/marketing.js";

export default async function xCallbackRoutes(app, { ctx }) {
  const back = (reply, q, to) => reply.redirect(`${to || (ctx.cfg.dashboardUrl || "").replace(/\/$/, "")}/marketing?${new URLSearchParams(q)}`);
  app.get("/api/hooks/x/callback", { config: { public: true } }, async (req, reply) => {
    const q = req.query ?? {};
    if (q.error) return back(reply, { x: "error", msg: `X said: ${String(q.error_description || q.error).slice(0, 200)}` }, await xAbort(ctx, q.state).catch(() => null));
    try {
      const r = await xFinish(ctx, { code: q.code, state: q.state });
      return back(reply, { x: "connected", name: r.name }, r.returnTo);
    } catch (e) {
      req.log.warn({ err: e.message }, "X connect failed");
      return back(reply, { x: "error", msg: String(e.message).slice(0, 250) }, e.returnTo);
    }
  });
}
