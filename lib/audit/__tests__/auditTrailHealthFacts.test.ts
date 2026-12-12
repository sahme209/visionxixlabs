import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
  auditStream: { findMany: vi.fn() },
  auditRetentionPolicy: { findUnique: vi.fn() },
  auditSeal: { findFirst: vi.fn() },
  auditEvent: { findFirst: vi.fn(), count: vi.fn() },
  secureAuditRecord: { findFirst: vi.fn(), count: vi.fn() },
  evidenceSchedule: { findMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { readAuditTrailHealthFacts } from "../auditTrailHealthFacts";

const now = new Date("2026-12-09T12:00:00Z");
beforeEach(() => {
  for (const t of Object.values(db)) for (const f of Object.values(t)) (f as ReturnType<typeof vi.fn>).mockReset();
  db.auditRetentionPolicy.findUnique.mockResolvedValue(null);
  db.auditSeal.findFirst.mockResolvedValue({ toCreatedAt: new Date("2026-12-09T11:00:00Z") });
  db.evidenceSchedule.findMany.mockResolvedValue([]);
});

describe("readAuditTrailHealthFacts", () => {
  it("counts each live stream's backlog after its cursor and finds the oldest unsealed event", async () => {
    db.auditStream.findMany.mockResolvedValue([
      { name: "on", kind: "http", enabled: true, consecutiveFailures: 0, lastError: null, lastDeliveredAt: null, createdAt: now, cursorAt: new Date("2026-12-09T09:00:00Z") },
      { name: "off", kind: "http", enabled: false, consecutiveFailures: 0, lastError: null, lastDeliveredAt: null, createdAt: now, cursorAt: now },
    ]);
    db.secureAuditRecord.count.mockResolvedValue(3);
    db.auditEvent.count.mockResolvedValue(4);
    db.secureAuditRecord.findFirst.mockImplementation(async (a: { where: { occurredAt?: unknown } }) => (a.where.occurredAt ? { occurredAt: new Date("2026-12-09T09:30:00Z") } : { createdAt: new Date("2026-12-09T11:10:00Z") }));
    db.auditEvent.findFirst.mockImplementation(async (a: { where: { createdAt?: { lte?: Date } } }) => (a.where.createdAt?.lte ? { createdAt: new Date("2026-12-09T09:10:00Z") } : { createdAt: new Date("2026-12-09T11:20:00Z") }));
    const f = await readAuditTrailHealthFacts("org1", now);
    expect(f?.streams[0]).toMatchObject({ name: "on", waiting: 7, oldestWaitingAt: new Date("2026-12-09T09:10:00Z") });
    expect(f?.streams[0]).not.toHaveProperty("cursorAt");
    expect(f?.streams[1]).toMatchObject({ name: "off", waiting: null });
    expect(f?.oldestUnsealedAt).toEqual(new Date("2026-12-09T11:10:00Z"));
    expect(db.auditEvent.count.mock.calls[0][0].where).toMatchObject({ organizationId: "org1", createdAt: { gt: new Date("2026-12-09T09:00:00Z") } });
  });

  it("leaves a backlog unknown when it can't be counted", async () => {
    db.auditStream.findMany.mockResolvedValue([{ name: "on", kind: "http", enabled: true, consecutiveFailures: 0, lastError: null, lastDeliveredAt: null, createdAt: now, cursorAt: now }]);
    db.secureAuditRecord.count.mockRejectedValue(new Error("down"));
    db.auditEvent.count.mockResolvedValue(0);
    db.auditEvent.findFirst.mockResolvedValue(null);
    db.secureAuditRecord.findFirst.mockResolvedValue(null);
    const f = await readAuditTrailHealthFacts("org1", now);
    expect(f?.streams[0].waiting).toBeNull();
    expect(f?.oldestUnsealedAt).toBeNull();
  });

  it("returns null instead of throwing when streams or seals can't be read", async () => {
    db.auditStream.findMany.mockRejectedValue(new Error("down"));
    expect(await readAuditTrailHealthFacts("org1", now)).toBeNull();
  });

  it("reads evidence schedules, and leaves them unknown when they can't be read", async () => {
    db.auditStream.findMany.mockResolvedValue([]);
    db.auditEvent.findFirst.mockResolvedValue(null);
    db.secureAuditRecord.findFirst.mockResolvedValue(null);
    const row = { name: "Monthly DORA", enabled: true, nextRunAt: now, lastStatus: "failed", lastError: "pack_unavailable", destinationStream: null };
    db.evidenceSchedule.findMany.mockResolvedValue([row]);
    expect((await readAuditTrailHealthFacts("org1", now))?.evidence).toEqual([row]);
    expect(db.evidenceSchedule.findMany.mock.calls[0][0].where).toEqual({ organizationId: "org1" });
    db.evidenceSchedule.findMany.mockImplementation(async () => { throw new Error("down"); });
    const f = await readAuditTrailHealthFacts("org1", now);
    expect(f).not.toBeNull();
    expect(f?.evidence).toBeNull();
  });
});
