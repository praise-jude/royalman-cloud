import { VoiceTool } from "./voice-client";

// Account → AI voice: type a script, pick a voice, get the voice-over (paid per 1,000 characters from the wallet).
// The same voices are sold through the AI API (POST /api/v1/ai/speech).
export const metadata = { title: "AI voice", robots: { index: false } };

export default function Page() {
  return <VoiceTool />;
}
