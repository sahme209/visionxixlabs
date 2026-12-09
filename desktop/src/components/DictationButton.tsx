import { useEffect, useRef, useState } from "react";
import { dictationErrorMessage, finalPhrases, recognitionConstructor, recordingMimeType, serverDictationMessage, systemDictationHint, type RecognitionLike } from "../lib/dictation";
import { appendSpoken, audioLevel, liveResults, orderedDelivery, SEGMENT_LIMITS, shouldCutSegment, transcriptionContext } from "../lib/liveDictation";

const MAX_RECORDING_MS = 120_000;
/** Live voice typing can run longer, because it is sent in short segments as the person pauses. */
const MAX_LIVE_RECORDING_MS = 10 * 60_000;
const LEVEL_TICK_MS = 100;
/** Voice input switches itself off after this long with no speech, so an open microphone never keeps filling the box. */
export const VOICE_SILENCE_STOP_MS = 60_000;
const SILENCE_NOTICE = "Voice input switched off after a minute with no speech.";
const AWAY_NOTICE = "Voice input switched off because you left the window.";

export type TranscribeClip = (audioBase64: string, mediaType: string, context?: string) => Promise<{ ok: true; data: { text: string } } | { ok: false; error: string }>;

type Mode = "idle" | "listening" | "recording" | "transcribing";

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

type AudioContextCtor = new () => AudioContext;
function audioContextConstructor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

type Props = {
  /** Finished phrases, for callers that manage the draft themselves. */
  onPhrase?: (phrase: string) => void;
  /** Live voice typing: the current draft, and where to put the updated draft as words arrive. */
  draft?: string;
  onDraft?: (draft: string) => void;
  /** Changing this number stops dictation (for example when the person presses Escape). */
  stopKey?: number;
  disabled?: boolean;
  onUseSystemDictation?: () => void;
  transcribe?: TranscribeClip;
  /** Told whether the microphone is open and how loud it is (0 to 1; 0 when the level is not known), so the view can show that it is hearing. */
  onActivity?: (activity: { hearing: boolean; level: number }) => void;
};

/**
 * Microphone button for the Agent composer. Speech becomes text in the draft for review; nothing is
 * sent automatically. Order of preference:
 * 1. the web view's own speech recognition (free, on the device's speech service). With `onDraft`,
 *    words appear in the message box while the person speaks and firm up as each phrase finishes;
 * 2. otherwise, when `transcribe` is given and the microphone can be recorded, speech is recorded and
 *    turned into text through V19 (AI credits). With `onDraft` it is cut at natural pauses and each
 *    segment's text arrives in order while the person keeps talking;
 * 3. otherwise it explains how to start the system's own dictation and focuses the message box.
 * Typing in the box while the speech service is listening stops it, so words are never doubled.
 */
export function DictationButton({ onPhrase, draft, onDraft, stopKey, disabled = false, onUseSystemDictation, transcribe, onActivity }: Props) {
  const live = Boolean(onDraft);
  const [supported, setSupported] = useState(false);
  const [mode, setMode] = useState<Mode>("idle");
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** When speech was last heard (or the microphone opened), for the silence switch-off. */
  const lastHeard = useRef(0);
  const activity = useRef(onActivity);
  activity.current = onActivity;
  useEffect(() => { activity.current?.({ hearing: mode === "listening" || mode === "recording", level: mode === "recording" ? level : 0 }); }, [mode, level]);
  useEffect(() => () => activity.current?.({ hearing: false, level: 0 }), []);
  const rec = useRef<RecognitionLike | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stopRecording = useRef<(() => void) | null>(null);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmounted = useRef(false);
  const generation = useRef(0);
  const callbacks = useRef({ onPhrase, onDraft });
  callbacks.current = { onPhrase, onDraft };
  const draftRef = useRef(draft ?? "");
  draftRef.current = draft ?? "";
  /** Draft before the phrase still being recognised; null when nothing is being shown live. */
  const anchor = useRef<string | null>(null);
  /** The last draft this button put in the box, to tell the person's own edits apart. */
  const lastEmitted = useRef<string | null>(null);

  function emit(text: string) {
    lastEmitted.current = text;
    draftRef.current = text;
    callbacks.current.onDraft?.(text);
  }
  function deliver(phrase: string) {
    if (callbacks.current.onDraft) emit(appendSpoken(draftRef.current, phrase));
    else callbacks.current.onPhrase?.(phrase);
  }

  useEffect(() => {
    setSupported(recognitionConstructor() !== null);
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      rec.current?.abort();
      stopRecording.current?.();
      if (recorder.current?.state === "recording") recorder.current.stop();
      if (stopTimer.current) clearTimeout(stopTimer.current);
    };
  }, []);
  useEffect(() => { if (disabled) stopAll(); }, [disabled]);
  useEffect(() => { if (stopKey !== undefined) stopAll(); }, [stopKey]);
  // The person typed, pasted or sent while words were arriving: stop, so nothing is doubled or lands in the next message.
  useEffect(() => {
    if (!live || lastEmitted.current === null || (draft ?? "") === lastEmitted.current) return;
    lastEmitted.current = null;
    if (rec.current) { const r = rec.current; rec.current = null; anchor.current = null; r.abort(); setMode("idle"); }
    if (!(draft ?? "").trim()) { generation.current++; stopRecording.current?.(); }
  }, [draft, live]);

  // An open microphone is never left behind: leaving the window, or a minute with no speech, switches it off.
  const micOpen = mode === "listening" || mode === "recording";
  useEffect(() => {
    if (!micOpen) return;
    const openedAt = Date.now();
    lastHeard.current = openedAt;
    // The system's own microphone prompt takes focus for a moment right after the first press; that is not leaving.
    const away = () => { if (Date.now() - openedAt < 4000) return; stopAll(); setError(AWAY_NOTICE); };
    const hidden = () => { if (document.visibilityState === "hidden") away(); };
    const timer = setInterval(() => { if (Date.now() - lastHeard.current >= VOICE_SILENCE_STOP_MS) { stopAll(); setError(SILENCE_NOTICE); } }, 1000);
    window.addEventListener("blur", away);
    document.addEventListener("visibilitychange", hidden);
    return () => { clearInterval(timer); window.removeEventListener("blur", away); document.removeEventListener("visibilitychange", hidden); };
  }, [micOpen]);

  function stopAll() {
    rec.current?.stop();
    stopRecording.current?.();
    if (recorder.current?.state === "recording") recorder.current.stop();
  }

  function canRecord(): boolean {
    return Boolean(transcribe) && typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
  }

  function fallBackToSystem() {
    onUseSystemDictation?.();
    setError(systemDictationHint());
  }

  async function transcribeBlob(blob: Blob, mediaType: string): Promise<string | null> {
    if (!transcribe) return null;
    try {
      const context = live ? transcriptionContext(draftRef.current) : "";
      const result = await (context ? transcribe(await blobToBase64(blob), mediaType, context) : transcribe(await blobToBase64(blob), mediaType));
      if (result.ok) return result.data.text || null;
      setError(serverDictationMessage(result.error));
    } catch {
      setError(serverDictationMessage("dictation_failed"));
    }
    return null;
  }

  async function startRecording() {
    const type = recordingMimeType(candidate => MediaRecorder.isTypeSupported(candidate));
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: live ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : true });
    } catch {
      setError(dictationErrorMessage("not-allowed").message);
      return;
    }
    if (unmounted.current) { stream.getTracks().forEach(track => track.stop()); return; }
    const AudioCtx = live ? audioContextConstructor() : null;
    if (AudioCtx) { startSegmented(stream, type, AudioCtx); return; }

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
        const text = await transcribeBlob(blob, mediaType);
        if (text) deliver(text);
      } finally { setMode("idle"); }
    };
    recorder.current = r;
    r.start();
    setMode("recording");
    stopTimer.current = setTimeout(() => { if (r.state === "recording") r.stop(); }, MAX_RECORDING_MS);
  }

  /** Records in segments cut at natural pauses; each segment's text lands in order while recording goes on. */
  function startSegmented(stream: MediaStream, type: string | null, AudioCtx: AudioContextCtor) {
    const run = ++generation.current;
    const delivery = orderedDelivery(text => { if (run === generation.current && !unmounted.current) deliver(text); });
    let context: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    try {
      context = new AudioCtx();
      analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
    } catch { analyser = null; }
    const samples = new Uint8Array(analyser?.fftSize ?? 0);
    let stopping = false;
    let inFlight = 0;
    let tick: ReturnType<typeof setInterval> | null = null;
    type Segment = { recorder: MediaRecorder | null; startedAt: number; speechMs: number; quietMs: number };
    let segment: Segment = { recorder: null, startedAt: 0, speechMs: 0, quietMs: 0 };
    const startedAt = Date.now();

    const settle = () => {
      if (stopping && inFlight === 0 && !segment.recorder) setMode(current => current === "transcribing" || current === "recording" ? "idle" : current);
    };
    const begin = () => {
      const chunks: Blob[] = [];
      const r = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
      const own: Segment = { recorder: r, startedAt: Date.now(), speechMs: 0, quietMs: 0 };
      r.ondataavailable = event => { if (event.data.size > 0) chunks.push(event.data); };
      r.onstop = async () => {
        if (segment === own) segment = { ...own, recorder: null };
        const mediaType = (r.mimeType || type || "audio/webm").split(";")[0];
        const blob = new Blob(chunks, { type: mediaType });
        // Leaving the chat, sending, or a segment with no speech uploads nothing and costs nothing.
        if (unmounted.current || run !== generation.current || blob.size < 512 || (analyser && own.speechMs === 0)) { settle(); return; }
        const slot = delivery.reserve();
        inFlight++;
        try { slot(await transcribeBlob(blob, mediaType)); }
        finally { inFlight--; if (!unmounted.current) settle(); }
      };
      r.start();
      segment = own;
      recorder.current = r;
    };
    const finish = () => {
      if (stopping) return;
      stopping = true;
      if (tick) clearInterval(tick);
      if (stopTimer.current) { clearTimeout(stopTimer.current); stopTimer.current = null; }
      stopRecording.current = null;
      const r = segment.recorder;
      recorder.current = null;
      if (r && r.state === "recording") r.stop();
      stream.getTracks().forEach(track => track.stop());
      void context?.close().catch(() => {});
      if (!unmounted.current) { setLevel(0); setMode(inFlight > 0 || segment.recorder ? "transcribing" : "idle"); }
    };
    if (analyser) {
      const meter = analyser;
      tick = setInterval(() => {
        if (stopping) return;
        meter.getByteTimeDomainData(samples);
        const value = audioLevel(samples);
        setLevel(value);
        if (value >= SEGMENT_LIMITS.speechLevel) { segment.speechMs += LEVEL_TICK_MS; segment.quietMs = 0; lastHeard.current = Date.now(); }
        else segment.quietMs += LEVEL_TICK_MS;
        if (shouldCutSegment({ elapsedMs: Date.now() - segment.startedAt, speechMs: segment.speechMs, quietMs: segment.quietMs })) {
          const old = segment.recorder;
          begin();
          if (old && old.state === "recording") old.stop();
        }
        if (Date.now() - startedAt >= MAX_LIVE_RECORDING_MS) finish();
      }, LEVEL_TICK_MS);
    } else {
      stopTimer.current = setTimeout(() => finish(), MAX_RECORDING_MS);
    }

    stopRecording.current = finish;
    begin();
    setMode("recording");
  }

  function toggle() {
    if (mode === "transcribing") return;
    if (mode === "listening") { rec.current?.stop(); return; }
    if (mode === "recording") { if (stopRecording.current) stopRecording.current(); else recorder.current?.stop(); return; }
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
    r.interimResults = live;
    r.lang = navigator.language || "en-US";
    if (live) { anchor.current = draftRef.current; lastEmitted.current = draftRef.current; }
    r.onresult = (event) => {
      if (rec.current !== r) return;
      lastHeard.current = Date.now();
      if (!live) { for (const p of finalPhrases(event)) callbacks.current.onPhrase?.(p); return; }
      const { finals, interim } = liveResults(event);
      let base = anchor.current ?? draftRef.current;
      for (const p of finals) base = appendSpoken(base, p);
      anchor.current = base;
      emit(interim ? appendSpoken(base, interim) : base);
    };
    r.onerror = (event) => {
      if (event.error === "aborted") return;
      // The app's web view sometimes lists a speech service it cannot reach; record instead, or use system dictation.
      if (event.error === "network" || event.error === "service-not-allowed") {
        r.abort(); rec.current = null; setMode("idle"); setSupported(false);
        if (live && anchor.current !== null) { emit(anchor.current); anchor.current = null; }
        if (canRecord()) setError("Speech service unavailable here. Press the mic again to record instead.");
        else fallBackToSystem();
        return;
      }
      setError(dictationErrorMessage(event.error).message);
    };
    r.onend = () => {
      // Whatever was still being recognised stays in the box as typed text.
      anchor.current = null;
      setMode(current => current === "listening" ? "idle" : current);
      if (rec.current === r) rec.current = null;
    };
    rec.current = r;
    try { r.start(); setMode("listening"); } catch { setError(dictationErrorMessage("unknown").message); rec.current = null; anchor.current = null; }
  }

  const active = mode === "listening" || mode === "recording";
  const label = mode === "transcribing" ? "Turning speech into text" : active ? "Stop dictation" : "Dictate";
  const ring = mode === "recording" ? Math.min(6, Math.round(level * 60)) : 0;
  return (
    <span className="relative inline-flex items-center self-end">
      {active && <span className="agent-mic-live mb-2 mr-2 inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-red-200"><span aria-hidden="true" className="inline-block h-1.5 w-1.5 rounded-full bg-red-400" />Mic on</span>}
      <button data-help-id="agent.workspace.dictate" type="button" onClick={toggle} disabled={disabled || mode === "transcribing"} aria-pressed={active} aria-label={label}
        title={active ? "Stop dictation (Esc)" : mode === "transcribing" ? "Turning speech into text…" : live ? "Dictate: words appear as you speak, for you to review" : "Dictate (text appears for you to review)"}
        style={ring ? { boxShadow: `0 0 0 ${ring}px rgba(248, 113, 113, 0.18)` } : undefined}
        className={`mb-2 mr-1 inline-flex h-9 w-9 items-center justify-center rounded-lg border text-sm transition-[color,background-color,border-color,box-shadow] duration-100 disabled:opacity-40 ${active ? "border-red-400/50 bg-red-500/15 text-red-200" : "border-white/10 text-zinc-400 hover:text-white"}`}>
        {mode === "transcribing"
          ? <span aria-hidden="true" className="agent-step-spin inline-block h-3.5 w-3.5 rounded-full border-2 border-zinc-500 border-t-white" />
          : active
            ? <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-sm bg-current" />
            : <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>}
      </button>
      <span role="status" aria-live="polite" className="sr-only">{mode === "listening" ? "Listening" : mode === "recording" ? (live ? "Listening" : "Recording") : mode === "transcribing" ? "Turning speech into text" : ""}</span>
      {error && <span role="alert" className="absolute bottom-full right-0 mb-2 w-64 rounded-lg border border-white/10 bg-zinc-900 p-2 text-xs text-zinc-300 shadow-lg">{error}</span>}
    </span>
  );
}
