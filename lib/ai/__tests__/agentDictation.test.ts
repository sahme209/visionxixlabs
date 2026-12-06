import { describe, expect, it } from "vitest";
import { cleanTranscript, DICTATION_MAX_BYTES, parseDictationBody } from "../agentDictation";

const webm = () => { const b = new Uint8Array(1024); b.set([0x1a, 0x45, 0xdf, 0xa3]); return b; };
const mp4 = () => { const b = new Uint8Array(1024); b.set([0x66, 0x74, 0x79, 0x70], 4); return b; };
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

describe("parseDictationBody", () => {
  it("accepts a WebM clip, ignoring codec parameters", () => {
    const parsed = parseDictationBody({ audio: b64(webm()), mediaType: "audio/webm;codecs=opus" });
    expect(parsed).toMatchObject({ ok: true, clip: { mediaType: "audio/webm" } });
    if (parsed.ok) expect(parsed.clip.audio.byteLength).toBe(1024);
  });
  it("accepts an MP4/M4A clip from WebKit recorders", () => {
    expect(parseDictationBody({ audio: b64(mp4()), mediaType: "audio/mp4" })).toMatchObject({ ok: true });
    expect(parseDictationBody({ audio: b64(mp4()), mediaType: "audio/x-m4a" })).toMatchObject({ ok: true });
  });
  it("refuses a declared type that does not match the bytes", () => {
    expect(parseDictationBody({ audio: b64(webm()), mediaType: "audio/webm", context: 1 })).toEqual({ ok: false, error: "invalid_dictation_audio" });
  });
  it("keeps only a cleaned, bounded end of the draft as context", () => {
    const parsed = parseDictationBody({ audio: b64(webm()), mediaType: "audio/webm", context: `${"x".repeat(900)} Deploy\u0007 to   staging` });
    expect(parsed.ok && parsed.clip.context?.endsWith("Deploy to staging")).toBe(true);
    expect(parsed.ok && parsed.clip.context!.length).toBeLessThanOrEqual(500);
    const blank = parseDictationBody({ audio: b64(webm()), mediaType: "audio/webm", context: "   " });
    expect(blank.ok && "context" in blank.clip).toBe(false);
  });
  it("still refuses a declared type that does not match the bytes", () => {
    expect(parseDictationBody({ audio: b64(webm()), mediaType: "audio/mp4" })).toEqual({ ok: false, error: "dictation_audio_unsupported" });
  });
  it("refuses unsupported, malformed, empty and oversized bodies", () => {
    expect(parseDictationBody({ audio: b64(webm()), mediaType: "video/webm" })).toEqual({ ok: false, error: "dictation_audio_unsupported" });
    expect(parseDictationBody(null)).toEqual({ ok: false, error: "invalid_dictation_audio" });
    expect(parseDictationBody([])).toEqual({ ok: false, error: "invalid_dictation_audio" });
    expect(parseDictationBody({ audio: 1, mediaType: "audio/webm" })).toEqual({ ok: false, error: "invalid_dictation_audio" });
    expect(parseDictationBody({ audio: "not base64!", mediaType: "audio/webm" })).toEqual({ ok: false, error: "invalid_dictation_audio" });
    expect(parseDictationBody({ audio: b64(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])), mediaType: "audio/webm" })).toEqual({ ok: false, error: "invalid_dictation_audio" });
    const big = new Uint8Array(DICTATION_MAX_BYTES + 1); big.set([0x1a, 0x45, 0xdf, 0xa3]);
    expect(parseDictationBody({ audio: b64(big), mediaType: "audio/webm" })).toEqual({ ok: false, error: "dictation_audio_too_large" });
  });
});

describe("cleanTranscript", () => {
  it("removes control characters, collapses spaces, trims and bounds the text", () => {
    expect(cleanTranscript("  add\u0000 a   login\tpage \n")).toBe("add a login page");
    expect(cleanTranscript("x".repeat(9_000))).toHaveLength(8_000);
  });
});
