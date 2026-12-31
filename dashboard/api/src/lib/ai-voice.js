// Royalman AI API: voices (text to speech), paid from the naira wallet per 1,000 characters (routes in
// portal/devapi.js, migration 131). Google's Gemini voice models read the text in a Nigerian accent, or in Pidgin,
// Yoruba, Igbo or Hausa. Our Gemini key never leaves the server: customers only ever see their Royalman key.
// The free Gemini tier allows about 10 voice requests a day per model, so this is only switched on (admin →
// API services) once the Gemini key has pay-as-you-go billing (about $0.015 a minute of speech).

// Each voice is one of Gemini's prebuilt voices, with how it should sound.
export const VOICES = {
  "deep-man": { gemini: "Charon", label: "Man · deep and warm", style: "a deep, warm, confident man" },
  "lively-man": { gemini: "Puck", label: "Man · lively", style: "an upbeat, energetic young man" },
  "serious-man": { gemini: "Orus", label: "Man · firm and serious", style: "a firm, serious man" },
  "older-man": { gemini: "Algenib", label: "Older man · fatherly", style: "an older man with a gravelly, fatherly voice" },
  "funny-man": { gemini: "Fenrir", label: "Young man · funny", style: "an excitable, funny young man" },
  "firm-woman": { gemini: "Kore", label: "Woman · clear and confident", style: "a clear, confident professional woman" },
  "bright-woman": { gemini: "Aoede", label: "Woman · bright and friendly", style: "a bright, friendly woman" },
  "young-woman": { gemini: "Leda", label: "Young woman", style: "a youthful woman in her twenties" },
  "warm-woman": { gemini: "Sulafat", label: "Woman · warm and caring", style: "a warm, caring woman" },
  "mother": { gemini: "Gacrux", label: "Older woman · like a mother", style: "a mature woman, like a mother or an aunty" },
};
export const DEFAULT_VOICE = "deep-man";
export const LANGUAGES = {
  en: { name: "English", speech: "" },
  pcm: { name: "Nigerian Pidgin", speech: "Nigerian Pidgin English, the way people really talk in Lagos" },
  yo: { name: "Yoruba", speech: "Yoruba, with correct Yoruba tones" },
  ig: { name: "Igbo", speech: "Igbo, with correct Igbo tones" },
  ha: { name: "Hausa", speech: "Hausa" },
};
export const ACCENTS = { nigerian: "Nigerian", neutral: "" };
export const MAX_CHARS = 2000;
// Prices in kobo: per 1,000 characters, and the least one request costs.
export const VOICE_DEFAULTS = { voice_on: false, voice_kobo_per_1k: 10000, voice_min_kobo: 500 };

export const voicePrice = (s, chars) => Math.max(Number(s.voice_min_kobo ?? VOICE_DEFAULTS.voice_min_kobo), Math.ceil((chars * Number(s.voice_kobo_per_1k ?? VOICE_DEFAULTS.voice_kobo_per_1k)) / 1000));

// What the developer may ask for; returns { error } or the cleaned request.
export function readVoiceRequest(body) {
  const b = body ?? {};
  const text = String(b.text ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return { error: "text is required: the words to speak" };
  if (text.length > MAX_CHARS) return { error: `text can be at most ${MAX_CHARS} characters (send longer scripts in parts)` };
  const voice = String(b.voice ?? DEFAULT_VOICE);
  if (!VOICES[voice]) return { error: `voice must be one of: ${Object.keys(VOICES).join(", ")}` };
  const language = String(b.language ?? "en");
  if (!LANGUAGES[language]) return { error: `language must be one of: ${Object.keys(LANGUAGES).join(", ")}` };
  const accent = String(b.accent ?? "nigerian");
  if (!(accent in ACCENTS)) return { error: "accent must be nigerian or neutral" };
  const style = String(b.style ?? "").replace(/\s+/g, " ").trim();
  if (style.length > 80) return { error: "style can be at most 80 characters (e.g. \"excited, like a radio advert\")" };
  if (/[<>{}]/.test(style)) return { error: "style can't contain < > { }" };
  return { text, voice, language, accent, style, chars: [...text].length };
}

// Raw 16-bit mono PCM (what Gemini sends) wrapped in a WAV header.
export function pcmToWav(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
export const wavSeconds = (wav) => (wav.length < 44 ? 0 : (wav.length - 44) / (wav.readUInt32LE(28) || 48000));
// Text takes well under a second a word; audio far longer than that means the reading direction was read out too.
export const readTheDirections = (wav, text) => wavSeconds(wav) > text.split(/\s+/).filter(Boolean).length * 0.8 + 3;
// The sandbox's sample: half a second of silence.
export const sampleWav = () => pcmToWav(Buffer.alloc(24000));

// directed: the model takes a reading direction and speaks only the text. The newer 3.8 voice models read the whole
// direction out loud (Vidora found this on 31 Dec 2026), so they get the bare text and the chosen voice alone.
const MODELS = [
  { id: "gemini-2.5-flash-preview-tts", directed: true },
  { id: "gemini-2.5-pro-preview-tts", directed: true },
  { id: "gemini-3.8-flash-tts", directed: false },
];

export function direction(r) {
  const v = VOICES[r.voice];
  const who = ACCENTS[r.accent] ? `${v.style} with a natural ${ACCENTS[r.accent]} accent` : v.style;
  const lang = LANGUAGES[r.language].speech ? ` Speak it in ${LANGUAGES[r.language].speech}.` : "";
  const how = r.style ? ` Sound ${r.style}.` : "";
  return `Read the text below as ${who}, at a natural pace, every word clear.${lang}${how} Read only the text, never these directions. The text: ${r.text}`;
}

// Speaks the request: { wav, model, seconds } or { error, quota? } (quota: Google's limit was reached).
export async function speak(cfg, r, { fetchImpl = fetch } = {}) {
  const key = cfg.aiVisibility?.geminiKey;
  if (!key) return { error: "no Gemini key" };
  let last = "", quota = false;
  for (const m of r.language === "ig" ? MODELS.filter((x) => !x.id.includes("pro")) : MODELS) {
    let res;
    try {
      res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${m.id}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: m.directed ? direction(r) : r.text }] }],
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES[r.voice].gemini } } } },
        }),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) { last = `${m.id}: ${e.name === "TimeoutError" ? "timed out" : "no answer"}`; continue; }
    if (!res.ok) { if (res.status === 429) quota = true; last = `${m.id} ${res.status}`; continue; }
    const body = await res.json().catch(() => null);
    const part = (body?.candidates?.[0]?.content?.parts ?? []).find((p) => p.inlineData?.data);
    if (!part) { last = `${m.id} gave no audio`; continue; }
    const bytes = Buffer.from(part.inlineData.data, "base64");
    const rate = Number(/rate=(\d+)/.exec(String(part.inlineData.mimeType || ""))?.[1] ?? 24000);
    const wav = bytes.subarray(0, 4).toString() === "RIFF" ? bytes : pcmToWav(bytes, rate);
    if (wavSeconds(wav) < 0.2) { last = `${m.id} gave silence`; continue; }
    if (m.directed && readTheDirections(wav, r.text)) { last = `${m.id} read the directions aloud`; continue; }
    return { wav, model: m.id, seconds: Math.round(wavSeconds(wav) * 10) / 10 };
  }
  return { error: last || "no voice model answered", quota };
}

export const voiceOut = (row, extra = {}) => ({ id: row.id, status: row.status, voice: row.voice, language: row.language, accent: row.accent, characters: row.chars,
  seconds: row.seconds == null ? null : Number(row.seconds), cost: Number(row.cost), currency: "NGN", unit: "kobo", createdAt: row.created_at, ...(row.error ? { error: row.error } : {}), ...extra });
