import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ envs: vi.fn(), update: vi.fn(async () => ({ count: 1 })) }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findMany: m.envs }, $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ environment: { updateMany: m.update } }) } }));
vi.mock("@/lib/governance/intelligence/enrolledRefusal", () => ({ workspaceUnenrolled: async () => true }));
vi.mock("@/lib/webhooks/dispatchWebhookEvent", () => ({ dispatchWebhookEvent: vi.fn() }));
vi.mock("@/lib/prismaClient", () => ({ Prisma: { DbNull: "DbNull" } }));
import { applyDeploymentFreeze, MAX_FREEZE_ENVIRONMENTS } from "../deploymentFreezeStore";
import { tagLoosenings } from "../environmentTags";
import { planEnvironments, type StoredEnvironmentRow } from "../environmentsAsCode";

const now = new Date("2026-12-01T12:00:00Z");
const env = (i: number, rule: unknown = null) => ({ id: `e${String(i).padStart(4, "0")}`, name: `svc-${i}-prod`, tier: "prod", changeWindowRuleJson: rule, updatedAt: now });
beforeEach(() => { vi.clearAllMocks(); m.update.mockResolvedValue({ count: 1 }); });

describe("customer round 19 (retailer, 300 services)", () => {
  it("freezes every environment past 100, and refuses rather than freezing only some", async () => {
    m.envs.mockResolvedValue(Array.from({ length: 107 }, (_, i) => env(i)));
    const out = await applyDeploymentFreeze("o", { action: "start", scope: "production", hours: 2, reason: "Incident INC-4412" }, now);
    expect(out).toMatchObject({ ok: true });
    expect(out.ok && out.environments).toHaveLength(107);
    m.envs.mockResolvedValue(Array.from({ length: MAX_FREEZE_ENVIRONMENTS + 1 }, (_, i) => env(i)));
    expect(await applyDeploymentFreeze("o", { action: "start", scope: "all", hours: 2, reason: "Big" }, now)).toEqual({ ok: false, error: "too_many_environments" });
  });
  it("retries a freeze that lost a race instead of dropping it", async () => {
    m.envs.mockResolvedValue([env(1)]);
    m.update.mockResolvedValueOnce({ count: 0 }).mockResolvedValue({ count: 1 });
    expect(await applyDeploymentFreeze("o", { action: "start", scope: "all", hours: 1, reason: "Incident" }, now)).toMatchObject({ ok: true });
  });
  it("only an owner can end a long (peak-season) freeze early; a short incident freeze an admin can end", async () => {
    const peak = { weekdays: ["Mon"], utcWindows: [], freezes: [{ startUtc: "2026-11-15T00:00:00.000Z", endUtc: "2027-01-05T00:00:00.000Z", reason: "Peak season" }, { startUtc: "2026-12-01T11:00:00.000Z", endUtc: "2026-12-01T13:00:00.000Z", reason: "INC-1" }] };
    m.envs.mockResolvedValue([env(1, peak)]);
    expect(await applyDeploymentFreeze("o", { action: "end", reason: "Peak season", longFreezeEndAllowed: false }, now)).toEqual({ ok: false, error: "owner_required_to_end_long_freeze" });
    expect(await applyDeploymentFreeze("o", { action: "end", reason: "INC-1", longFreezeEndAllowed: false }, now)).toMatchObject({ ok: true });
    expect(await applyDeploymentFreeze("o", { action: "end", reason: "Peak season", longFreezeEndAllowed: true }, now)).toMatchObject({ ok: true });
  });
  it("counts an earlier ring, a bigger batch and a removed tenant tag as loosening", () => {
    expect(tagLoosenings(["ring:3", "tenant:brandx"], ["ring:1", "tenant:brandx"])).toEqual(["moved from ring 3 to an earlier ring 1"]);
    expect(tagLoosenings(["ring:2", "batch:5"], ["ring:2", "batch:50"])).toEqual(["batch limit raised or removed"]);
    expect(tagLoosenings(["tenant:brandz"], [])).toEqual(["tenant:brandz tag removed"]);
    expect(tagLoosenings(["ring:1"], ["ring:3", "batch:2"])).toEqual([]);
    const stored = [{ id: "e1", slug: "prod-eu", name: "Prod EU", tier: "prod", displayOrder: 0, tags: ["ring:3"], changeWindowRuleJson: null, updatedAt: now }] as unknown as StoredEnvironmentRow[];
    const plan = planEnvironments(stored, { kind: "v19.environments", version: 1, environments: [{ slug: "prod-eu", name: "Prod EU", tier: "prod", displayOrder: 0, tags: ["ring:1"], changeWindow: null }] } as never);
    expect(plan.loosening).toEqual(["prod-eu: moved from ring 3 to an earlier ring 1"]);
  });
});

describe("PCI change report evidence (round 19)", () => {
  it("shows the change ticket and who approved each deployment", async () => {
    const { buildChangeReport, changeReportCsv } = await import("@/lib/compliance/changeReport");
    const r = buildChangeReport({ organizationId: "o", from: now, to: now, generatedAt: now, truncated: false, bypasses: [], checkResults: [], blockingChecks: [],
      executions: [{ id: "x1", repository: "nw/checkout", environment: "checkout-prod", environmentId: "e1", tier: "prod", sourceRef: "main", commit: "a".repeat(40), triggeredBy: "sre@nw.test", source: "desktop", status: "completed", conclusion: "success", rollbackStatus: "none", branchPolicyId: "bp", pullRequestUrl: "https://github.com/nw/checkout/pull/1", createdAt: now, completedAt: now, changeTicket: "CHG0012345", approvedBy: ["pci1@nw.test", "pci2@nw.test"] }] });
    expect(r.rows[0]).toMatchObject({ changeTicket: "CHG0012345", approvedBy: "pci1@nw.test pci2@nw.test" });
    expect(changeReportCsv(r).split("\n")[0]).toContain("changeTicket,approvedBy");
  });
});
