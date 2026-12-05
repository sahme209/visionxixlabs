import { useEffect, useRef, useState } from "react";
import { dictationErrorMessage, finalPhrases, recognitionConstructor, recordingMimeType, serverDictationMessage, systemDictationHint, type RecognitionLike } from "../lib/dictation";

const MAX_RECORDING_MS = 120_000;

export type TranscribeClip = (audioBase64: string, mediaType: string) => Promise<{ ok: true; data: { text: string } } | { ok: false; error: string }>;

type Mode = "idle" | "listening" | "recording" | "transcribing";

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Microphone button for the Agent composer. Speech becomes text in the draft for review; nothing is
 * sent automatically. Order of preference:
 * 1. the web view's own speech recognition (free, on the device's speech service);
 * 2. otherwise, when `transcribe` is given and the microphone can be recorded, a clip is recorded and
 *    turned into text through V19 (AI credits);
 * 3. otherwise it explains how to start the system's own dictation and focuses the message box.
 */
export function DictationButton({ onPhrase, disabled = false, onUseSystemDictation, transcribe }: { onPhrase: (phrase: string) => void; disabled?: boolean; onUseSystemDictation?: () => void; transcribe?: TranscribeClip }) {
  const [supported, setSupported] = useState(false);
  const [mode, setMode] = useState<Mode>("idle");
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<RecognitionLike | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmounted = useRef(false);
  const onPhraseRef = useRef(onPhrase);
  onPhraseRef.current = onPhrase;

  useEffect(() => {
    setSupported(recognitionConstructor() !== null);
    unmounted.current = false;
    return () => { unmounted.current = true; rec.current?.abort(); if (recorder.current?.state === "recording") recorder.current.stop(); if (stopTimer.current) clearTimeout(stopTimer.current); };
  }, []);
  useEffect(() => { if (disabled) { rec.current?.stop(); if (recorder.current?.state === "recording") recorder.current.stop(); } }, [disabled]);

  function canRecord(): boolean {
    return Boolean(transcribe) && typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
  }

  function fallBackToSystem() {
    onUseSystemDictation?.();
    setError(systemDictationHint());
  }

  async function startRecording() {
    const type = recordingMimeType(candidate => MediaRecorder.isTypeSupported(candidate));
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError(dictationErrorMessage("not-allowed").message);
      return;
    }
    const chunks: Blob[] = [];
    const r = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
    r.ondataavailable = event => { if (event.data.size > 0) chunks.push(event.data); };
    r.onstop = async () => {
      stream.getTracks().forEach(track => track.stop());
      if (stopTimer.current) { clearTimeout(stopTimer.current); stopTimer.current = null; }
      recorder.current = null;
      const mediaType = (r.mimeType || type || "audio/webm").split(";")[0];
      const blob = new Blob(chunks, { type: mediaType });
      // Leaving the chat while recording discards the clip: nothing is uploaded or charged.
      if (unmounted.current) return;
      if (blob.size < 512 || !transcribe) { setMode("idle"); return; }
      setMode("transcribing");
      try {
        const result = await transcribe(await blobToBase64(blob), mediaType);
        if (result.ok) { if (result.data.text) onPhraseRef.current(result.data.text); }
        else setError(serverDictationMessage(result.error));
      } catch {
        setError(serverDictationMessage("dictation_failed"));
      } finally { setMode("idle"); }
    };
    recorder.current = r;
    r.start();
    setMode("recording");
    stopTimer.current = setTimeout(() => { if (r.state === "recording") r.stop(); }, MAX_RECORDING_MS);
  }

  function toggle() {
    if (mode === "transcribing") return;
    if (mode === "listening") { rec.current?.stop(); return; }
    if (mode === "recording") { recorder.current?.stop(); return; }
    setError(null);
    const Ctor = supported ? recognitionConstructor() : null;
    if (!Ctor) {
      if (canRecord()) { void startRecording(); return; }
      if (error) { setError(null); return; }
      fallBackToSystem();
      return;
    }
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = false;
    r.lang = navigator.language || "en-US";
    r.onresult = (event) => { for (const p of finalPhrases(event)) onPhraseRef.current(p); };
    r.onerror = (event) => {
      if (event.error === "aborted") return;
      // The app's web view sometimes lists a speech service it cannot reach; record instead, or use system dictation.
      if (event.error === "network" || event.error === "service-not-allowed") {
        r.abort(); rec.current = null; setMode("idle"); setSupported(false);
        if (canRecord()) setError("Speech service unavailable here. Press the mic again to record instead.");
        else fallBackToSystem();
        return;
      }
      setError(dictationErrorMessage(event.error).message);
    };
    r.onend = () => { setMode(current => current === "listening" ? "idle" : current); rec.current = null; };
    rec.current = r;
    try { r.start(); setMode("listening"); } catch { setError(dictationErrorMessage("unknown").message); rec.current = null; }
  }

  const active = mode === "listening" || mode === "recording";
  const label = mode === "transcribing" ? "Turning speech into text" : active ? "Stop dictation" : "Dictate";
  return (
    <span className="relative inline-flex self-end">
      <button data-help-id="agent.workspace.dictate" type="button" onClick={toggle} disabled={disabled || mode === "transcribing"} aria-pressed={active} aria-label={label} title={active ? "Stop dictation" : mode === "transcribing" ? "Turning speech into text…" : "Dictate (text appears for you to review)"}
        className={`mb-2 mr-1 inline-flex h-9 w-9 items-center justify-center rounded-lg border text-sm transition-colors disabled:opacity-40 ${active ? "border-red-400/50 bg-red-500/15 text-red-200" : "border-white/10 text-zinc-400 hover:text-white"}`}>
        {mode === "transcribing"
          ? <span aria-hidden="true" className="agent-step-spin inline-block h-3.5 w-3.5 rounded-full border-2 border-zinc-500 border-t-white" />
          : <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>}
      </button>
      <span role="status" aria-live="polite" className="sr-only">{mode === "listening" ? "Listening" : mode === "recording" ? "Recording" : mode === "transcribing" ? "Turning speech into text" : ""}</span>
      {error && <span role="alert" className="absolute bottom-full right-0 mb-2 w-64 rounded-lg border border-white/10 bg-zinc-900 p-2 text-xs text-zinc-300 shadow-lg">{error}</span>}
    </span>
  );
}
