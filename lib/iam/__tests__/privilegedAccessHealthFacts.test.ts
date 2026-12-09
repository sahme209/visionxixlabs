import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
  privilegedAccessGrant: { findMany: vi.fn() },
  accessReviewCampaign: { findMany: vi.fn(), findFirst: vi.fn() },
  accessReviewSchedule: { findUnique: vi.fn() },
  privilegedAccessPolicy: { findUnique: vi.fn() },
  orgMembership: { count: vi.fn() },
  accessReviewItem: { count: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { readPrivilegedAccessHealthFacts } from "../privilegedAccessHealthFacts";

const now = new Date("2026-12-09T12:00:00Z");
beforeEach(() => {
  for (const t of Object.values(db)) for (const f of Object.values(t)) (f as ReturnType<typeof vi.fn>).mockReset();
  db.privilegedAccessGrant.findMany.mockImplementation(async (a: { where: { breakGlass?: boolean } }) => (a.where.breakGlass
    ? [{ activatedAt: new Date("2026-12-08T10:00:00Z"), endedAt: null, expiresAt: new Date("2026-12-08T11:00:00Z") }, { activatedAt: new Date("2026-12-09T11:30:00Z"), endedAt: null, expiresAt: new Date("2026-12-09T12:30:00Z") }]
    : [{ requestedAt: new Date("2026-12-09T06:00:00Z") }]));
  db.accessReviewCampaign.findMany.mockResolvedValue([{ id: "c1", name: "Q4", dueAt: null }]);
  db.accessReviewCampaign.findFirst.mockResolvedValue({ completedAt: new Date("2026-09-01T00:00:00Z") });
  db.accessReviewSchedule.findUnique.mockResolvedValue(null);
  db.privilegedAccessPolicy.findUnique.mockResolvedValue(null);
  db.orgMembership.count.mockImplementation(async (a: { where: { role?: unknown } }) => (a.where.role ? 4 : 9));
  db.accessReviewItem.count.mockResolvedValue(2);
});

describe("readPrivilegedAccessHealthFacts", () => {
  it("reads the facts, treating a break-glass grant past its end as ended", async () => {
    const f = await readPrivilegedAccessHealthFacts("org1", now);
    expect(f?.breakGlassUnreviewed).toEqual([
      { startedAt: new Date("2026-12-08T10:00:00Z"), endedAt: new Date("2026-12-08T11:00:00Z") },
      { startedAt: new Date("2026-12-09T11:30:00Z"), endedAt: null },
    ]);
    expect(f).toMatchObject({ openReviews: [{ name: "Q4", undecided: 2 }], policyEnabled: false, standing: 4, members: 9, schedule: null });
    const pendingWhere = db.privilegedAccessGrant.findMany.mock.calls.find((c) => !c[0].where.breakGlass)![0].where;
    expect(pendingWhere.requestedAt.gt).toEqual(new Date("2026-12-08T12:00:00Z"));
    expect(db.accessReviewItem.count).toHaveBeenCalledWith({ where: { campaignId: "c1", decision: "pending" } });
  });

  it("returns null when anything can't be read", async () => {
    db.accessReviewSchedule.findUnique.mockImplementation(async () => { throw new Error("down"); });
    expect(await readPrivilegedAccessHealthFacts("org1", now)).toBeNull();
  });
});
