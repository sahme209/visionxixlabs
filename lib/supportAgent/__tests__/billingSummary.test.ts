import { describe, expect, it, vi } from "vitest";
import { runSupportTurn, type SupportAccount, type SupportDeps, type SupportTurnInput } from "../agent";
import { describeBilling, describeWorkspaceBilling, type SupportBillingFacts } from "../billingSummary";

const NOW = new Date("2026-12-05T10:00:00Z");
const facts = (over: Partial<SupportBillingFacts> = {}): SupportBillingFacts => ({ workspaceName: "Acme", tier: "growth", status: "active", trialEndsAt: null, currentPeriodEndsAt: new Date("2027-01-05T00:00:00Z"), cancelAtPeriodEnd: false, ...over });

describe("describeWorkspaceBilling", () => {
  it("states plan, payment state and the next renewal", () => {
    expect(describeWorkspaceBilling(facts(), NOW)).toBe("Acme is on Pro and its payments are up to date. The next renewal is on January 5, 2027.");
  });
  it("says when a cancellation is already scheduled", () => {
    expect(describeWorkspaceBilling(facts({ cancelAtPeriodEnd: true }), NOW)).toBe("Acme is on Pro and is already set to end on January 5, 2027. It keeps its paid features until then.");
  });
  it("points a failed payment to the billing portal", () => {
    expect(describeWorkspaceBilling(facts({ status: "past_due" }), NOW)).toMatch(/last payment didn't go through.*Usage & billing → Invoices/);
  });
  it("covers trials, ended plans and free workspaces", () => {
    expect(describeWorkspaceBilling(facts({ status: "trialing", trialEndsAt: new Date("2026-12-12T00:00:00Z") }), NOW)).toBe("Acme is on a Pro trial that ends on December 12, 2026.");
    expect(describeWorkspaceBilling(facts({ status: "canceled" }), NOW)).toBe("Acme's paid plan has ended, so it's on the Free plan now.");
    expect(describeWorkspaceBilling(facts({ tier: "free" }), NOW)).toBe("Acme is on the Free plan, so there's nothing to pay.");
  });
  it("never states a date that has already passed", () => {
    expect(describeWorkspaceBilling(facts({ currentPeriodEndsAt: new Date("2026-11-01T00:00:00Z") }), NOW)).toBe("Acme is on Pro and its payments are up to date.");
  });
  it("lists several workspaces, capped", () => {
    expect(describeBilling([], NOW)).toBeNull();
    const many = Array.from({ length: 7 }, (_, i) => facts({ workspaceName: `W${i}`, tier: "free" }));
    const text = describeBilling(many, NOW)!;
    expect(text).toContain("(and 2 more workspaces)");
    expect(text.split("\n").filter((l) => l.startsWith("• "))).toHaveLength(5);
  });
});

const owner: SupportAccount = { userId: "u1", email: "owner@acme.test", name: "Dana", hasPassword: true, emailVerified: true, memberships: [{ organizationId: "org1", role: "owner" }] };
const member: SupportAccount = { ...owner, email: "dev@acme.test", memberships: [{ organizationId: "org1", role: "member" }] };

function deps(): SupportDeps & { billingFacts: ReturnType<typeof vi.fn> } {
  return {
    now: () => NOW,
    findAccount: vi.fn(async (email: string) => (email === owner.email ? owner : email === member.email ? member : null)),
    billingFacts: vi.fn(async () => [facts()]),
    sendPasswordReset: vi.fn(), resendVerification: vi.fn(), refundCandidate: vi.fn(), issueRefundConfirmation: vi.fn(),
    statusProblems: vi.fn(), docsAnswer: vi.fn(() => ({ answered: false, answer: "", sources: [] })), recordBug: vi.fn(), sendDataExport: vi.fn(), notifyFounder: vi.fn(async () => {}),
  } as never;
}
const input = (over: Partial<SupportTurnInput> = {}): SupportTurnInput => ({ channel: "email", leadId: "l1", fromEmail: owner.email, fromName: null, subject: "Invoice", text: "When is my next invoice and is my billing ok?", sessionEmail: null, state: { humanAsks: 0, needsDetailCount: 0 }, ...over });

describe("V19 Support billing answers", () => {
  it("emails an owner their own plan state with the billing page link", async () => {
    const r = await runSupportTurn(input(), deps());
    expect(r.intent).toBe("billing_question");
    expect(r.reply).toContain("Acme is on Pro and its payments are up to date. The next renewal is on January 5, 2027.");
    expect(r.reply).toContain("https://visionxixlabs.com/control/usage-billing?tab=invoices");
    expect(r.reply).not.toContain("/account");
  });
  it("answers a signed-in chat with the session account's state", async () => {
    const r = await runSupportTurn(input({ channel: "chat", sessionEmail: owner.email, fromEmail: "" }), deps());
    expect(r.reply).toContain("Acme is on Pro");
  });
  it("never shows account facts in an anonymous chat, even for a known address", async () => {
    const d = deps();
    const r = await runSupportTurn(input({ channel: "chat", sessionEmail: null }), d);
    expect(r.reply).not.toContain("Acme");
    expect(d.billingFacts).not.toHaveBeenCalled();
  });
  it("gives a plain member the general steps only", async () => {
    const d = deps();
    const r = await runSupportTurn(input({ fromEmail: member.email }), d);
    expect(r.reply).not.toContain("Acme");
    expect(d.billingFacts).not.toHaveBeenCalled();
  });
  it("tells an owner asking to cancel that a cancellation is already scheduled", async () => {
    const d = deps();
    d.billingFacts.mockResolvedValue([facts({ cancelAtPeriodEnd: true })]);
    const r = await runSupportTurn(input({ subject: "Cancel", text: "Please cancel my subscription" }), d);
    expect(r.intent).toBe("cancel_subscription");
    expect(r.reply).toContain("already set to end on January 5, 2027");
  });
  it("still answers when the billing lookup fails", async () => {
    const d = deps();
    d.billingFacts.mockRejectedValue(new Error("db down"));
    const r = await runSupportTurn(input(), d);
    expect(r.reply).toContain("/control/usage-billing?tab=invoices");
  });
});
