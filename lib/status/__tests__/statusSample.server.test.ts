import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ statusSample: { findFirst: vi.fn(), create: vi.fn(), deleteMany: vi.fn() } }));
const autopilot = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: db }));
const logAudit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/security/auditLog", () => ({ logAudit }));
const followUps = vi.hoisted(() => vi.fn());
vi.mock("@/lib/status/publicStatusBuilder", () => ({ buildPublicStatus: vi.fn(async () => ({ overall: "degraded", components: [{ id: "billing_plane", label: "Billing", verdict: "degraded", detail: "", informational: false }] })) }));
vi.mock("@/lib/status/incidentAutopilot.server", () => ({ runIncidentAutopilot: autopilot }));
vi.mock("@/lib/supportAgent/incidentFollowUp.server", () => ({ runIncidentFollowUps: followUps }));

import { takeStatusSample } from "../statusSample.server";

const NOW = new Date("2026-12-09T12:00:00Z");
const previous = (minutesAgo: number) => ({ componentsJson: [{ id: "billing_plane", verdict: "degraded" }], takenAt: new Date(NOW.getTime() - minutesAgo * 60_000) });

describe("takeStatusSample: the check before this one", () => {
  beforeEach(() => {
    db.statusSample.findFirst.mockReset();
    db.statusSample.create.mockReset().mockResolvedValue({});
    db.statusSample.deleteMany.mockReset().mockResolvedValue({ count: 0 });
    autopilot.mockReset().mockResolvedValue([]);
    followUps.mockReset().mockResolvedValue({ sent: 0 });
    logAudit.mockReset().mockResolvedValue(undefined);
  });

  it("passes the sample from the hour before to the autopilot", async () => {
    db.statusSample.findFirst.mockResolvedValue(previous(60));
    const out = await takeStatusSample(NOW);
    expect(out.previousCounted).toBe(true);
    expect(autopilot).toHaveBeenCalledWith(expect.objectContaining({ previousComponents: [{ id: "billing_plane", verdict: "degraded" }] }));
  });

  it("does not treat a sample from days ago as two checks in a row", async () => {
    db.statusSample.findFirst.mockResolvedValue(previous(3 * 24 * 60));
    const out = await takeStatusSample(NOW);
    expect(out.previousCounted).toBe(false);
    expect(autopilot).toHaveBeenCalledWith(expect.objectContaining({ previousComponents: null }));
    expect(out.recorded).toBe(true);
  });

  it("an unreadable previous sample counts as none and the sample is still taken", async () => {
    db.statusSample.findFirst.mockRejectedValue(new Error("timeout"));
    const out = await takeStatusSample(NOW);
    expect(out.previousCounted).toBe(false);
    expect(autopilot).toHaveBeenCalledWith(expect.objectContaining({ previousComponents: null }));
    expect(out.recorded).toBe(true);
  });

  it("records nothing extra when every part works", async () => {
    db.statusSample.findFirst.mockResolvedValue(previous(60));
    const out = await takeStatusSample(NOW);
    expect(out.failedSteps).toEqual([]);
    expect(logAudit).not.toHaveBeenCalled();
  });

  it("records a failed previous read, autopilot and follow-ups once, instead of a quiet hour", async () => {
    db.statusSample.findFirst.mockRejectedValue(new Error("timeout"));
    autopilot.mockRejectedValue(new Error("db down"));
    followUps.mockRejectedValue(new Error("db down"));
    const out = await takeStatusSample(NOW);
    expect(out.failedSteps).toEqual(["previous", "autopilot", "follow_ups"]);
    expect(out.recorded).toBe(true);
    expect(logAudit).toHaveBeenCalledTimes(1);
    expect(logAudit).toHaveBeenCalledWith({ action: "status_sample_step_failed", actor: "system", metadata: { steps: ["previous", "autopilot", "follow_ups"], recorded: true } });
  });

  it("records an hour whose reading couldn't be saved, so the uptime gap isn't quiet", async () => {
    db.statusSample.findFirst.mockResolvedValue(previous(60));
    db.statusSample.create.mockRejectedValue(new Error("db down"));
    const out = await takeStatusSample(NOW);
    expect(out.recorded).toBe(false);
    expect(out.failedSteps).toEqual(["record"]);
    expect(logAudit).toHaveBeenCalledWith({ action: "status_sample_step_failed", actor: "system", metadata: { steps: ["record"], recorded: false } });
  });

  it("a failed audit write never fails the sample", async () => {
    autopilot.mockRejectedValue(new Error("db down"));
    logAudit.mockRejectedValue(new Error("audit down"));
    const out = await takeStatusSample(NOW);
    expect(out.failedSteps).toEqual(["autopilot"]);
  });
});
