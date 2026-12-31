"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, date, ngn, useApi } from "@/lib/api";
import { useToast } from "@/components/site";

type Item = { id: string; status: string; voice: string; language: string; characters: number; seconds: number | null; cost: number; createdAt: string };
type Data = { open: boolean; per1000Characters: number; minimum: number; maxCharacters: number; voices: { id: string; label: string }[];
  languages: { id: string; name: string }[]; balance: number; recent: Item[] };

export function VoiceTool() {
  const { data, error, reload } = useApi<Data>("/api/account/voice");
  const toast = useToast();
  const [text, setText] = useState("");
  const [voice, setVoice] = useState("deep-man");
  const [language, setLanguage] = useState("en");
  const [accent, setAccent] = useState("nigerian");
  const [style, setStyle] = useState("");
  const [busy, setBusy] = useState(false);
  const [audio, setAudio] = useState<{ url: string; name: string } | null>(null);
  useEffect(() => () => { if (audio) URL.revokeObjectURL(audio.url); }, [audio]);

  const chars = [...text.trim()].length;
  const price = useMemo(() => (data ? Math.max(data.minimum, Math.ceil((chars * data.per1000Characters) / 1000)) : 0), [chars, data]);
  const make = async () => {
    if (!data || !chars) return;
    setBusy(true);
    try {
      const r = await api<{ id: string; audio: string; mime: string; cost: number; balance: number }>("POST", "/api/account/voice", { text, voice, language, accent, style });
      const bytes = Uint8Array.from(atob(r.audio), (c) => c.charCodeAt(0));
      if (audio) URL.revokeObjectURL(audio.url);
      setAudio({ url: URL.createObjectURL(new Blob([bytes], { type: r.mime })), name: `royalman-voice-${r.id.slice(0, 8)}.wav` });
      toast(`Voice ready · ${ngn(r.cost)} paid from your wallet`);
      reload();
    } catch (x: any) { toast(x.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="stack" style={{ gap: 16, maxWidth: 760 }}>
      <h1 style={{ fontSize: 30, margin: 0 }}>AI voice</h1>
      <p className="soft" style={{ margin: 0 }}>Type your script and get a natural voice-over in a Nigerian accent, or in Pidgin, Yoruba, Igbo or Hausa. Use it for adverts, radio and jingles, YouTube and TikTok, IVR phone menus, audiobooks and lessons.</p>
      {error && <div className="banner warn">{error}</div>}
      {!data ? <p className="muted">Loading…</p> : (
        <>
          {!data.open && <div className="banner warn">AI voice is opening soon. Please check back shortly.</div>}
          <div className="card stack">
            <textarea className="input" rows={7} maxLength={data.maxCharacters} value={text} onChange={(e) => setText(e.target.value)}
              placeholder="e.g. Looking for fast hosting in Lagos? Royalman Cloud puts your website on a server right here in Nigeria, paid in naira. Visit royalmancloud.com today." aria-label="Your script" />
            <div className="xs muted">{chars.toLocaleString()} / {data.maxCharacters.toLocaleString()} characters · {ngn(data.per1000Characters)} per 1,000 characters (at least {ngn(data.minimum)})</div>
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
              <label className="stack" style={{ gap: 4 }}><span className="xs muted">Voice</span>
                <select className="input" value={voice} onChange={(e) => setVoice(e.target.value)}>{data.voices.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></label>
              <label className="stack" style={{ gap: 4 }}><span className="xs muted">Language</span>
                <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>{data.languages.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
              <label className="stack" style={{ gap: 4 }}><span className="xs muted">Accent</span>
                <select className="input" value={accent} onChange={(e) => setAccent(e.target.value)}><option value="nigerian">Nigerian</option><option value="neutral">Neutral</option></select></label>
              <label className="stack" style={{ gap: 4 }}><span className="xs muted">How it sounds (optional)</span>
                <input className="input" maxLength={80} value={style} onChange={(e) => setStyle(e.target.value)} placeholder="e.g. excited, like a radio advert" /></label>
            </div>
            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              <button className="btn primary" onClick={make} disabled={!data.open || !chars || busy || price > data.balance}>{busy ? "Making your voice…" : `Make the voice · ${ngn(price)}`}</button>
              <span className="small">Wallet: <b>{ngn(data.balance)}</b> <Link href="/account/wallet">top up</Link></span>
            </div>
            {price > data.balance && chars > 0 && <div className="xs" style={{ color: "var(--bad, #c0392b)" }}>Top up your wallet to make this voice.</div>}
            {audio && (
              <div className="stack" style={{ gap: 8 }}>
                <audio controls src={audio.url} style={{ width: "100%" }} />
                <a className="btn" href={audio.url} download={audio.name}>Download (WAV)</a>
                <span className="xs muted">Save it now: the audio isn&apos;t kept on our servers.</span>
              </div>
            )}
          </div>
          {data.recent.length > 0 && (
            <div className="card stack">
              <b>Recent voices</b>
              {data.recent.map((r) => (
                <div key={r.id} className="small" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <span>{date(r.createdAt)} · {data.voices.find((v) => v.id === r.voice)?.label ?? r.voice} · {r.characters.toLocaleString()} characters{r.seconds ? ` · ${r.seconds} s` : ""}</span>
                  <span>{r.status === "done" ? ngn(r.cost) : "not made · refunded"}</span>
                </div>
              ))}
            </div>
          )}
          <p className="xs muted" style={{ margin: 0 }}>Developers: the same voices are in the <Link href="/ai-api">Royalman AI API</Link> (POST /api/v1/ai/speech), paid from the same wallet. Only make voices of words you have the right to use; don&apos;t imitate real people.</p>
        </>
      )}
    </div>
  );
}
