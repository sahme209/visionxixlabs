// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DictationButton } from "../../../desktop/src/components/DictationButton";

class FakeRec {
  static last: FakeRec | null = null;
  continuous = false; interimResults = true; lang = "";
  onresult: ((e: unknown) => void) | null = null; onerror: ((e: { error: string }) => void) | null = null; onend: (() => void) | null = null;
  start = vi.fn(); stop = vi.fn(() => this.onend?.()); abort = vi.fn();
  constructor() { FakeRec.last = this; }
}

afterEach(() => { cleanup(); delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition; FakeRec.last = null; });

describe("DictationButton", () => {
  it("stays visible without speech recognition and explains system dictation instead", () => {
    const onUseSystemDictation = vi.fn();
    render(createElement(DictationButton, { onPhrase: () => {}, onUseSystemDictation }));
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    expect(onUseSystemDictation).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert").textContent).toMatch(/speak/i);
  });
  it("passes final phrases to the caller and never sends", () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
    const onPhrase = vi.fn();
    render(createElement(DictationButton, { onPhrase }));
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    const rec = FakeRec.last!;
    expect(rec.start).toHaveBeenCalled();
    expect(rec.continuous).toBe(true);
    expect(rec.interimResults).toBe(false);
    act(() => rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "ship it" }], { isFinal: true })] }));
    expect(onPhrase).toHaveBeenCalledWith("ship it");
    fireEvent.click(screen.getByRole("button", { name: "Stop dictation" }));
    expect(rec.stop).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Dictate" })).toBeTruthy();
  });
  it("shows a plain message when the microphone is blocked", () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
    render(createElement(DictationButton, { onPhrase: () => {} }));
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    act(() => FakeRec.last!.onerror?.({ error: "not-allowed" }));
    expect(screen.getByRole("alert").textContent).toMatch(/Microphone access is off/);
  });
  it("switches to system dictation when the web view's speech service is unreachable", () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
    const onUseSystemDictation = vi.fn();
    render(createElement(DictationButton, { onPhrase: () => {}, onUseSystemDictation }));
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    act(() => FakeRec.last!.onerror?.({ error: "network" }));
    expect(onUseSystemDictation).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert").textContent).toMatch(/speak/i);
    FakeRec.last = null;
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    expect(FakeRec.last).toBeNull();
  });
});

class FakeRecorder {
  static last: FakeRecorder | null = null;
  static isTypeSupported = (type: string) => type === "audio/mp4";
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: unknown, options?: { mimeType?: string }) { this.mimeType = options?.mimeType ?? ""; FakeRecorder.last = this; }
  start = vi.fn(() => { this.state = "recording"; });
  stop = vi.fn(() => { this.state = "inactive"; this.ondataavailable?.({ data: new Blob([new Uint8Array(2048)], { type: this.mimeType }) }); this.onstop?.(); });
}

describe("DictationButton recording through V19", () => {
  const track = { stop: vi.fn() };
  function installRecorder() {
    (globalThis as unknown as Record<string, unknown>).MediaRecorder = FakeRecorder;
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) } });
  }
  afterEach(() => {
    delete (globalThis as unknown as Record<string, unknown>).MediaRecorder;
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
    FakeRecorder.last = null; track.stop.mockClear();
  });

  it("records a clip, turns it into text and puts it in the draft without sending", async () => {
    installRecorder();
    const onPhrase = vi.fn();
    const transcribe = vi.fn(async () => ({ ok: true as const, data: { text: "add a login page" } }));
    render(createElement(DictationButton, { onPhrase, transcribe }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dictate" })); });
    expect(FakeRecorder.last?.mimeType).toBe("audio/mp4");
    expect(screen.getByRole("button", { name: "Stop dictation" })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop dictation" })); });
    await vi.waitFor(() => expect(onPhrase).toHaveBeenCalledWith("add a login page"));
    expect(transcribe).toHaveBeenCalledWith(expect.any(String), "audio/mp4");
    expect(track.stop).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Dictate" })).toBeTruthy();
  });

  it("explains a refused clip in plain words", async () => {
    installRecorder();
    const transcribe = vi.fn(async () => ({ ok: false as const, error: "workspace_ai_credit_pool_exhausted" }));
    render(createElement(DictationButton, { onPhrase: () => {}, transcribe }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dictate" })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop dictation" })); });
    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/credit/i));
  });

  it("uploads nothing when the chat closes mid-recording", async () => {
    installRecorder();
    const transcribe = vi.fn();
    const view = render(createElement(DictationButton, { onPhrase: () => {}, transcribe }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dictate" })); });
    view.unmount();
    expect(FakeRecorder.last?.stop).toHaveBeenCalled();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("offers recording when the web view's speech service is unreachable", async () => {
    installRecorder();
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
    const transcribe = vi.fn(async () => ({ ok: true as const, data: { text: "hi" } }));
    render(createElement(DictationButton, { onPhrase: () => {}, transcribe }));
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    act(() => FakeRec.last!.onerror?.({ error: "network" }));
    expect(screen.getByRole("alert").textContent).toMatch(/record instead/);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dictate" })); });
    expect(FakeRecorder.last?.start).toHaveBeenCalled();
  });
});
