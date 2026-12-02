// Admin service: keeps sender-name approvals in step with Termii (lib/sms.js).
import { createScheduledSmsWorker, createSenderWorker, createSmsBalanceAlert, createSmsProvider } from "../lib/sms.js";

export default async function smsAdminRoutes(app, { ctx }) {
  ctx.smsProvider = ctx.smsProvider ?? createSmsProvider(ctx.cfg);
  ctx.automation.addCheck(createSenderWorker(ctx));
  ctx.automation.addCheck(createScheduledSmsWorker(ctx));
  ctx.automation.addCheck(createSmsBalanceAlert(ctx));
}
