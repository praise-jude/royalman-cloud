// CodeFix voice (the same file is in chrome-codefix, vscode-codefix/media and codefix-desktop/src):
// answers read aloud with the computer's own voices (the browser's speechSynthesis: free, and nothing is sent to
// Royalman for it), with code left out ("the code is below"). Chrome's panel also has talk mode (voice in, voice out).
(function (root) {
  // CodeFix's reply languages → the voice languages to look for, best first.
  const LANGS = { English: ["en-NG", "en-GB", "en-US", "en"], "Nigerian Pidgin": ["en-NG", "en-GB", "en"], Yoruba: ["yo-NG", "yo", "en-NG", "en-GB", "en"],
    Igbo: ["ig-NG", "ig", "en-NG", "en-GB", "en"], Hausa: ["ha-NG", "ha", "en-NG", "en-GB", "en"], French: ["fr-FR", "fr", "en"], auto: ["en-NG", "en-GB", "en-US", "en"] };
  const MAX = 1400;

  // Markdown and code turned into words a person would say.
  function plain(text) {
    return String(text ?? "")
      .replace(/```[\s\S]*?```/g, " (the code is below) ")
      .replace(/`([^`]{1,60})`/g, "$1")
      .replace(/`[^`]*`/g, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "the link")
      .replace(/[*_#>~|]+/g, " ")
      .replace(/^\s*[-•]\s+/gm, "")
      .replace(/^\s*(\d+)[.)]\s+/gm, "$1. ")
      .replace(/\s*\n+\s*/g, ". ")
      .replace(/\.\s*\./g, ".")
      .replace(/\s{2,}/g, " ")
      .trim();
  }
  // What CodeFix says for one answer: the problem, the fix, the steps and its question, with the files counted.
  function speakable(a) {
    if (!a) return "";
    const parts = [a.problem, a.fix, a.steps, a.question && a.question.text].map(plain).filter(Boolean).map((p) => (/[.!?)]$/.test(p) ? p : p + "."));
    const n = (a.files || []).length;
    if (n) parts.push(n === 1 ? "I've put the fixed file below." : `I've put the ${n} fixed files below.`);
    let s = parts.join(" ").replace(/\s+([.,!?])/g, "$1");
    if (s.length > MAX) { const cut = s.slice(0, MAX); const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! ")); s = (end > MAX / 2 ? cut.slice(0, end + 1) : cut) + " The rest is written below."; }
    return s;
  }
  // The best voice for the language: a natural or online voice in the first language that has one.
  function pickVoice(voices, lang) {
    const want = LANGS[lang] || LANGS.auto;
    const good = (v) => /natural|online|neural|google/i.test(v.name);
    for (const code of want) {
      const match = voices.filter((v) => String(v.lang || "").replace("_", "-").toLowerCase().startsWith(code.toLowerCase()));
      if (match.length) return match.find(good) || match.find((v) => v.localService === false) || match[0];
    }
    return voices[0] || null;
  }

  const synth = () => (typeof root.speechSynthesis !== "undefined" ? root.speechSynthesis : null);
  let voices = [];
  const load = () => { const s = synth(); if (s) voices = s.getVoices() || []; };
  if (synth()) { load(); if ("onvoiceschanged" in synth()) synth().onvoiceschanged = load; }

  // Long text is said in pieces (some voices stop after about 15 seconds of one utterance).
  function chunks(text) {
    const out = []; let cur = "";
    for (const sent of text.match(/[^.!?]+[.!?]*\s*/g) || [text]) {
      if ((cur + sent).length > 220 && cur) { out.push(cur.trim()); cur = ""; }
      cur += sent;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  let speaking = 0;
  function say(text, opts = {}) {
    const s = synth();
    if (!s || !text) { if (opts.onend) opts.onend(); return false; }
    s.cancel();
    if (!voices.length) load();
    const v = pickVoice(voices, opts.lang || "auto");
    const id = ++speaking;
    const parts = chunks(text);
    parts.forEach((p, i) => {
      const u = new root.SpeechSynthesisUtterance(p);
      if (v) { u.voice = v; u.lang = v.lang; }
      u.rate = opts.rate || 1;
      if (i === parts.length - 1) { u.onend = () => { if (id === speaking && opts.onend) opts.onend(); }; u.onerror = u.onend; }
      s.speak(u);
    });
    return true;
  }
  function stop() { speaking++; const s = synth(); if (s) s.cancel(); }
  const busy = () => { const s = synth(); return !!(s && (s.speaking || s.pending)); };
  const available = () => !!synth();

  const api = { plain, speakable, pickVoice, chunks, say, stop, busy, available, LANGS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CodefixVoice = api;
})(typeof window !== "undefined" ? window : globalThis);
