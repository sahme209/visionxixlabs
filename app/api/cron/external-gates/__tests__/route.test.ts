import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const sweepExternalGates = vi.fn();
const sweepDeployLanes = vi.fn();
const sweepSlotSignals = vi.fn();
vi.mock("@/lib/deployCalendar/slotSignalsServer", () => ({ sweepSlotSignals: (...a: unknown[]) => sweepSlotSignals(...a) }));
vi.mock("@/lib/externalGates/externalGateService", () => ({ sweepExternalGates: (...a: unknown[]) => sweepExternalGates(...a) }));
vi.mock("@/lib/deployLanes/laneStore", () => ({ sweepDeployLanes: (...a: unknown[]) => sweepDeployLanes(...a) }));
vi.mock("@/lib/config/env", () => ({ loadAppEnv: () => ({ cronSecret: "s3cret" }) }));

const { POST } = await import("../route");
const req = () => new NextRequest("https://x.test/api/cron/external-gates", { method: "POST", headers: { authorization: "Bearer s3cret" } });

describe("external-gates cron", () => {
  beforeEach(() => { sweepExternalGates.mockReset(); sweepDeployLanes.mockReset(); sweepSlotSignals.mockReset(); sweepSlotSignals.mockResolvedValue({ opening: 1, emailed: 1, missed: 0 }); });

  it("still moves deploy lanes when the gate sweep fails", async () => {
    sweepExternalGates.mockRejectedValue(new Error("db down"));
    sweepDeployLanes.mockResolvedValue({ freed: 2 });
    const res = await POST(req());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, reason: "external_gates_unavailable", lanes: { freed: 2 }, slotSignals: { opening: 1, emailed: 1, missed: 0 } });
    expect(sweepDeployLanes).toHaveBeenCalledTimes(1);
  });

  it("reports gates when the lane sweep fails", async () => {
    sweepExternalGates.mockResolvedValue({ waiting: 0, reported: 1, retry: 0, gave_up: 0, skipped: 0 });
    sweepDeployLanes.mockRejectedValue(new Error("lock"));
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, reported: 1, lanes: null, slotSignals: { opening: 1 } });
  });

  it("a failing slot signals sweep never stops gates or lanes", async () => {
    sweepExternalGates.mockResolvedValue({ waiting: 0, reported: 1, retry: 0, gave_up: 0, skipped: 0 });
    sweepDeployLanes.mockResolvedValue({ freed: 0 });
    sweepSlotSignals.mockRejectedValue(new Error("mail"));
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, reported: 1, lanes: { freed: 0 }, slotSignals: null });
  });

  it("refuses without the cron secret", async () => {
    const res = await POST(new NextRequest("https://x.test/api/cron/external-gates", { method: "POST" }));
    expect(res.status).toBe(401);
    expect(sweepExternalGates).not.toHaveBeenCalled();
  });
});
