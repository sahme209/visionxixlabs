import { describe, expect, it } from "vitest";
import { bucketFor, draftQuality, editStats, readQualityEvent, readStoredPairs, redactForTraining, trainingJsonl, wordDiff, type QualityEvent } from "../draftQuality";

describe("word diff and edit size", () => {
  it("is empty work when nothing changed, ignoring case and spacing", () => {
    expect(editStats("Thanks for  writing.", "thanks for writing.")).toMatchObject({ editRatio: 0, bucket: "as_drafted", kept: 3 });
  });
  it("finds removed and added words in order", () => {
    expect(wordDiff("We will look at it today.", "We will check it today, Dana.")).toEqual([
      { op: "same", text: "We will" }, { op: "removed", text: "look at" }, { op: "added", text: "check" },
      { op: "same", text: "it" }, { op: "removed", text: "today." }, { op: "added", text: "today, Dana." },
    ]);
    const s = editStats("We will look at it today.", "We will check it today, Dana.");
    expect(s).toMatchObject({ draftWords: 6, sentWords: 6, kept: 3, removed: 3, added: 3, editRatio: 0.5, bucket: "heavy" });
  });
  it("calls a full rewrite a rewrite and handles empty text", () => {
    expect(editStats("Alpha beta gamma.", "Something else entirely here.").bucket).toBe("rewritten");
    expect(editStats("", "")).toMatchObject({ editRatio: 0, bucket: "as_drafted" });
    expect([0, 0.1, 0.15, 0.3, 0.5, 0.51].map(bucketFor)).toEqual(["as_drafted", "light", "light", "heavy", "heavy", "rewritten"]);
  });
});

describe("summary over audit records", () => {
  const now = new Date("2026-12-08T12:00:00Z");
  const sent = (at: string, editRatio: number) => readQualityEvent({ action: "support_handoff_reply_sent", createdAt: at, leadId: "l", metadata: { edit: { draftWords: 10, sentWords: 10, kept: 9, removed: 1, added: 1, editRatio } } })!;
  it("reads only known records and never trusts a bad ratio", () => {
    expect(readQualityEvent({ action: "other", createdAt: "x", leadId: null, metadata: {} })).toBeNull();
    expect(readQualityEvent({ action: "support_handoff_drafted", createdAt: "x", leadId: null, metadata: { accepted: false, reason: "made_up" } })).toMatchObject({ accepted: false, reason: null });
    expect(readQualityEvent({ action: "support_handoff_reply_sent", createdAt: "x", leadId: null, metadata: { edit: { editRatio: 7 } } })).toMatchObject({ stats: null });
    expect(readQualityEvent({ action: "support_handoff_reply_sent", createdAt: "x", leadId: null, metadata: { edit: null } })).toMatchObject({ stats: null });
  });
  it("counts drafts, refusals, buckets, the median and weeks, and writes the headline", () => {
    const events: QualityEvent[] = [
      { kind: "drafted", at: "2026-12-07T10:00:00Z", accepted: true, reason: null },
      { kind: "drafted", at: "2026-12-07T10:00:00Z", accepted: false, reason: "unknown_link" },
      { kind: "drafted", at: "2025-01-01T10:00:00Z", accepted: true, reason: null },
      sent("2026-12-07T11:00:00Z", 0), sent("2026-12-01T11:00:00Z", 0.1), sent("2026-11-20T11:00:00Z", 0.6),
      { kind: "sent", at: "2026-12-07T12:00:00Z", leadId: null, stats: null },
    ];
    const q = draftQuality(events, now);
    expect(q).toMatchObject({ drafts: 2, accepted: 1, sent: 4, measured: 3, medianEditRatio: 0.1, usablePct: 67 });
    expect(q.refused.unknown_link).toBe(1);
    expect(q.buckets).toEqual({ as_drafted: 1, light: 1, heavy: 0, rewritten: 1 });
    expect(q.weeks).toHaveLength(12);
    expect(q.weeks.at(-1)).toMatchObject({ weekStart: "2026-12-07", sent: 2, medianEditRatio: 0 });
    expect(q.headline).toBe("67% of the 3 replies you sent went out as drafted or with a light edit. You changed 10% of the words in a typical draft.");
  });
  it("says plainly when there is nothing to measure yet", () => {
    expect(draftQuality([], now).headline).toMatch(/has not drafted/);
    expect(draftQuality([{ kind: "drafted", at: "2026-12-07T10:00:00Z", accepted: true, reason: null }], now).headline).toMatch(/None has been sent yet/);
  });
});

describe("training pairs", () => {
  const pair = { draftedAt: "2026-12-07T10:00:00Z", sentAt: "2026-12-07T10:05:00Z", system: "You are V19 Support.", user: "<customer>Reach me at dana@acme.test or +1 (404) 555-0100, card 4242 4242 4242 4242</customer>", draft: "We will look at it.", sent: "We will check it today.", editRatio: 0.4 };
  it("redacts emails, numbers, cards, secrets and link tokens", () => {
    const r = redactForTraining("dana@acme.test sk-abcdefghijklmnop https://x.test/a?token=abc123 card 4242 4242 4242 4242 call +1 404 555 0100");
    expect(r).not.toMatch(/dana@acme|abcdefghijklmnop|abc123|4242|555/);
    expect(r).toContain("[email]");
  });
  it("reads only complete stored pairs", () => {
    expect(readStoredPairs({ handOffPairs: [pair, { ...pair, sent: 3 }, null, { ...pair, editRatio: 2 }] })).toEqual([pair]);
    expect(readStoredPairs(null)).toEqual([]);
  });
  it("writes one redacted chat example per pair, oldest first, with the draft as the rejected answer", () => {
    const lines = trainingJsonl([{ ...pair, sentAt: "2026-12-08T00:00:00Z", editRatio: 0 }, pair]).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0].messages.map((x: { role: string }) => x.role)).toEqual(["system", "user", "assistant"]);
    expect(lines[0].messages[2].content).toBe("We will check it today.");
    expect(lines[0].messages[1].content).not.toMatch(/dana@acme|4242|555/);
    expect(lines[0].meta).toMatchObject({ source: "v19_support_handoff", editRatio: 0.4, bucket: "heavy", rejected: "We will look at it." });
    expect(lines[1].meta.rejected).toBeNull();
    expect(trainingJsonl([])).toBe("");
  });
});
