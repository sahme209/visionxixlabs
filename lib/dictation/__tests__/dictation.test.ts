import { describe, expect, it } from "vitest";
import { appendTranscript, dictationErrorMessage, finalPhrases, recognitionConstructor } from "../dictation";

describe("dictation", () => {
  it("appends phrases with one space and trims", () => {
    expect(appendTranscript("", "  deploy   to staging ")).toBe("deploy to staging");
    expect(appendTranscript("check", "readiness")).toBe("check readiness");
    expect(appendTranscript("check ", "readiness")).toBe("check readiness");
    expect(appendTranscript("same", "   ")).toBe("same");
    expect(appendTranscript("a", "b".repeat(20), 10)).toHaveLength(10);
  });
  it("keeps only final results", () => {
    const r = (t: string, isFinal: boolean) => Object.assign([{ transcript: t }], { isFinal });
    expect(finalPhrases({ resultIndex: 1, results: [r("old", true), r("interim", false), r("new", true)] })).toEqual(["new"]);
  });
  it("finds the constructor only where it exists", () => {
    function Rec() {}
    expect(recognitionConstructor({})).toBeNull();
    expect(recognitionConstructor(undefined)).toBeNull();
    expect(recognitionConstructor({ webkitSpeechRecognition: Rec })).toBe(Rec);
    expect(recognitionConstructor({ SpeechRecognition: Rec, webkitSpeechRecognition: () => 0 })).toBe(Rec);
  });
  it("maps errors to plain messages", () => {
    expect(dictationErrorMessage("not-allowed").kind).toBe("denied");
    expect(dictationErrorMessage("network").message).toMatch(/system dictation/);
    expect(dictationErrorMessage("weird").kind).toBe("unavailable");
  });
});

describe("recorded dictation helpers", () => {
  it("picks the first recording format the web view supports", async () => {
    const { recordingMimeType } = await import("../dictation");
    expect(recordingMimeType(type => type.startsWith("audio/webm"))).toBe("audio/webm;codecs=opus");
    expect(recordingMimeType(type => type === "audio/mp4")).toBe("audio/mp4");
    expect(recordingMimeType(() => { throw new Error("probe"); })).toBeNull();
  });
  it("explains server refusals in plain words", async () => {
    const { serverDictationMessage } = await import("../dictation");
    expect(serverDictationMessage("workspace_ai_credit_pool_exhausted")).toMatch(/AI credits/);
    expect(serverDictationMessage("dictation_needs_hosted_model")).toMatch(/AI credits/);
    expect(serverDictationMessage("workspace_ai_disabled")).toMatch(/isn't available/);
    expect(serverDictationMessage("dictation_audio_too_large")).toMatch(/four minutes/);
    expect(serverDictationMessage("dictation_failed")).toMatch(/Try again/);
  });
});
