import { describe, expect, it } from "vitest";
import { canCheckNow, isNewMismatch, liveTruth, readCommit, readingDue, sameCommit, validateSource } from "../liveTruth";

const NOW = new Date("2026-12-07T12:00:00Z");
const min = (m: number) => new Date(NOW.getTime() - m * 60_000);
const A = "3f2a91c7d4e5b6a7c8d9e0f1a2b3c4d5e6f7a8b9";
const B = "9b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c";
const C = "0a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3";
const claimed = { executionId: "ex2", commitSha: A, liveSince: min(30) };
const previous = { executionId: "ex1", commitSha: B, liveSince: min(300) };

describe("validateSource", () => {
  it("accepts a public https address and lower-cases the header", () => {
    expect(validateSource({ versionUrl: "https://api.example.com/version", headerName: "X-Commit-Sha" })).toEqual({ ok: true, value: { versionUrl: "https://api.example.com/version", headerName: "x-commit-sha" } });
  });
  it("refuses http, private hosts and bad headers", () => {
    expect(validateSource({ versionUrl: "http://api.example.com/version" })).toEqual({ ok: false, error: "url_invalid" });
    expect(validateSource({ versionUrl: "https://localhost/version" })).toEqual({ ok: false, error: "url_invalid" });
    expect(validateSource({ versionUrl: "https://10.0.0.1/version" })).toEqual({ ok: false, error: "url_invalid" });
    expect(validateSource({ versionUrl: "https://api.example.com/v", headerName: "bad header" })).toEqual({ ok: false, error: "header_invalid" });
  });
});

describe("readCommit", () => {
  const ok = (body: string | null, header: string | null = null) => ({ kind: "response" as const, status: 200, body, header });
  it("reads a commit from a known JSON key, even nested", () => {
    expect(readCommit(ok(JSON.stringify({ version: "1.4.2", build: { commit: A } })), null)).toEqual({ servedSha: A, failure: null });
  });
  it("reads a short commit from plain text", () => {
    expect(readCommit(ok("3f2a91c\n"), null)).toEqual({ servedSha: "3f2a91c", failure: null });
  });
  it("counts a short and long spelling of the same commit once", () => {
    expect(readCommit(ok(`commit ${A} (3f2a91c)`), null)).toEqual({ servedSha: A, failure: null });
  });
  it("refuses two different commits instead of guessing", () => {
    expect(readCommit(ok(`${A} ${B}`), null)).toEqual({ servedSha: null, failure: "more_than_one_commit" });
  });
  it("says when there is no commit, and ignores plain numbers and words", () => {
    expect(readCommit(ok("ok 2026120 deadbeef"), null)).toEqual({ servedSha: null, failure: "no_commit_found" });
  });
  it("reads the named header only", () => {
    expect(readCommit(ok(null, A), "x-commit")).toEqual({ servedSha: A, failure: null });
    expect(readCommit(ok(null, null), "x-commit")).toEqual({ servedSha: null, failure: "no_commit_found" });
  });
  it("treats an error status or a failed request as not known", () => {
    expect(readCommit({ kind: "response", status: 503, body: A, header: null }, null)).toEqual({ servedSha: null, failure: "unexpected_status" });
    expect(readCommit({ kind: "error", failure: "timeout" }, null)).toEqual({ servedSha: null, failure: "timeout" });
  });
});

describe("sameCommit", () => {
  it("matches prefixes of at least 7 characters, any case", () => {
    expect(sameCommit(A, "3F2A91C")).toBe(true);
    expect(sameCommit(A, "3f2a91")).toBe(false);
    expect(sameCommit(A, B)).toBe(false);
    expect(sameCommit(null, A)).toBe(false);
  });
});

describe("liveTruth", () => {
  const reading = (servedSha: string | null, ago = 2, failure: null | "timeout" = null) => ({ at: min(ago), servedSha, failure });
  it("matches when the service serves what V19 deployed", () => {
    const t = liveTruth({ claimed, previous, reading: reading(A.slice(0, 7)), now: NOW });
    expect(t.verdict).toBe("matches");
    expect(t.sentence).toContain("3f2a91c");
  });
  it("names the release before when the service still serves it", () => {
    const t = liveTruth({ claimed, previous, reading: reading(B), now: NOW });
    expect(t.verdict).toBe("serving_previous");
    expect(t.sentence).toContain("still answers 9b1c2d3");
  });
  it("says a different commit when it is neither", () => {
    expect(liveTruth({ claimed, previous, reading: reading(C), now: NOW }).verdict).toBe("serving_other");
  });
  it("is not known without a release, a commit, a reading, or with a failed reading", () => {
    expect(liveTruth({ claimed: null, previous: null, reading: reading(A), now: NOW }).reason).toBe("no_release");
    expect(liveTruth({ claimed: { ...claimed, commitSha: null }, previous, reading: reading(A), now: NOW }).reason).toBe("release_has_no_commit");
    expect(liveTruth({ claimed, previous, reading: null, now: NOW }).reason).toBe("no_reading");
    const failed = liveTruth({ claimed, previous, reading: reading(null, 2, "timeout"), now: NOW });
    expect(failed).toMatchObject({ verdict: "not_known", reason: "timeout" });
  });
  it("never trusts an old answer: stale, or older than the release", () => {
    expect(liveTruth({ claimed, previous, reading: reading(A, 16), now: NOW }).reason).toBe("stale");
    expect(liveTruth({ claimed, previous, reading: reading(B, 31), now: NOW }).reason).toBe("reading_before_release");
  });
  it("never uses the word safe", () => {
    for (const r of [reading(A), reading(B), reading(C), null]) expect(liveTruth({ claimed, previous, reading: r, now: NOW }).sentence.toLowerCase()).not.toContain("safe");
  });
});

describe("timing rules", () => {
  it("is due every five minutes and check-now at most once a minute", () => {
    expect(readingDue(null, NOW)).toBe(true);
    expect(readingDue(min(5), NOW)).toBe(true);
    expect(readingDue(min(2), NOW)).toBe(false);
    expect(canCheckNow(new Date(NOW.getTime() - 30_000), NOW)).toBe(false);
    expect(canCheckNow(min(1), NOW)).toBe(true);
  });
  it("records a mismatch once per release", () => {
    expect(isNewMismatch("serving_other", null)).toBe(true);
    expect(isNewMismatch("serving_other", "matches")).toBe(true);
    expect(isNewMismatch("serving_previous", "serving_other")).toBe(false);
    expect(isNewMismatch("matches", null)).toBe(false);
  });
});
