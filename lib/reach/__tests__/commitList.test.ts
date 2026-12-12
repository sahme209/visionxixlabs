import { describe, expect, it } from "vitest";
import { commitsSentence, summarizeCommits, ticketKeys } from "../commitList";

describe("ticketKeys", () => {
  it("finds ticket keys and pull request numbers, not standards", () => {
    expect(ticketKeys("PAY-12: fix UTF-8 and SHA-256 handling (see V19-4, #88)")).toEqual(["PAY-12", "V19-4", "#88"]);
    expect(ticketKeys("bump node-20 and x-1")).toEqual([]);
  });
});

describe("summarizeCommits", () => {
  const commits = [
    { sha: "1".repeat(40), message: "PAY-12 add refunds\n\nbody", author: "Dana", at: "2026-12-10T10:00:00Z" },
    { sha: "2".repeat(40), message: "Fix refund rounding (PAY-12, #88)", author: "Lee", at: "2026-12-11T10:00:00Z" },
  ];
  it("lists newest first, keeps tickets and authors once", () => {
    const s = summarizeCommits(commits, 2);
    expect(s.shown.map((c) => c.title)).toEqual(["Fix refund rounding (PAY-12, #88)", "PAY-12 add refunds"]);
    expect(s.tickets).toEqual(["PAY-12", "#88"]);
    expect(commitsSentence(s)).toBe("2 commits by Dana and Lee, naming PAY-12 and #88.");
  });
  it("says when no ticket is named, and counts what the server reports", () => {
    expect(commitsSentence(summarizeCommits([{ sha: "3".repeat(40), message: "tidy", author: null, at: null }], 300))).toBe("300 commits, naming no ticket.");
  });
});
