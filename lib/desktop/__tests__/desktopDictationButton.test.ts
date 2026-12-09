// @vitest-environment jsdom
import { createElement, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DictationButton, VOICE_SILENCE_STOP_MS } from "../../../desktop/src/components/DictationButton";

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

describe("DictationButton live voice typing", () => {
  afterEach(() => {
    delete (globalThis as unknown as Record<string, unknown>).MediaRecorder;
    delete (window as unknown as Record<string, unknown>).AudioContext;
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
    vi.useRealTimers();
  });

  function Harness(props: { initial?: string; onChange?: (draft: string) => void; transcribe?: never }) {
    const [draft, setDraft] = useState(props.initial ?? "");
    return createElement("div", null,
      createElement("textarea", { "aria-label": "Draft", value: draft, onChange: (event: { target: { value: string } }) => setDraft(event.target.value) }),
      createElement(DictationButton, { draft, onDraft: (text: string) => { setDraft(text); props.onChange?.(text); }, transcribe: props.transcribe }));
  }

  it("shows words in the box while they are spoken and keeps them when the phrase finishes", () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
    render(createElement(Harness, { initial: "Plan:" }));
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    const rec = FakeRec.last!;
    expect(rec.interimResults).toBe(true);
    const box = screen.getByRole("textbox", { name: "Draft" }) as HTMLTextAreaElement;
    act(() => rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "add a" }], { isFinal: false })] }));
    expect(box.value).toBe("Plan: add a");
    act(() => rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "add a login page" }], { isFinal: false })] }));
    expect(box.value).toBe("Plan: add a login page");
    act(() => rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "add a login page." }], { isFinal: true })] }));
    act(() => rec.onresult?.({ resultIndex: 1, results: [Object.assign([{ transcript: "add a login page." }], { isFinal: true }), Object.assign([{ transcript: "then ship" }], { isFinal: false })] }));
    expect(box.value).toBe("Plan: add a login page. Then ship");
  });

  it("stops listening when the person types, so words are never doubled", () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
    render(createElement(Harness));
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    const rec = FakeRec.last!;
    act(() => rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "hello" }], { isFinal: false })] }));
    const box = screen.getByRole("textbox", { name: "Draft" }) as HTMLTextAreaElement;
    expect(box.value).toBe("Hello");
    fireEvent.change(box, { target: { value: "Hello world" } });
    expect(rec.abort).toHaveBeenCalled();
    act(() => rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "hello" }], { isFinal: true })] }));
    expect(box.value).toBe("Hello world");
    expect(screen.getByRole("button", { name: "Dictate" })).toBeTruthy();
  });

  it("stops when asked (Escape in the composer)", () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
    const view = render(createElement(DictationButton, { draft: "", onDraft: () => {} }));
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    view.rerender(createElement(DictationButton, { draft: "", onDraft: () => {}, stopKey: 1 }));
    expect(FakeRec.last!.stop).toHaveBeenCalled();
  });

  it("records in segments cut at pauses and fills the draft in order while recording goes on", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    let loud = true;
    class FakeAudioContext {
      createAnalyser() { return { fftSize: 1024, getByteTimeDomainData: (buf: Uint8Array) => buf.fill(loud ? 200 : 128) }; }
      createMediaStreamSource() { return { connect: () => {} }; }
      close() { return Promise.resolve(); }
    }
    (window as unknown as Record<string, unknown>).AudioContext = FakeAudioContext;
    const recorders: FakeRecorder[] = [];
    class SegmentRecorder extends FakeRecorder { constructor(stream: unknown, options?: { mimeType?: string }) { super(stream, options); recorders.push(this); } }
    (globalThis as unknown as Record<string, unknown>).MediaRecorder = SegmentRecorder;
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })) } });
    const answers = ["first part.", "second part"];
    const transcribe = vi.fn(async (_audio: string, _type: string, _context?: string) => ({ ok: true as const, data: { text: answers.shift()! } }));
    render(createElement(Harness, { transcribe: transcribe as never }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dictate" })); });
    expect(recorders).toHaveLength(1);
    await act(async () => { vi.advanceTimersByTime(1000); });
    loud = false;
    await act(async () => { vi.advanceTimersByTime(800); });
    expect(recorders).toHaveLength(2);
    expect(recorders[0].stop).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Stop dictation" })).toBeTruthy();
    vi.useRealTimers();
    const box = screen.getByRole("textbox", { name: "Draft" }) as HTMLTextAreaElement;
    await vi.waitFor(() => expect(box.value).toBe("First part."));
    loud = true;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Stop dictation" })); });
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(recorders[1].stop).toHaveBeenCalled();
  });
  it("says Mic on beside the button only while the microphone is open", () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
    render(createElement(DictationButton, { onPhrase: () => {} }));
    expect(screen.queryByText("Mic on")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
    expect(screen.getByText("Mic on")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop dictation" }));
    expect(screen.queryByText("Mic on")).toBeNull();
  });
  it("switches the microphone off after a minute with no speech, and says so", () => {
    vi.useFakeTimers();
    try {
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
      render(createElement(DictationButton, { onPhrase: () => {} }));
      fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
      const rec = FakeRec.last!;
      act(() => { vi.advanceTimersByTime(40_000); });
      act(() => rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "still here" }], { isFinal: true })] }));
      act(() => { vi.advanceTimersByTime(40_000); });
      expect(rec.stop).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(VOICE_SILENCE_STOP_MS); });
      expect(rec.stop).toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Dictate" })).toBeTruthy();
      expect(screen.getByRole("alert").textContent).toMatch(/no speech/);
    } finally { vi.useRealTimers(); }
  });
  it("switches the microphone off when the person leaves the window, but not for the first moments", () => {
    vi.useFakeTimers();
    try {
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
      render(createElement(DictationButton, { onPhrase: () => {} }));
      fireEvent.click(screen.getByRole("button", { name: "Dictate" }));
      const rec = FakeRec.last!;
      act(() => { window.dispatchEvent(new Event("blur")); });
      expect(rec.stop).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(5_000); });
      act(() => { window.dispatchEvent(new Event("blur")); });
      expect(rec.stop).toHaveBeenCalled();
      expect(screen.getByRole("alert").textContent).toMatch(/left the window/);
    } finally { vi.useRealTimers(); }
  });
});
