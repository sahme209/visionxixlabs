import { describe, expect, it } from "vitest";
import { workspaceProfile, type ProfileInput } from "../workspaceLookup";
import { accountTimeline, nextBestAction } from "../accountInsights";

const now = new Date("2026-12-05T12:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const input = (over: Partial<ProfileInput> = {}): ProfileInput => ({
  organizationId: "org_abc123",
  plan: { tier: "pro", status: "active", trialEndsAt: null, currentPeriodEndsAt: ago(-20), cancelAtPeriodEnd: false, stripeCustomerId: "cus_1" },
  members: [{ email: "owner@acme.test", name: null, role: "owner", joinedAt: ago(90), accepted: true }, { email: "ops@acme.test", name: null, role: "operator", joinedAt: ago(30), accepted: false }],
  invoices: [], deployments: [{ repository: "acme/api", conclusion: "success", status: "completed", at: ago(2) }],
  deployments30: 6, failedDeployments30: 0, aiCalls30: 40, lastActiveAt: ago(2), openIncidents: [], negativeFeedback30: 0, automatic: [], testMode: false,
  payments: [{ source: "credits", at: ago(10), cents: 5_000, refundedCents: 0 }], support: [],
  ...over,
});
const action = (over: Partial<ProfileInput> = {}) => nextBestAction(workspaceProfile(input(over), now), now);

describe("next best action", () => {
  it("puts a failed payment first, with the Stripe link", () => {
    const a = action({ plan: { ...input().plan!, status: "past_due" } });
    expect(a).toMatchObject({ id: "payment", tone: "urgent", href: "https://dashboard.stripe.com/customers/cus_1" });
  });
  it("asks a cancelling customer why, by email to the owner", () => {
    const a = action({ plan: { ...input().plan!, cancelAtPeriodEnd: true } });
    expect(a.id).toBe("cancel");
    expect(a.href).toMatch(/^mailto:owner@acme\.test\?subject=/);
  });
  it("flags a paying account that went quiet, and a free active one as a prospect", () => {
    expect(action({ lastActiveAt: ago(20), deployments30: 0 }).id).toBe("quiet-paying");
    expect(action({ plan: null }).id).toBe("upgrade");
    expect(action({ deployments: [] }).id).toBe("activate");
  });
  it("asks a healthy paying customer for a reference", () => {
    expect(action()).toMatchObject({ id: "reference", tone: "steady" });
  });
});

describe("account timeline", () => {
  it("merges members, deployments and payments, newest first", () => {
    const t = accountTimeline(workspaceProfile(input(), now));
    expect(t.map((e) => e.kind)).toEqual(["deployment", "payment", "joined", "joined"]);
    expect(t.at(-1)!.text).toBe("Workspace created by owner@acme.test");
    expect(t[2].text).toBe("ops@acme.test joined as operator (invited)");
    expect(t[0]).toMatchObject({ tone: "good", text: "Deployment of acme/api succeeded" });
  });
});
