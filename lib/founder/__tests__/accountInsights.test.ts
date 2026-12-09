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
  it("flags a paying, still-active account whose use fell sharply, and not a small or chance dip", () => {
    const a = action({ activity: { recent: 10, prior: 50 } });
    expect(a).toMatchObject({ id: "falling-use", tone: "urgent", title: "Paying, use falling: ask what changed" });
    expect(a.detail).toBe("Use down 80% (50 → 10 events, last 4 weeks vs the 4 before). Too large to be chance, but not proof they are leaving.");
    expect(a.draft!.subject).toBe("A quick check-in from V19");
    expect(action({ activity: { recent: 4, prior: 10 } }).id).toBe("reference");
    expect(action({ activity: { recent: 40, prior: 50 } }).id).toBe("reference");
    expect(action({ plan: null, activity: { recent: 1, prior: 50 } }).id).toBe("upgrade");
    // Gone quiet takes precedence: it is the stronger signal.
    expect(action({ lastActiveAt: ago(20), activity: { recent: 0, prior: 50 } }).id).toBe("quiet-paying");
  });
  it("offers to help a paying team whose use clearly grew, and leaves chance rises alone", () => {
    const a = action({ activity: { recent: 60, prior: 20 } });
    expect(a).toMatchObject({ id: "growing-use", tone: "opportunity", title: "Use is growing: ask what they are building" });
    expect(a.detail).toBe("Use up 200% (20 → 60 events, last 4 weeks vs the 4 before). A team growing into V19 is the right moment to offer help with more environments or approvers, and to ask for a reference.");
    expect(a.draft!.subject).toBe("Your team's growing use of V19");
    expect(action({ activity: { recent: 19, prior: 10 } }).id).toBe("reference");
    expect(action({ plan: null, activity: { recent: 60, prior: 20 } }).id).toBe("upgrade");
  });
  it("writes a short draft from the account's own facts, greeting the owner by first name", () => {
    const a = action({ lastActiveAt: ago(20), deployments30: 0, members: [{ email: "dana@acme.test", name: "Dana Lee", role: "owner", joinedAt: ago(90), accepted: true }] });
    expect(a.id).toBe("quiet-paying");
    expect(a.draft).toMatchObject({ to: "dana@acme.test", subject: "Checking in from V19" });
    expect(a.draft!.body).toBe("Hi Dana,\n\nI noticed your team has not deployed or used V19's AI since Nov 15. Did something change, or get in the way?\nIf anything is blocking you, reply and I will look at it myself.\n\nThanks,");
    // The email button opens the same draft, body included.
    expect(decodeURIComponent(a.href!.split("&body=")[1])).toBe(a.draft!.body);
  });
  it("says Hi without a name, and gives no draft when no owner email is known", () => {
    expect(action({ plan: { ...input().plan!, cancelAtPeriodEnd: true } }).draft!.body.startsWith("Hi,\n")).toBe(true);
    const noOwner = action({ plan: { ...input().plan!, cancelAtPeriodEnd: true }, members: [] });
    expect(noOwner.draft).toBeUndefined();
    expect(noOwner.href).toBeNull();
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
