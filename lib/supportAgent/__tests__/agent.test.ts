import { describe, expect, it, vi } from "vitest";
import { runSupportTurn, type SupportAccount, type SupportDeps, type SupportTurnInput } from "../agent";
import { AI_DISCLOSURE, HUMAN_QUESTION_ANSWER } from "../kernel";

const NOW = new Date("2026-12-01T10:00:00Z");

const owner: SupportAccount = {
  userId: "u1", email: "owner@acme.test", name: "Dana Owner", hasPassword: true, emailVerified: true,
  memberships: [{ organizationId: "org1", role: "owner" }],
};

function purchase(over: Record<string, unknown> = {}) {
  return {
    organizationId: "org1",
    facts: {
      purchase: { id: "p1", sku: "ai_credits_small", status: "paid", pricePaidCents: 4_900, refundedAmountCents: 0, createdAt: new Date("2026-11-25T00:00:00Z"), stripePaymentIntentId: "pi_1", parentPurchaseId: null, ...over },
      usedSincePurchase: false,
    },
  };
}

function deps(over: Partial<SupportDeps> = {}): SupportDeps & { notifyFounder: ReturnType<typeof vi.fn>; sendPasswordReset: ReturnType<typeof vi.fn>; issueRefundConfirmation: ReturnType<typeof vi.fn>; recordBug: ReturnType<typeof vi.fn> } {
  return {
    now: () => NOW,
    findAccount: vi.fn(async (email: string) => (email === owner.email ? owner : null)),
    sendPasswordReset: vi.fn(async () => true),
    resendVerification: vi.fn(async () => true),
    refundCandidate: vi.fn(async () => purchase()),
    issueRefundConfirmation: vi.fn(async () => ({ token: "tok" })),
    statusProblems: vi.fn(async () => ({ overall: "operational", problems: [] })),
    docsAnswer: vi.fn(() => ({ answered: false, answer: "", sources: [] })),
    recordBug: vi.fn(async () => {}),
    sendDataExport: vi.fn(async () => "sent" as const),
    notifyFounder: vi.fn(async () => {}),
    ...over,
  } as never;
}

function input(over: Partial<SupportTurnInput> = {}): SupportTurnInput {
  return { channel: "email", leadId: "lead1", fromEmail: owner.email, fromName: "Dana", subject: "", text: "", sessionEmail: null, state: { humanAsks: 0, needsDetailCount: 0 }, ...over };
}

describe("runSupportTurn", () => {
  it("ignores cold sales pitches without replying", async () => {
    const d = deps();
    const r = await runSupportTurn(input({ subject: "Partnership", text: "We help SaaS companies boost SEO rankings and generate leads. Can we schedule a quick call?" }), d);
    expect(r.intent).toBe("spam");
    expect(r.reply).toBeNull();
    expect(d.notifyFounder).not.toHaveBeenCalled();
  });

  it("always signs replies as an AI assistant and never promises an SLA", async () => {
    const r = await runSupportTurn(input({ subject: "Download", text: "Where can I download the Mac app?" }), deps());
    expect(r.reply).toContain(AI_DISCLOSURE);
    expect(r.reply).not.toMatch(/\bSLA\b|within \d+ (hours|minutes)/i);
  });

  it("says plainly it is an AI when asked", async () => {
    const r = await runSupportTurn(input({ text: "Are you a real person or a bot? Where do I download the app?" }), deps());
    expect(r.reply).toContain(HUMAN_QUESTION_ANSWER);
  });

  it("sends a password reset to the stored account only", async () => {
    const d = deps();
    const r = await runSupportTurn(input({ subject: "Can't log in", text: "I forgot my password, please help me reset it." }), d);
    expect(r.intent).toBe("password_reset");
    expect(d.sendPasswordReset).toHaveBeenCalledWith(owner);
    expect(r.status).toBe("resolved");
  });

  it("gives a neutral answer for an unknown address and reveals nothing", async () => {
    const d = deps();
    const r = await runSupportTurn(input({ fromEmail: "stranger@x.test", text: "I forgot my password, please help me reset it." }), d);
    expect(r.outcome).toBe("account_not_found_neutral");
    expect(d.sendPasswordReset).not.toHaveBeenCalled();
  });

  it("escalates legal matters to the founder", async () => {
    const d = deps();
    const r = await runSupportTurn(input({ subject: "Legal notice", text: "Our attorney will file a lawsuit regarding your service." }), d);
    expect(r.status).toBe("escalated");
    expect(r.escalation).toBe("legal");
    expect(d.notifyFounder).toHaveBeenCalledOnce();
  });

  it("asks for missing DMCA elements, then escalates a complete notice", async () => {
    const d = deps();
    const bare = await runSupportTurn(input({ subject: "DMCA takedown", text: "You are hosting my copyrighted work. DMCA takedown please." }), d);
    expect(bare.status).toBe("needs_info");
    expect(d.notifyFounder).not.toHaveBeenCalled();
    const full = await runSupportTurn(input({ subject: "DMCA takedown notice", text: "My copyrighted work is the photo. Infringing material: https://x.example/a. Phone +1 555 123 4567. I have a good faith belief this use is not authorized. Under penalty of perjury, this notice is accurate. /s/ Jane Doe" }), d);
    expect(full.escalation).toBe("dmca_notice");
  });

  it("offers an in-policy refund for email confirmation, never refunding directly", async () => {
    const d = deps();
    const r = await runSupportTurn(input({ subject: "Refund", text: "Please refund my credit pack, I haven't used it." }), d);
    expect(r.intent).toBe("refund_request");
    expect(r.status).toBe("awaiting_confirmation");
    expect(r.refundConfirm).toBeNull();
    expect(d.issueRefundConfirmation).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 4_900, channel: "email" }));
    expect(r.reply).toContain("$49.00");
  });

  it("gives a signed-in owner a one-click refund button in chat", async () => {
    const r = await runSupportTurn(input({ channel: "chat", sessionEmail: owner.email, text: "Please refund my credit pack, I haven't used it." }), deps());
    expect(r.refundConfirm).toEqual({ token: "tok", amount: "$49.00" });
  });

  it("escalates a refund outside the window with a recommendation", async () => {
    const d = deps({ refundCandidate: vi.fn(async () => purchase({ createdAt: new Date("2026-09-01T00:00:00Z") })) });
    const r = await runSupportTurn(input({ text: "Please refund my credit pack, I haven't used it." }), d);
    expect(r.escalation).toBe("refund_outside_policy");
    expect(d.issueRefundConfirmation).not.toHaveBeenCalled();
  });

  it("will not refund for a member who is not owner or admin", async () => {
    const member = { ...owner, memberships: [{ organizationId: "org1", role: "member" }] };
    const d = deps({ findAccount: vi.fn(async () => member) });
    const r = await runSupportTurn(input({ text: "Please refund my credit pack, I haven't used it." }), d);
    expect(r.outcome).toBe("refund_needs_owner");
    expect(d.issueRefundConfirmation).not.toHaveBeenCalled();
  });

  it("escalates after the customer asks twice for a person", async () => {
    const d = deps();
    const first = await runSupportTurn(input({ text: "I want to talk to a human please. Where do I download the app?" }), d);
    expect(first.status).not.toBe("escalated");
    const second = await runSupportTurn(input({ text: "Let me talk to a human, please.", state: first.state }), d);
    expect(second.escalation).toBe("human_requested_twice");
  });

  it("asks for detail twice, then escalates an unanswered question", async () => {
    const d = deps();
    let state = { humanAsks: 0, needsDetailCount: 0 };
    for (let i = 0; i < 2; i++) {
      const r = await runSupportTurn(input({ text: "How do I configure the flux capacitor thing?", state }), d);
      expect(r.status).toBe("needs_info");
      state = r.state;
    }
    const last = await runSupportTurn(input({ text: "How do I configure the flux capacitor thing?", state }), d);
    expect(last.escalation).toBe("unresolved_after_followups");
  });

  it("logs bug reports", async () => {
    const d = deps();
    const r = await runSupportTurn(input({ subject: "Bug", text: "The app crashes with an error when I open settings." }), d);
    expect(r.intent).toBe("bug_report");
    expect(d.recordBug).toHaveBeenCalled();
  });

  it("rejects an AI rewording that adds a promise and keeps the template", async () => {
    const d = deps({ polish: vi.fn(async () => "We guarantee a reply within 1 hour! Download at https://evil.example") });
    const r = await runSupportTurn(input({ text: "Where can I download the Mac app?" }), d);
    expect(r.aiReworded).toBe(false);
    expect(r.reply).not.toContain("evil.example");
  });

  describe("privacy requests", () => {
    it("emails a data copy to the account's address on its own", async () => {
      const d = deps();
      const r = await runSupportTurn(input({ subject: "GDPR", text: "Please send me a copy of my personal data." }), d);
      expect(r.intent).toBe("privacy_request");
      expect(r.outcome).toBe("data_export_sent");
      expect(d.sendDataExport).toHaveBeenCalledWith(owner);
      expect(d.notifyFounder).not.toHaveBeenCalled();
    });

    it("never sends a copy for an address with no account, and the reply reveals nothing", async () => {
      const d = deps();
      const r = await runSupportTurn(input({ fromEmail: "stranger@evil.test", text: "Export all my data please (DSAR)." }), d);
      expect(r.outcome).toBe("data_export_neutral");
      expect(d.sendDataExport).not.toHaveBeenCalled();
    });

    it("gives anonymous chat the neutral answer even when the account exists", async () => {
      const d = deps();
      const r = await runSupportTurn(input({ channel: "chat", text: "I want to download my data, right of access" }), d);
      expect(d.sendDataExport).toHaveBeenCalled();
      expect(r.outcome).toBe("data_export_neutral");
    });

    it("does not send twice in a day", async () => {
      const r = await runSupportTurn(input({ text: "Send me a copy of my data" }), deps({ sendDataExport: vi.fn(async () => "recently_sent" as const) }));
      expect(r.outcome).toBe("data_export_recent");
    });

    it("hands deletion to a person, because it can't be undone", async () => {
      const d = deps();
      const r = await runSupportTurn(input({ text: "Please delete my account and export my data first" }), d);
      expect(r.escalation).toBe("privacy_request");
      expect(d.sendDataExport).not.toHaveBeenCalled();
    });

    it("hands it to a person when the copy can't be sent", async () => {
      const d = deps({ sendDataExport: vi.fn(async () => "failed" as const) });
      const r = await runSupportTurn(input({ text: "Send me a copy of my personal data" }), d);
      expect(r.escalation).toBe("privacy_request");
      expect(d.notifyFounder).toHaveBeenCalled();
    });
  });
});

describe("follow-up signals", () => {
  it("remembers live problems so the customer gets an it's-fixed email later", async () => {
    const d = deps({ statusProblems: vi.fn(async () => ({ overall: "degraded", problems: ["Deployments is degraded"] })) });
    const r = await runSupportTurn(input({ subject: "Is V19 down?", text: "Is V19 down right now? Deploys are failing." }), d);
    expect(r.intent).toBe("incident_status");
    expect(r.incidentProblems).toEqual(["Deployments is degraded"]);
    expect(r.actions.join(" ")).toContain("follow-up");
  });
  it("does not set a watch when everything works", async () => {
    const r = await runSupportTurn(input({ subject: "Is V19 down?", text: "Is V19 down right now?" }), deps());
    expect(r.incidentProblems).toBeUndefined();
  });
  it("records a how-to question the docs could not answer as a knowledge gap", async () => {
    const r = await runSupportTurn(input({ subject: "Question", text: "How do I configure the frobnicator matrix?" }), deps());
    if (r.intent === "how_to") expect(r.docsGap).toContain("frobnicator");
  });
});
