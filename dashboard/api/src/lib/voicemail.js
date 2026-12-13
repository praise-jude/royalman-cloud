// Voicemail for virtual numbers. The carrier asks us what to do with each call (TeXML) and we answer with a small
// script: ring the customer's own phone if forwarding is on, otherwise (or if nobody picks up) play their greeting
// and record. The carrier keeps a recording link for only 10 minutes, so the audio is saved as soon as it is ready.
import crypto from "node:crypto";
import { chargeCall, callSettings, prettyNumber } from "./numbers.js";

export const KEEP_DAYS = 60;
export const MAX_SECONDS = 120;
const MAX_BYTES = 5 * 1024 * 1024;

export async function voicemailSettings(db) {
  return (await db.query("SELECT value FROM settings WHERE key = 'number_voicemail'")).rows[0]?.value ?? { on_sale: false };
}

// Part of the webhook address, so only the carrier (which we gave it to) can drive calls or add messages.
export const voiceToken = (cfg) => crypto.createHmac("sha256", cfg.telnyx?.apiKey || cfg.serviceToken || "demo").update("voicemail").digest("hex").slice(0, 32);
export const voiceUrl = (cfg) => `${cfg.portalUrl}/api/numbers/voice/${voiceToken(cfg)}`;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
const xml = (body) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
export const hangup = () => xml("<Hangup/>");

function record(ctx, n) {
  const url = voiceUrl(ctx.cfg);
  const greeting = n.voicemail_greeting || "Sorry, I can't take your call right now. Please leave a message after the tone, then hang up.";
  return xml(`<Say>${esc(greeting)}</Say><Record action="${esc(`${url}/done`)}" method="POST" maxLength="${MAX_SECONDS}" playBeep="true" timeout="6" finishOnKey="#" recordingStatusCallback="${esc(`${url}/recording`)}" recordingStatusCallbackEvent="completed"/><Say>We did not receive a message. Goodbye.</Say>`);
}

const activeNumber = async (db, e164) => (await db.query("SELECT * FROM phone_numbers WHERE e164 = $1 AND status = 'active' AND voicemail", [e164])).rows[0];

// A call has arrived.
export async function incomingCall(ctx, { CallSid, From, To }) {
  const { db } = ctx;
  const n = await activeNumber(db, To);
  if (!n || !CallSid) return hangup();
  const from = String(From ?? "").slice(0, 40);
  const { rows: blocked } = await db.query("SELECT 1 FROM number_blocked_callers WHERE number_id = $1 AND caller = $2", [n.id, from]);
  if (blocked.length) return xml('<Reject reason="busy"/>');
  await db.query("INSERT INTO voice_calls (call_id, number_id, from_number) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [CallSid, n.id, from]);
  if (!n.forwarding || !n.forward_to) return record(ctx, n);
  // Forwarded minutes are prepaid: ring only if the wallet covers at least one, and end the call when it runs out.
  const price = Number((await callSettings(db)).per_minute_kobo);
  const { rows: [w] } = await db.query("SELECT balance FROM wallets WHERE customer_id = $1", [n.customer_id]);
  const minutes = Math.floor(Number(w?.balance ?? 0) / price);
  if (minutes < 1) return record(ctx, n);
  return xml(`<Dial timeout="${n.voicemail_ring_seconds}" timeLimit="${Math.min(minutes, 60) * 60}" action="${esc(`${voiceUrl(ctx.cfg)}/after`)}" method="POST"><Number>${esc(n.forward_to)}</Number></Dial>`);
}

// The forwarded leg has ended: answered calls are charged; anything else goes to voicemail.
export async function afterDial(ctx, { CallSid, DialCallStatus, DialCallDuration }) {
  const { db } = ctx;
  const { rows: [call] } = await db.query("SELECT n.*, v.from_number AS caller FROM voice_calls v JOIN phone_numbers n ON n.id = v.number_id WHERE v.call_id = $1", [CallSid ?? ""]);
  if (!call) return hangup();
  const seconds = Math.max(0, Math.round(Number(DialCallDuration) || 0));
  if (DialCallStatus !== "completed" || !seconds) return record(ctx, call);
  const price = Number((await callSettings(db)).per_minute_kobo);
  await chargeCall(ctx, call, { id: CallSid, from: call.caller, startedAt: new Date(Date.now() - seconds * 1000).toISOString(), seconds }, price);
  return hangup();
}

// Only the carrier's own storage, over https: the address comes from the network and we fetch it ourselves.
export const trustedRecordingUrl = (value) => {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && /(^|\.)(telnyx\.com|amazonaws\.com)$/.test(u.hostname);
  } catch { return false; }
};

export async function downloadRecording(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`recording download → ${res.status}`);
  const audio = Buffer.from(await res.arrayBuffer());
  if (!audio.length || audio.length > MAX_BYTES) throw new Error(`recording size ${audio.length}`);
  return audio;
}

// A recording is ready. Throws if it can't be saved, so the carrier sends the notice again.
export async function saveRecording(ctx, { CallSid, RecordingUrl, RecordingDuration }) {
  const { db } = ctx;
  const { rows: [n] } = await db.query("SELECT n.*, v.from_number AS caller FROM voice_calls v JOIN phone_numbers n ON n.id = v.number_id WHERE v.call_id = $1", [CallSid ?? ""]);
  const seconds = Math.round(Number(RecordingDuration) || 0);
  if (!n || seconds < 2) return { ignored: true };
  if ((await db.query("SELECT 1 FROM voicemails WHERE call_id = $1", [CallSid])).rows.length) return { duplicate: true };
  if (!trustedRecordingUrl(RecordingUrl)) return { ignored: true };
  const audio = await (ctx.numberProvider?.downloadRecording ?? downloadRecording)(RecordingUrl);
  const { rows: [saved] } = await db.query("INSERT INTO voicemails (number_id, call_id, from_number, seconds, audio) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (call_id) DO NOTHING RETURNING id",
    [n.id, CallSid, n.caller, seconds, audio]);
  if (saved && n.voicemail_email) {
    const who = n.caller || "a hidden number";
    const { rows } = await db.query("INSERT INTO notifications (customer_id, kind, subject, body, dedupe_key) VALUES ($1,'number_voicemail',$2,$3,$4) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id",
      [n.customer_id, `New voicemail on ${prettyNumber(n.e164)} from ${who}`,
        `${who} left a ${seconds}-second message on ${prettyNumber(n.e164)}.\n\nListen to it in your account: ${ctx.cfg.portalUrl}/account/numbers\n\nMessages are deleted after ${KEEP_DAYS} days.`, `voicemail:${saved.id}`]);
    if (rows.length) await ctx.mailer?.deliver(rows[0].id).catch(() => {});
  }
  return { stored: !!saved };
}

export async function cleanUpVoicemail(db) {
  await db.query(`DELETE FROM voicemails WHERE created_at < now() - interval '${KEEP_DAYS} days'`);
  await db.query("DELETE FROM voice_calls WHERE created_at < now() - interval '2 days'");
}
