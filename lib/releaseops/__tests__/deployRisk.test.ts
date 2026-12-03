import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  incidents: vi.fn(async (): Promise<number> => 0),
  lastSuccess: vi.fn(async (): Promise<unknown> => ({ id: "d0" })),
  releases: vi.fn(async (): Promise<unknown[]> => []),
  samples: vi.fn(async (): Promise<unknown[]> => []),
  rule: vi.fn(async (): Promise<number> => 0),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: { deploymentIncident: { count: m.incidents }, deploymentExecution: { findFirst: m.lastSuccess }, release: { findMany: m.releases }, sloSample: { findMany: m.samples } } }));
vi.mock("@/lib/releaseops/deployApprovals", () => ({ requiredApprovalsFor: m.rule }));

import { assessDeployRisk, deployApprovalsRequired, riskGateEnabled } from "../deployRisk";

// Tuesday 10:00 UTC — working hours.
const weekday = new Date("2026-12-01T10:00:00Z");
// Saturday 23:00 UTC.
const weekendNight = new Date("2026-12-05T23:00:00Z");
const prod = (tags: string[] = []) => ({ id: "env_p", tier: "prod", tags, changeWindowRuleJson: null });

describe("deploy risk", () => {
  beforeEach(() => { vi.clearAllMocks(); m.incidents.mockResolvedValue(0); m.lastSuccess.mockResolvedValue({ id: "d0" }); m.rule.mockResolvedValue(0); });

  it("scores a routine weekday production deploy as medium and explains why", async () => {
    const a = await assessDeployRisk("o", prod(), weekday);
    expect(a.risk.level).toBe("medium");
    expect(a.risk.reasons).toEqual(expect.arrayContaining(["production environment", "reaches the whole fleet at once"]));
    expect(a).toMatchObject({ enforced: false, riskApprovals: 0, complete: true });
  });

  it("rates a first-ever weekend-night deploy during an incident as critical", async () => {
    m.incidents.mockResolvedValue(1);
    m.lastSuccess.mockResolvedValue(null);
    const a = await assessDeployRisk("o", prod(["risk-gate:on"]), weekendNight);
    expect(a.risk.level).toBe("critical");
    expect(a.risk.reasons).toEqual(expect.arrayContaining(["no earlier successful deploy here to roll back to", "an incident is open", "weekend"]));
    expect(a.riskApprovals).toBe(2);
  });

  it("raises the environment's approval rule only when the environment enforces risk", async () => {
    m.lastSuccess.mockResolvedValue(null);
    expect(await deployApprovalsRequired("o", prod(), weekendNight)).toMatchObject({ required: 0, assessment: null });
    expect((await deployApprovalsRequired("o", prod(["risk-gate:on"]), weekendNight)).required).toBe(1);
    m.rule.mockResolvedValue(2);
    expect((await deployApprovalsRequired("o", prod(["risk-gate:on"]), weekendNight)).required).toBe(2);
  });

  it("fails closed when an enforcing environment's risk facts can't be read", async () => {
    m.incidents.mockRejectedValue(new Error("down"));
    expect((await deployApprovalsRequired("o", prod(["risk-gate:on"]), weekday)).required).toBe(-1);
    m.rule.mockRejectedValue(new Error("down"));
    expect((await deployApprovalsRequired("o", prod(), weekday)).required).toBe(-1);
  });

  it("reads the gate tag strictly", () => {
    expect(riskGateEnabled(["risk-gate:on"])).toBe(true);
    expect(riskGateEnabled(["risk-gate:off"])).toBe(false);
    expect(riskGateEnabled(undefined)).toBe(false);
  });
});
