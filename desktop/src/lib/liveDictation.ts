/**
 * Live voice typing (pure parts). Words appear in the message box while the person speaks, the way
 * the Claude app does it: the phrase still being recognised is shown in place and replaced as it
 * firms up, finished phrases are kept, and nothing is ever sent automatically.
 */
import { appendTranscript } from "./dictation";

type ResultList = ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;

/** Finished phrases from this event, and the text still being recognised after them. */
export function liveResults(event: { resultIndex: number; results: ResultList }): { finals: string[]; interim: string } {
  const finals: string[] = [];
  let interim = "";
  for (let i = event.resultIndex; i < event.results.length; i++) {
    const r = event.results[i];
    const text = r?.[0]?.transcript ?? "";
    if (!text.trim()) continue;
    if (r.isFinal) finals.push(text);
    else interim = interim ? `${interim} ${text.trim()}` : text.trim();
  }
  return { finals, interim };
}

const SPOKEN_BREAKS: Record<string, string> = { "new line": "\n", "next line": "\n", "new paragraph": "\n\n" };

/**
 * Adds a spoken phrase to the draft. Starts a sentence with a capital letter, keeps a capital "I",
 * and turns a phrase that is only "new line" or "new paragraph" into a line break.
 */
export function appendSpoken(current: string, phrase: string, maxLength = 8000): string {
  const p = phrase.replace(/\s+/g, " ").trim();
  if (!p) return current;
  const command = SPOKEN_BREAKS[p.toLowerCase().replace(/[.!?,]+$/, "")];
  if (command) return `${current.replace(/[ \t]+$/, "")}${command}`.slice(0, maxLength);
  const startsSentence = !current.trim() || /[.!?]["')\]]?\s*$/.test(current) || /\n\s*$/.test(current);
  let text = p.replace(/\bi\b(?![.-]\w)/g, "I");
  if (startsSentence) text = text.charAt(0).toLocaleUpperCase() + text.slice(1);
  if (/\n$/.test(current)) return `${current}${text}`.slice(0, maxLength);
  return appendTranscript(current, text, maxLength);
}

/** The end of the draft, sent with a recorded segment so the next words continue it naturally. */
export function transcriptionContext(draft: string, maxLength = 400): string {
  const tail = draft.slice(-maxLength);
  const cut = tail.length === maxLength ? tail.replace(/^\S*\s/, "") : tail;
  return cut.trim();
}

/** Voice-activity thresholds for cutting a recording into segments at natural pauses. */
export const SEGMENT_LIMITS = { minSpeechMs: 700, pauseMs: 650, maxMs: 14_000, speechLevel: 0.02 } as const;

/** Whether to cut the current segment now: after a pause that follows real speech, or at the length cap. */
export function shouldCutSegment(state: { elapsedMs: number; speechMs: number; quietMs: number }, limits = SEGMENT_LIMITS): boolean {
  if (state.elapsedMs >= limits.maxMs) return state.speechMs > 0;
  return state.speechMs >= limits.minSpeechMs && state.quietMs >= limits.pauseMs;
}

/** Root-mean-square level (0–1) of one block of audio samples centred on 128. */
export function audioLevel(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) { const v = (samples[i] - 128) / 128; sum += v * v; }
  return Math.sqrt(sum / samples.length);
}

/**
 * Delivers results in the order they were started, even when later ones finish first.
 * `reserve()` returns the function that completes that slot; `null` means the slot had no text.
 */
export function orderedDelivery(deliver: (text: string) => void): { reserve: () => (text: string | null) => void; pending: () => number } {
  let next = 0;
  let issued = 0;
  const done = new Map<number, string | null>();
  return {
    reserve() {
      const slot = issued++;
      let settled = false;
      return (text: string | null) => {
        if (settled) return;
        settled = true;
        done.set(slot, text);
        while (done.has(next)) {
          const value = done.get(next)!;
          done.delete(next);
          next++;
          if (value) deliver(value);
        }
      };
    },
    pending: () => issued - next,
  };
}
