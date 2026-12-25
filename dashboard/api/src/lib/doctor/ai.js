// AI Website Doctor — explanations in plain words, from whichever AI the server has: Claude (ANTHROPIC_API_KEY) or
// Groq's free plan (GROQ_API_KEY), the same providers as the support assistant. The AI only explains a confirmed issue
// from its evidence; it never decides or runs a repair. Without an AI (or when it fails) the Doctor's own text is used,
// so scans, alerts and repairs never depend on it.
import Anthropic from "@anthropic-ai/sdk";
import { assertAiAllowed, trackAi } from "../ai-usage.js";

const SYSTEM = `You are the AI Website Doctor at Royalman Cloud, a Nigerian web hosting company. You explain one website problem to a business owner who is not technical.
Use only the facts given (the check that found it and its evidence). Never invent errors, causes, files or numbers that aren't in the facts, and never say a repair was done.
Write 3 short parts in plain text, no markdown: what is wrong and why it matters to their visitors or business; the likely cause, saying "likely" when the evidence doesn't prove it; what to do (mention the one-click repair if one is offered). At most 120 words. Friendly and clear.`;

export function createDoctorAI(cfg, { fetchImpl = fetch } = {}) {
  const ai = cfg.supportAi ?? {};
  const claude = ai.apiKey ? new Anthropic({ apiKey: ai.apiKey, maxRetries: 2, timeout: 60_000 }) : null;
  const provider = claude ? "claude" : ai.groqKey ? "groq" : null;
  const facts = (issue, site) => JSON.stringify({ website: site.domain, problem: issue.title, severity: issue.severity, found: issue.description, cause: issue.cause ?? null,
    evidence: issue.evidence ?? {}, oneClickRepair: issue.repair ?? null, advice: issue.advice ?? null }).slice(0, 6000);
  async function viaClaude(text) {
    const r = await claude.messages.create({ model: ai.model || "claude-opus-5-5", max_tokens: 1500, output_config: { effort: "low" }, system: SYSTEM,
      messages: [{ role: "user", content: `Explain this website issue:\n${text}` }] });
    trackAi("website_doctor", "anthropic", ai.model || "claude-opus-5-5", r.usage);
    if (r.stop_reason === "refusal") return null;
    return r.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim() || null;
  }
  async function viaGroq(text) {
    const res = await fetchImpl(`${ai.groqBaseURL ?? "https://api.groq.com/openai/v1"}/chat/completions`, { method: "POST", signal: AbortSignal.timeout(45_000),
      headers: { authorization: `Bearer ${ai.groqKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model: ai.groqModel || "openai/gpt-oss-120b", max_completion_tokens: 700, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: `Explain this website issue:\n${text}` }] }) });
    if (!res.ok) throw new Error(`AI ${res.status}`);
    const j = await res.json();
    trackAi("website_doctor", "groq", ai.groqModel || "openai/gpt-oss-120b", j.usage);
    return String(j.choices?.[0]?.message?.content ?? "").trim() || null;
  }
  // The Doctor's own words, used when there's no AI or it fails.
  const plain = (issue) => [issue.description, issue.cause ? `Likely cause: ${issue.cause}` : null, issue.repair ? "A one-click repair is available below." : issue.advice ? `What to do: ${issue.advice}` : null].filter(Boolean).join("\n\n");
  return {
    provider,
    async explain(issue, site) {
      if (!provider) return { text: plain(issue), by: "doctor" };
      try {
        await assertAiAllowed("website_doctor"); // a monthly cap pauses the AI; the Doctor's own text is used
        const t = provider === "claude" ? await viaClaude(facts(issue, site)) : await viaGroq(facts(issue, site)); return t ? { text: t.replace(/\*\*/g, ""), by: provider } : { text: plain(issue), by: "doctor" }; }
      catch { return { text: plain(issue), by: "doctor" }; }
    },
  };
}
