/**
 * Dictation for the Agent composer: one short recorded clip in, text out for the person to review.
 * The pure part: validates the clip before any credit hold or provider call.
 *
 * The clip is the person's own voice, sent only when they press the mic. Nothing is stored; the
 * transcript goes back to the message box and is never sent to the Agent automatically.
 */

/** Accurate speech-to-text model on the AI Gateway (accepts WebM, MP4/M4A, MP3, WAV and Ogg); under a cent a minute. */
export const DICTATION_MODEL = "openai/gpt-4o-transcribe";
/** Longest draft tail sent with a clip so the transcript continues it naturally. */
export const DICTATION_CONTEXT_MAX = 500;
/** About four minutes of compressed speech; stays below the hosting platform's request body limit. */
export const DICTATION_MAX_BYTES = 3_000_000;
const MIN_BYTES = 512;

export const DICTATION_MEDIA_TYPES = ["audio/webm", "audio/mp4", "audio/x-m4a", "audio/mpeg", "audio/wav", "audio/ogg"] as const;
export type DictationMediaType = (typeof DICTATION_MEDIA_TYPES)[number];

export type DictationClip = { audio: Uint8Array; mediaType: DictationMediaType; context?: string };
export type DictationClipError = "invalid_dictation_audio" | "dictation_audio_too_large" | "dictation_audio_unsupported";

function sniff(bytes: Uint8Array): "webm" | "mp4" | "mpeg" | "wav" | "ogg" | null {
  const at = (offset: number, ...values: number[]) => values.every((value, index) => bytes[offset + index] === value);
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return "webm";
  if (at(4, 0x66, 0x74, 0x79, 0x70)) return "mp4"; // ....ftyp
  if (at(0, 0x4f, 0x67, 0x67, 0x53)) return "ogg"; // OggS
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x41, 0x56, 0x45)) return "wav"; // RIFF....WAVE
  if (at(0, 0x49, 0x44, 0x33) || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0)) return "mpeg";
  return null;
}

const FAMILY: Record<DictationMediaType, ReturnType<typeof sniff>> = {
  "audio/webm": "webm", "audio/mp4": "mp4", "audio/x-m4a": "mp4", "audio/mpeg": "mpeg", "audio/wav": "wav", "audio/ogg": "ogg",
};

/** Body: { audio: base64, mediaType }. The declared type must match the bytes. */
export function parseDictationBody(body: unknown): { ok: true; clip: DictationClip } | { ok: false; error: DictationClipError } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "invalid_dictation_audio" };
  const { audio, mediaType, context } = body as { audio?: unknown; mediaType?: unknown; context?: unknown };
  if (typeof audio !== "string" || typeof mediaType !== "string") return { ok: false, error: "invalid_dictation_audio" };
  if (context !== undefined && typeof context !== "string") return { ok: false, error: "invalid_dictation_audio" };
  const base = mediaType.split(";")[0].trim().toLowerCase() as DictationMediaType;
  if (!DICTATION_MEDIA_TYPES.includes(base)) return { ok: false, error: "dictation_audio_unsupported" };
  if (audio.length > Math.ceil(DICTATION_MAX_BYTES / 3) * 4 + 4) return { ok: false, error: "dictation_audio_too_large" };
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(audio)) return { ok: false, error: "invalid_dictation_audio" };
  const bytes = Uint8Array.from(Buffer.from(audio, "base64"));
  if (bytes.byteLength > DICTATION_MAX_BYTES) return { ok: false, error: "dictation_audio_too_large" };
  if (bytes.byteLength < MIN_BYTES) return { ok: false, error: "invalid_dictation_audio" };
  if (sniff(bytes) !== FAMILY[base]) return { ok: false, error: "dictation_audio_unsupported" };
  const tail = typeof context === "string" ? cleanTranscript(context.slice(-DICTATION_CONTEXT_MAX)) : "";
  return { ok: true, clip: { audio: bytes, mediaType: base, ...(tail ? { context: tail } : {}) } };
}

/** A transcript for the message box: plain text, bounded, never empty-with-whitespace. */
export function cleanTranscript(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim().slice(0, 8_000);
}
