import { describe, expect, it } from "vitest";
import { decideRating, gapKeywords, incidentFollowUpAction, knowledgeGaps, readIncidentWatch, readRatings, recordRating, type RatingRecord } from "../feedback";
import { issueRatingToken, verifyRatingToken } from "../tokens";
import { composeReply } from "../replies";
import { finalizeReply, forbiddenClaims } from "../kernel";

const SECRET = "test-secret-at-least-16-chars";
const NOW = new Date("2026-12-05T10:00:00Z");
const r = (reply: number, value: "solved" | "not_solved", comment?: string): RatingRecord => ({ reply, value, at: NOW.toISOString(), ...(comment ? { comment } : {}) });

describe("rating tokens", () => {
  it("round-trips and expires after 30 days", () => {
    const t = issueRatingToken(SECRET, { leadId: "lead_1", reply: 2 }, NOW);
    expect(verifyRatingToken(SECRET, t, NOW)).toEqual({ leadId: "lead_1", reply: 2 });
    expect(verifyRatingToken(SECRET, t, new Date(NOW.getTime() + 31 * 86_400_000))).toBeNull();
  });
  it("refuses another secret, another purpose and tampering", () => {
    const t = issueRatingToken(SECRET, { leadId: "lead_1", reply: 1 }, NOW);
    expect(verifyRatingToken("another-secret-of-16-chars", t, NOW)).toBeNull();
    expect(verifyRatingToken(SECRET, t.replace(/.$/, (c) => (c === "A" ? "B" : "A")), NOW)).toBeNull();
    expect(verifyRatingToken(SECRET, 42, NOW)).toBeNull();
  });
});

describe("decideRating", () => {
  it("thanks on solved and records nothing twice", () => {
    expect(decideRating([], { reply: 1, value: "solved", comment: "" }, false)).toEqual({ kind: "thank" });
    expect(decideRating([r(1, "solved")], { reply: 1, value: "solved", comment: "" }, false)).toEqual({ kind: "unchanged" });
  });
  it("needs a short note before re-answering", () => {
    expect(decideRating([], { reply: 1, value: "not_solved", comment: "no" }, false)).toEqual({ kind: "needs_comment" });
    expect(decideRating([], { reply: 1, value: "not_solved", comment: "The link says expired" }, false)).toEqual({ kind: "reopen" });
  });
  it("passes to a person on a second not-solved answer, never loops", () => {
    expect(decideRating([r(1, "not_solved", "still broken")], { reply: 2, value: "not_solved", comment: "Still the same error" }, false)).toEqual({ kind: "escalate" });
  });
  it("changing the note on the same reply re-answers instead of escalating", () => {
    expect(decideRating([r(1, "not_solved", "first note")], { reply: 1, value: "not_solved", comment: "a different note" }, false)).toEqual({ kind: "reopen" });
  });
  it("only records once the conversation is already with a person", () => {
    expect(decideRating([r(1, "not_solved", "x")], { reply: 2, value: "not_solved", comment: "still wrong here" }, true)).toEqual({ kind: "unchanged" });
  });
  it("recordRating replaces the same reply and keeps others", () => {
    const next = recordRating([r(1, "not_solved", "a"), r(2, "solved")], r(1, "solved"));
    expect(next.map((x) => [x.reply, x.value])).toEqual([[2, "solved"], [1, "solved"]]);
  });
  it("readRatings drops malformed entries", () => {
    expect(readRatings([{ reply: 1, value: "solved", at: "x" }, { reply: "1", value: "solved", at: "x" }, { reply: 2, value: "meh", at: "x" }, null])).toHaveLength(1);
    expect(readRatings("nope")).toEqual([]);
  });
});

describe("incident follow-ups", () => {
  const watch = { since: "2026-12-05T08:00:00Z", problems: ["Deployments is down"] };
  it("sends once everything works, waits otherwise, expires after a week", () => {
    expect(incidentFollowUpAction(watch, [], NOW)).toBe("send");
    expect(incidentFollowUpAction(watch, ["Deployments is degraded"], NOW)).toBe("wait");
    expect(incidentFollowUpAction(watch, null, NOW)).toBe("wait");
    expect(incidentFollowUpAction(watch, [], new Date("2026-12-13T10:00:00Z"))).toBe("expire");
  });
  it("reads only well-formed watches", () => {
    expect(readIncidentWatch(watch)).toEqual(watch);
    expect(readIncidentWatch({ since: "not a date" })).toBeNull();
    expect(readIncidentWatch(null)).toBeNull();
  });
  it("the follow-up reply passes the guardrails and links the status page", () => {
    const c = composeReply({ kind: "incident_resolved", problems: ["Deployments is down"] });
    const text = finalizeReply({ body: c.body, greetingName: "Dana", disclose: false });
    expect(forbiddenClaims(text)).toEqual([]);
    expect(text).toContain("/status");
    expect(text).toContain("AI assistant");
  });
  it("the hand-off reply for unsatisfied customers passes the guardrails", () => {
    const c = composeReply({ kind: "escalated", reason: "customer_unsatisfied" });
    expect(forbiddenClaims(c.body)).toEqual([]);
    expect(c.body).toContain("person on our team");
  });
});

describe("knowledge gaps", () => {
  it("drops filler words and stems", () => {
    expect(gapKeywords("How do I connect my GitLab runners using tokens?")).toEqual(["connect", "gitlab", "runner", "token"]);
  });
  it("groups questions that share main words and ranks by count", () => {
    const gaps = knowledgeGaps([
      { text: "How do I connect GitLab runners?", at: "2026-12-01T00:00:00Z" },
      { text: "Connecting self-hosted GitLab runners fails", at: "2026-12-02T00:00:00Z" },
      { text: "Where is the Terraform drift report?", at: "2026-12-03T00:00:00Z" },
      { text: "GitLab runners connect timeout", at: "2026-12-04T00:00:00Z" },
    ]);
    expect(gaps[0].questions).toBe(3);
    expect(gaps[0].topic).toMatch(/gitlab|runner|connect/);
    expect(gaps[0].lastAt).toBe("2026-12-04T00:00:00Z");
    expect(gaps[1].questions).toBe(1);
  });
});
