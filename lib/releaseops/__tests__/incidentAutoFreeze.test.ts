import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ flag: vi.fn(), envs: vi.fn(), apply: vi.fn(), audit: vi.fn(async () => true) }));
vi.mock("@/lib/db", () => ({ prisma: { environment: { findMany: m.envs } } }));
vi.mock("@/lib/flags/featureFlagStore", () => ({ isFlagEnabled: m.flag }));
vi.mock("../deploymentFreezeStore", () => ({ applyDeploymentFreeze: m.apply }));
vi.mock("../auditEventResponder", () => ({ appendAuditEvent: m.audit }));

import { autoFreezeAction, incidentFreezeReason, INCIDENT_AUTO_FREEZE } from "../incidentAutoFreeze";
import { applyIncidentAutoFreeze } from "../incidentAutoFreezeStore";

const P1 = { provider: "pagerduty", externalId: "Q1ABC", title: "Checkout 500s\nspike", severity: "p1", status: "triggered" };
const now = new Date("2026-11-30T10:00:00Z");
const frozenEnv = (reason: string) => ({ id: "e1", name: "production", tier: "prod", changeWindowRuleJson: { weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], utcWindows: [], freezes: [{ startUtc: "2026-11-30T09:00:00.000Z", endUtc: "2026-11-30T21:00:00.000Z", reason }] } });

describe("incident auto-freeze policy", () => {
  it("defaults: P1 only, production only, 12 hours", () => {
    expect(INCIDENT_AUTO_FREEZE).toMatchObject({ severities: ["p1"], maxHours: 12, scope: "production" });
  });
  it("starts on a triggered P1, ends on resolve, ignores the rest", () => {
    expect(autoFreezeAction(P1)).toEqual({ kind: "start", reason: "Incident pagerduty:Q1ABC: Checkout 500s spike", prefix: "Incident pagerduty:Q1ABC:" });
    expect(autoFreezeAction({ ...P1, status: "resolved" })).toEqual({ kind: "end", prefix: "Incident pagerduty:Q1ABC:" });
    expect(autoFreezeAction({ ...P1, status: "acknowledged" }).kind).toBe("none");
    expect(autoFreezeAction({ ...P1, severity: "p2" }).kind).toBe("none");
    expect(autoFreezeAction({ ...P1, externalId: "" }).kind).toBe("none");
  });
  it("keeps the reason short and free of control characters", () => {
    expect(incidentFreezeReason({ ...P1, title: "x".repeat(500) }).length).toBeLessThanOrEqual(200);
  });
});

describe("applying it to a workspace", () => {
  beforeEach(() => { vi.clearAllMocks(); m.flag.mockResolvedValue(true); m.envs.mockResolvedValue([{ id: "e1", name: "production", tier: "prod", changeWindowRuleJson: null }]); m.apply.mockResolvedValue({ ok: true, environments: ["production"], skipped: [], endsAt: "2026-11-30T22:00:00.000Z" }); });

  it("does nothing when the workspace has not turned it on", async () => {
    m.flag.mockResolvedValue(false);
    expect(await applyIncidentAutoFreeze("org", [P1], now)).toEqual([]);
    expect(m.apply).not.toHaveBeenCalled();
  });
  it("freezes production for 12 hours on a P1 and audits it", async () => {
    expect(await applyIncidentAutoFreeze("org", [P1], now)).toEqual([{ incident: "Incident pagerduty:Q1ABC:", outcome: "frozen" }]);
    expect(m.apply).toHaveBeenCalledWith("org", { action: "start", scope: "production", hours: 12, reason: "Incident pagerduty:Q1ABC: Checkout 500s spike" }, now);
    expect(m.audit).toHaveBeenCalledOnce();
  });
  it("does not stack a second freeze for a repeated trigger", async () => {
    m.envs.mockResolvedValue([frozenEnv("Incident pagerduty:Q1ABC: Checkout 500s spike")]);
    expect(await applyIncidentAutoFreeze("org", [P1], now)).toEqual([{ incident: "Incident pagerduty:Q1ABC:", outcome: "already_frozen" }]);
    expect(m.apply).not.toHaveBeenCalled();
  });
  it("ends that incident's freeze on resolve even if its title changed", async () => {
    m.envs.mockResolvedValue([frozenEnv("Incident pagerduty:Q1ABC: old title")]);
    expect(await applyIncidentAutoFreeze("org", [{ ...P1, title: "new title", status: "resolved" }], now)).toEqual([{ incident: "Incident pagerduty:Q1ABC:", outcome: "ended" }]);
    expect(m.apply).toHaveBeenCalledWith("org", { action: "end", reason: "Incident pagerduty:Q1ABC: old title" }, now);
  });
  it("never throws, so the incident webhook is never rejected", async () => {
    m.envs.mockRejectedValue(new Error("db down"));
    expect(await applyIncidentAutoFreeze("org", [P1], now)).toEqual([{ incident: "*", outcome: "auto_freeze_unavailable" }]);
  });
});
