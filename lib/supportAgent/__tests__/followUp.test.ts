import { describe, expect, it, vi } from "vitest";
import { isShortFollowUp, MAX_LINKS_PER_CONVERSATION, resolveFollowUp } from "../followUp";
import { runSupportTurn, type SupportAccount, type SupportDeps, type SupportTurnInput } from "../agent";
import { previousTurn, readSupportPayload } from "../conversation.server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("../tools.server", () => ({ liveSupportDeps: () => ({}), sendSupportEmail: async () => true }));

const owner: SupportAccount = {
  userId: "u1", email: "owner@acme.test", name: "Dana", hasPassword: true, emailVerified: false,
  memberships: [{ organizationId: "org1", role: "owner" }],
};

function deps(over: Partial<SupportDeps> = {}) {
  return {
    now: () => new Date("2026-12-06T10:00:00Z"),
    findAccount: vi.fn(async (email: string) => (email === owner.email ? owner : null)),
    sendPasswordReset: vi.fn(async () => true),
    resendVerification: vi.fn(async () => true),
    refundCandidate: vi.fn(async () => null),
    issueRefundConfirmation: vi.fn(async () => null),
    statusProblems: vi.fn(async () => ({ overall: "operational", problems: [] })),
    docsAnswer: vi.fn(() => ({ answered: false, answer: "", sources: [] })),
    recordBug: vi.fn(async () => {}),
    sendDataExport: vi.fn(async () => "sent" as const),
    notifyFounder: vi.fn(async () => {}),
    ...over,
  } as unknown as SupportDeps & Record<string, ReturnType<typeof vi.fn>>;
}

const input = (over: Partial<SupportTurnInput> = {}): SupportTurnInput => ({
  channel: "email", leadId: "lead1", fromEmail: owner.email, fromName: "Dana", subject: "", text: "", sessionEmail: null,
  state: { humanAsks: 0, needsDetailCount: 0 }, ...over,
});

describe("isShortFollowUp", () => {
  it.each(["still didn't get it", "Nothing arrived yet", "what about Windows?", "Same problem again", "haven't received anything"])("reads %j as a follow-up", (t) => {
    expect(isShortFollowUp(t)).toBe(true);
  });
  it.each(["How do I invite a teammate?", "", "Where is the audit log export for my workspace?", `still ${"word ".repeat(30)}`])("does not read %j as a follow-up", (t) => {
    expect(isShortFollowUp(t)).toBe(false);
  });
});

describe("resolveFollowUp", () => {
  const prev = (intent: string, status = "resolved", customerText = "earlier") => ({ intent, status, customerText });

  it("keeps a message's own topic", () => {
    const r = resolveFollowUp({ intent: "billing_question", subject: "", text: "still no invoice", previous: prev("password_reset") });
    expect(r).toMatchObject({ intent: "billing_question", carried: false });
  });

  it("continues the previous topic for a short follow-up", () => {
    expect(resolveFollowUp({ intent: "how_to", subject: "", text: "what about Windows?", previous: prev("download_help") })).toMatchObject({ intent: "download_help", carried: true });
  });

  it("never carries legal, privacy, security or refund topics", () => {
    for (const intent of ["legal", "privacy_request", "security_report", "abuse_report", "refund_request", "dmca"]) {
      expect(resolveFollowUp({ intent: "how_to", subject: "", text: "still waiting", previous: prev(intent) }).carried).toBe(false);
    }
  });

  it("searches the docs with the original question and the requested detail", () => {
    const r = resolveFollowUp({ intent: "how_to", subject: "", text: "the Pipelines page says runner offline", previous: prev("how_to", "needs_info", "How do I connect my runner?") });
    expect(r.docsQuery).toBe("How do I connect my runner? the Pipelines page says runner offline");
  });

  it("does nothing for a new conversation", () => {
    expect(resolveFollowUp({ intent: "how_to", subject: "", text: "still didn't get it", previous: null })).toMatchObject({ intent: "how_to", carried: false });
  });
});

describe("previousTurn", () => {
  it("is null for a new conversation and reads the last customer message otherwise", () => {
    expect(previousTurn(readSupportPayload({}, "chat"))).toBeNull();
    const p = readSupportPayload({ support: { status: "resolved", intent: "password_reset", messages: [
      { role: "customer", text: "first", at: "x" }, { role: "v19_support", text: "reply", at: "x" }, { role: "customer", text: "I forgot my password", at: "x" }, { role: "v19_support", text: "sent", at: "x" },
    ] } }, "chat");
    expect(previousTurn(p)).toEqual({ intent: "password_reset", status: "resolved", customerText: "I forgot my password" });
  });

  it("keeps the link count across turns", () => {
    expect(readSupportPayload({ support: { state: { humanAsks: 0, needsDetailCount: 0, linksSent: 2 } } }, "email").state.linksSent).toBe(2);
  });
});

describe("runSupportTurn with follow-ups", () => {
  it("sends a second reset link when the first didn't arrive", async () => {
    const d = deps();
    const r = await runSupportTurn(input({ text: "still didn't get it", state: { humanAsks: 0, needsDetailCount: 0, linksSent: 1 }, previous: { intent: "password_reset", status: "resolved", customerText: "I forgot my password" } }), d);
    expect(r.intent).toBe("password_reset");
    expect(r.outcome).toBe("password_reset_sent");
    expect(d.sendPasswordReset).toHaveBeenCalledTimes(1);
    expect(r.state.linksSent).toBe(2);
    expect(r.actions.join(" ")).toMatch(/follow-up to the previous password reset question/);
  });

  it(`hands over to a person instead of sending link number ${MAX_LINKS_PER_CONVERSATION + 1}`, async () => {
    const d = deps();
    const r = await runSupportTurn(input({ text: "nothing arrived again", state: { humanAsks: 0, needsDetailCount: 0, linksSent: MAX_LINKS_PER_CONVERSATION }, previous: { intent: "email_verification", status: "resolved", customerText: "never got the verification email" } }), d);
    expect(d.resendVerification).not.toHaveBeenCalled();
    expect(r.status).toBe("escalated");
    expect(r.escalation).toBe("unresolved_after_followups");
    expect(d.notifyFounder).toHaveBeenCalledTimes(1);
  });

  it("answers the details sent after a request for more information using the original question", async () => {
    const d = deps({ docsAnswer: vi.fn((q: string) => (q.includes("runner") && q.includes("offline") ? { answered: true, answer: "Restart the runner.", sources: [] } : { answered: false, answer: "", sources: [] })) });
    const r = await runSupportTurn(input({ text: "it says offline on the Pipelines page", previous: { intent: "how_to", status: "needs_info", customerText: "How do I connect my runner?" } }), d);
    expect(r.outcome).toBe("docs_answer");
  });

  it("counts the first link it sends", async () => {
    const r = await runSupportTurn(input({ text: "I forgot my password" }), deps());
    expect(r.state.linksSent).toBe(1);
  });
});
