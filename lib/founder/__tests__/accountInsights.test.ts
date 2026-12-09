import { describe, expect, it } from "vitest";
import { workspaceProfile, type ProfileInput } from "../workspaceLookup";
import { accountTimeline, grownFeature, nextBestAction, stoppedFeature, topFeatures } from "../accountInsights";
import type { WorkspaceFeatures, WorkspaceFeatureUse } from "../featureAdoption";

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

describe("stopped feature", () => {
  const use = (over: Partial<WorkspaceFeatureUse>): WorkspaceFeatureUse => ({ id: "secrets", label: "V19 Secrets", what: "secret reads", last30: 0, prev30: 5, lastAt: ago(35), ...over });
  const feats = (used: WorkspaceFeatureUse[]): WorkspaceFeatures => ({ used, unused: [], notRead: [] });

  it("asks a paying account why it stopped the feature it used most, with a draft naming it", () => {
    const f = feats([use({ id: "flags", label: "V19 Flags", prev30: 4 }), use({}), use({ id: "runner_tests", label: "Tests on V19 Runner", last30: 9, prev30: 20 })]);
    const a = nextBestAction(workspaceProfile(input(), now), now, f);
    expect(a).toMatchObject({ id: "feature-stopped", tone: "urgent", title: "Paying, stopped using V19 Secrets: ask why" });
    expect(a.detail).toBe("5 records in the 30 days before, none in the last 30 (last on Oct 31). Something may have broken or been replaced; it is not proof they are leaving.");
    expect(a.draft).toMatchObject({ to: "owner@acme.test", subject: "V19 Secrets in V19" });
    expect(a.draft!.body).toContain("has not used V19 Secrets in V19 for the last few weeks");
  });
  it("ignores small or ongoing use, free accounts and missing feature records", () => {
    expect(stoppedFeature(feats([use({ prev30: 2 })]))).toBeNull();
    expect(stoppedFeature(feats([use({ last30: 1 })]))).toBeNull();
    expect(stoppedFeature(null)).toBeNull();
    expect(stoppedFeature(undefined)).toBeNull();
    const f = feats([use({})]);
    expect(nextBestAction(workspaceProfile(input({ plan: null }), now), now, f).id).toBe("upgrade");
    expect(nextBestAction(workspaceProfile(input(), now), now).id).toBe("reference");
  });
  it("names the features a free prospect uses most, only from its own records", () => {
    const f = feats([use({ id: "flags", label: "V19 Flags", last30: 4, prev30: 0 }), use({ last30: 12 }), use({ id: "preview", label: "Preview window", last30: 1 }), use({ id: "batch_runs", label: "V19 Batch", last30: 0, prev30: 9 })]);
    expect(topFeatures(f).map((x) => x.label)).toEqual(["V19 Secrets", "V19 Flags"]);
    const a = nextBestAction(workspaceProfile(input({ plan: null }), now), now, f);
    expect(a.id).toBe("upgrade");
    expect(a.detail).toBe("Active on the free plan with 6 deployments this month and 2 members. Uses V19 Secrets and V19 Flags most.");
    expect(a.draft!.body).toContain("Your team ran 6 deployments with V19 this month, and used V19 Secrets and V19 Flags. Thank you for using it.");
    const one = nextBestAction(workspaceProfile(input({ plan: null }), now), now, feats([use({ last30: 3 })]));
    expect(one.detail).toMatch(/Uses V19 Secrets most\.$/);
  });
  it("keeps the plain upgrade note when features were not read or none were used", () => {
    expect(topFeatures(null)).toEqual([]);
    const plain = nextBestAction(workspaceProfile(input({ plan: null }), now), now);
    expect(plain.detail).toBe("Active on the free plan with 6 deployments this month and 2 members.");
    expect(plain.draft!.body).toContain("Your team ran 6 deployments with V19 this month. Thank you for using it.");
    expect(nextBestAction(workspaceProfile(input({ plan: null }), now), now, feats([use({})])).detail).toBe(plain.detail);
  });
  it("names the feature that grew most for a paying team whose use grew", () => {
    const rising = workspaceProfile(input({ activity: { recent: 60, prior: 20 } }), now);
    const f = feats([use({ last30: 8, prev30: 5 }), use({ id: "flags", label: "V19 Flags", last30: 14, prev30: 2 }), use({ id: "runner_tests", label: "Tests on V19 Runner", last30: 5, prev30: 0 })]);
    expect(grownFeature(f)?.label).toBe("V19 Flags");
    const a = nextBestAction(rising, now, f);
    expect(a.id).toBe("growing-use");
    expect(a.detail).toBe("Use up 200% (20 → 60 events, last 4 weeks vs the 4 before). V19 Flags grew most: 14 records in the last 30 days, 2 in the 30 before. A team growing into V19 is the right moment to offer help with more environments or approvers, and to ask for a reference.");
    expect(a.draft!.body).toContain("using V19 a lot more over the last few weeks, V19 Flags most of all. Thank you.");
    expect(grownFeature(feats([use({ last30: 8, prev30: 5 }), use({ id: "runner_tests", label: "Tests on V19 Runner", last30: 5, prev30: 0 })]))).toBeNull();
    expect(grownFeature(null)).toBeNull();
    const plain = nextBestAction(rising, now);
    expect(plain.detail).not.toContain("grew most");
    expect(plain.draft!.body).toContain("a lot more over the last few weeks. Thank you.");
  });
  it("still puts payment, cancelling, quiet and falling use first", () => {
    const f = feats([use({})]);
    expect(nextBestAction(workspaceProfile(input({ plan: { ...input().plan!, status: "past_due" } }), now), now, f).id).toBe("payment");
    expect(nextBestAction(workspaceProfile(input({ lastActiveAt: ago(20), deployments30: 0 }), now), now, f).id).toBe("quiet-paying");
    expect(nextBestAction(workspaceProfile(input({ activity: { recent: 10, prior: 50 } }), now), now, f).id).toBe("falling-use");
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
