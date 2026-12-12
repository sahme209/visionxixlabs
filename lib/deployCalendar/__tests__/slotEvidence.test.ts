import { describe, expect, it } from "vitest";
import { slotEvidence, slotEvidenceGaps, slotEvidenceLine } from "../slotEvidence";
import { buildReleaseEvidencePack } from "@/lib/releaseops/releaseEvidencePack";
import { packCsvFiles, verifyMarkdown } from "@/lib/releaseops/evidencePackFiles";
import type { CalendarSlot } from "../calendarKernel";

const slot = (id: string, env: string, start: string, end: string, extra: Partial<CalendarSlot> = {}): CalendarSlot => ({ id, environmentId: env, title: `Release ${id}`, startsAt: start, endsAt: end, bookedBy: "dana@example.test", status: "booked", createdAt: "2026-12-01T00:00:00.000Z", ...extra });
const dep = (id: string, env: string, at: string, extra: Record<string, unknown> = {}) => ({ id, environmentId: env, environment: env === "e_prod" ? "Production" : "Staging", createdAt: at, status: "completed", conclusion: "success", repositoryFullName: "acme/api", ...extra });
const now = new Date("2026-12-12T12:00:00.000Z");

describe("slotEvidence", () => {
  it("matches on time, late and without a slot", () => {
    const records = slotEvidence({
      deployments: [dep("d1", "e_prod", "2026-12-10T10:05:00.000Z"), dep("d2", "e_stg", "2026-12-10T13:30:00.000Z"), dep("d3", "e_prod", "2026-12-11T09:00:00.000Z")],
      slots: [slot("s1", "e_prod", "2026-12-10T10:00:00.000Z", "2026-12-10T10:30:00.000Z"), slot("s2", "e_stg", "2026-12-10T12:00:00.000Z", "2026-12-10T13:00:00.000Z")],
      slotRequiredEnvironmentIds: new Set(["e_prod"]), now,
    });
    expect(records.map((r) => [r.deploymentId, r.outcome, r.slotId, r.lateByMinutes])).toEqual([["d1", "on_time", "s1", null], ["d2", "late", "s2", 30], ["d3", "no_slot", null, null]]);
    expect(slotEvidenceGaps(records)).toEqual([expect.stringContaining("Production went out without a booked slot")]);
    expect(slotEvidenceLine(records)).toBe("1 on time in a booked slot, 1 late, 1 without a slot");
  });
  it("leaves out failed deploys, cancelled slots and slots for another repository", () => {
    const records = slotEvidence({
      deployments: [dep("d1", "e_prod", "2026-12-10T10:05:00.000Z", { conclusion: "failure" }), dep("d2", "e_prod", "2026-12-10T10:06:00.000Z")],
      slots: [slot("s1", "e_prod", "2026-12-10T10:00:00.000Z", "2026-12-10T10:30:00.000Z", { status: "cancelled" }), slot("s2", "e_prod", "2026-12-10T10:00:00.000Z", "2026-12-10T10:30:00.000Z", { repositoryFullName: "acme/web" })],
      slotRequiredEnvironmentIds: new Set(), now,
    });
    expect(records).toHaveLength(1);
    expect(records[0].outcome).toBe("no_slot");
    expect(slotEvidenceGaps(records)).toEqual([]);
  });
  it("goes into the pack, VERIFY.md and deploy-slots.csv only when read", () => {
    const base = { organizationId: "o", repositoryFullName: "acme/api", commitSha: "a".repeat(40), generatedAt: now.toISOString(), deployments: [], checkResults: [], auditEvents: [] };
    expect(buildReleaseEvidencePack(base).pack.deploySlots).toBeUndefined();
    const records = slotEvidence({ deployments: [dep("d3", "e_prod", "2026-12-11T09:00:00.000Z")], slots: [], slotRequiredEnvironmentIds: new Set(["e_prod"]), now });
    const { pack, digest } = buildReleaseEvidencePack({ ...base, deploySlots: records });
    expect(pack.summary.deploySlots).toEqual({ onTime: 0, late: 0, withoutSlot: 1 });
    expect(pack.gaps.some((g) => g.includes("without a booked slot"))).toBe(true);
    expect(verifyMarkdown(pack, digest, null)).toContain("Planned vs what happened (deploy calendar): 0 on time");
    expect(packCsvFiles(pack)["deploy-slots.csv"]).toContain("d3,Production,no_slot");
  });
});
