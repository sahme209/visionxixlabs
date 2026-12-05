import { describe, expect, it } from "vitest";
import { readConversation, supportOverview, type SupportLeadRow } from "../supportOverview";

const row = (id: string, source: string, support: Record<string, unknown> | null, at = "2026-12-01T10:00:00.000Z"): SupportLeadRow => ({
  id, name: null, email: `${id}@example.test`, source, createdAt: at, updatedAt: at, fullPayload: support ? { email: "x", support } : { email: "x" },
});
const msgs = (at: string) => [
  { role: "customer", text: "How do I reset my password?", at, intent: "password_reset" },
  { role: "v19_support", text: "I sent a reset link.", at, status: "resolved" },
];

describe("readConversation", () => {
  it("reads a stored conversation with plain topic words and the transcript", () => {
    const c = readConversation(row("l1", "support_email", { status: "resolved", intent: "password_reset", lastActions: ["Sent a password reset link."], messages: msgs("2026-12-01T11:00:00.000Z") }));
    expect(c).toMatchObject({ channel: "email", status: "resolved", topic: "Password reset", customerMessages: 1, replies: 1, lastAt: "2026-12-01T11:00:00.000Z", waitingOnYou: false });
    expect(c?.messages[0]).toEqual({ from: "customer", text: "How do I reset my password?", at: "2026-12-01T11:00:00.000Z", topic: "Password reset" });
  });

  it("skips leads that are not support conversations or were never handled", () => {
    expect(readConversation(row("l2", "website", { status: "resolved" }))).toBeNull();
    expect(readConversation(row("l3", "contact", null))).toBeNull();
    expect(readConversation(row("l4", "contact", { status: "new" }))).toBeNull();
    expect(readConversation(row("l5", "support_chat", { status: "made_up" }))).toBeNull();
  });

  it("labels escalations and drops malformed messages", () => {
    const c = readConversation(row("l6", "support_chat", { status: "escalated", escalation: "legal", intent: "legal", messages: [{ role: "admin", text: "x", at: "a" }, { role: "customer", text: 5, at: "a" }, "bad"] }));
    expect(c).toMatchObject({ escalation: "Legal matter", waitingOnYou: true, messages: [] });
    expect(readConversation(row("l6", "support_chat", { status: "escalated", escalation: "legal" }), { l6: { at: "2026-12-01T12:00:00.000Z" } })).toMatchObject({ waitingOnYou: false, answeredAt: "2026-12-01T12:00:00.000Z" });
  });
});

describe("supportOverview", () => {
  const rows = [
    row("a", "support_email", { status: "resolved", intent: "password_reset", messages: msgs("2026-12-01T09:00:00.000Z") }),
    row("b", "support_chat", { status: "resolved", intent: "how_to" }, "2026-12-01T08:00:00.000Z"),
    row("c", "contact", { status: "escalated", intent: "refund_request", escalation: "refund_outside_policy" }, "2026-11-30T08:00:00.000Z"),
    row("d", "support_email", { status: "escalated", intent: "legal", escalation: "legal" }, "2026-11-29T08:00:00.000Z"),
    row("e", "support_email", { status: "needs_info", intent: "bug_report" }),
    row("f", "support_email", { status: "ignored", intent: "spam" }),
    row("g", "website", { status: "resolved" }),
  ];

  it("counts outcomes and the share closed without the founder", () => {
    const o = supportOverview(rows, { c: { at: "2026-12-01T00:00:00.000Z" } });
    expect(o).toMatchObject({ conversations: 6, resolved: 2, passedToYou: 2, waitingOnYou: 1, waitingOnCustomer: 1, ignored: 1, selfResolvedPercent: 50 });
    expect(o.needsYou.map((c) => c.id)).toEqual(["d"]);
    expect(o.byChannel[0]).toEqual({ label: "Email", conversations: 4, passedToYou: 1 });
    expect(o.byTopic.find((t) => t.label === "Unsolicited sales")).toBeUndefined();
    expect(o.recent.map((c) => c.id)).toEqual(["e", "f", "a", "b", "c", "d"]);
  });

  it("has no share to show with nothing finished", () => {
    expect(supportOverview([], {})).toMatchObject({ conversations: 0, selfResolvedPercent: null, needsYou: [] });
  });
});

describe("support quality numbers", () => {
  const t = (min: number) => new Date(Date.UTC(2026, 11, 1, 10, min)).toISOString();
  const conv = (id: string, extra: Record<string, unknown>, replyAfterMin: number) => row(id, "support_email", {
    status: "resolved", intent: "how_to",
    messages: [{ role: "customer", text: "q", at: t(0) }, { role: "v19_support", text: "a", at: t(replyAfterMin) }],
    ...extra,
  });

  it("counts the latest rating per conversation, reply times, incident watches and gaps", async () => {
    const { formatDuration, percentile } = await import("../supportOverview");
    const o = supportOverview([
      conv("a", { ratings: [{ reply: 1, value: "not_solved", at: t(1), comment: "still broken" }, { reply: 2, value: "solved", at: t(5) }] }, 1),
      conv("b", { ratings: [{ reply: 1, value: "not_solved", at: t(3), comment: "the link expired" }], docsGaps: [{ text: "How do I connect GitLab runners?", at: t(0) }] }, 2),
      conv("c", { incidentWatch: { since: t(0), problems: ["Deployments is down"] } }, 30),
    ], {});
    expect(o).toMatchObject({ ratedSolved: 1, ratedNotSolved: 1, solvedRatingPercent: 50, awaitingIncidentFix: 1 });
    expect(o.firstReplyMedianSeconds).toBe(120);
    expect(o.firstReplyP90Seconds).toBe(1_800);
    expect(o.notSolved.map((c) => c.ratingComment)).toEqual(["the link expired"]);
    expect(o.knowledgeGaps[0]).toMatchObject({ questions: 1 });
    expect(o.unusualActivity).toEqual([]);
    expect(formatDuration(45)).toBe("45 sec");
    expect(formatDuration(600)).toBe("10 min");
    expect(formatDuration(9_000)).toBe("2.5 h");
    expect(formatDuration(null)).toBe("No data");
    expect(percentile([], 50)).toBeNull();
  });

  it("has no rating share with no ratings", () => {
    expect(supportOverview([conv("a", {}, 1)], {}).solvedRatingPercent).toBeNull();
  });
});
