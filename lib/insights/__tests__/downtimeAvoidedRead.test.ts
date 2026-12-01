// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  incidents: [] as Array<{ reportedAt: Date; mitigatedAt: Date | null; resolvedAt: Date | null }>,
  deployments: [] as Array<{ conclusion: string | null }>,
  changes: [] as Array<Record<string, unknown>>,
  refusals: [] as Array<{ detailJson: unknown }>,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {
  deploymentIncident: { findMany: vi.fn(async () => m.incidents) },
  deploymentExecution: { findMany: vi.fn(async () => m.deployments) },
  governedChange: { findMany: vi.fn(async ({ where }: { where: { status: string | { in: string[] } } }) => m.changes.filter((c) => typeof where.status === "string" ? c.status === where.status : where.status.in.includes(c.status as string))) },
  auditEvent: { findMany: vi.fn(async () => m.refusals) },
} }));
import { parseDowntimeParams, readDowntimeAvoided } from "../downtimeAvoidedRead";

const to = new Date("2026-12-01T00:00:00Z"), from = new Date("2026-09-01T00:00:00Z");
const at = (d: string) => new Date(`2026-${d}T00:00:00Z`);
beforeEach(() => {
  m.incidents = [{ reportedAt: at("11-01"), mitigatedAt: new Date(at("11-01").getTime() + 2 * 3_600_000), resolvedAt: null }];
  m.deployments = [...Array(9).fill({ conclusion: "success" }), { conclusion: "failure" }];
  m.changes = [];
  m.refusals = [{ detailJson: { reason: "deployment_freeze_active" } }];
});

it("measures recovery time and failure rate, and values only stopped changes that never shipped", async () => {
  m.changes = [
    { id: "b1", status: "blocked", environmentId: "e", target: "sensor/a", contentHash: "h1", blockedReason: "contract_violation", createdAt: at("10-01") },
    { id: "b2", status: "blocked", environmentId: "e", target: "flags/x", contentHash: "h2", blockedReason: "deployment_freeze_active", createdAt: at("10-02") },
    { id: "a2", status: "applied", environmentId: "e", target: "flags/x", contentHash: "h2", createdAt: at("10-05") },
    { id: "h1", status: "halted", target: "flags/pay", blastRadiusPercent: 10 },
  ];
  const r = await readDowntimeAvoided("o", { from, to, costPerHour: 100_000 });
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.report).toMatchObject({ outageHours: 2, outageHoursSource: "measured", changeFailureRate: 0.1, changeFailureRateSource: "measured" });
  expect(r.report.stopped).toMatchObject({ count: 1, byReason: { contract_violation: 1 }, value: 20_000 });
  expect(r.report.contained.value).toBe(180_000);
  expect(r.report.refusedDeployments.byReason).toEqual({ deployment_freeze_active: 1 });
});

it("asks for figures it can't measure, and uses supplied ones", async () => {
  m.incidents = [];
  expect(await readDowntimeAvoided("o", { from, to, costPerHour: 1 })).toMatchObject({ ok: false, error: "outage_hours_required" });
  m.deployments = [];
  expect(await readDowntimeAvoided("o", { from, to, costPerHour: 1, outageHours: 1 })).toMatchObject({ ok: false, error: "change_failure_rate_required" });
  expect(await readDowntimeAvoided("o", { from, to, costPerHour: 1, outageHours: 1, changeFailureRate: 0.2 })).toMatchObject({ ok: true, report: { changeFailureRateSource: "supplied" } });
});

it("validates inputs", () => {
  expect(parseDowntimeParams(new URLSearchParams("costPerHour=300000&outageHours=2"))).toEqual({ costPerHour: 300000, outageHours: 2 });
  expect(parseDowntimeParams(new URLSearchParams("outageHours=2"))).toBeNull();
  expect(parseDowntimeParams(new URLSearchParams("costPerHour=1&changeFailureRate=2"))).toBeNull();
});
