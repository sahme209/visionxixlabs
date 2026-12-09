import { describe, expect, it, vi } from "vitest";
import { claimOrganizationSeat, type OrganizationSeatClaimRepo } from "../organizationSeatClaim";

function repository(input: { used: number; tier?: string; seats?: number | null; existing?: boolean }) {
  const tx = {
    tenantBillingPlan: { findUnique: vi.fn(async () => input.tier ? { tier: input.tier, status: "active", seatQuantity: input.seats ?? null } : null) },
    orgMembership: {
      findUnique: vi.fn(async () => input.existing ? { id: "membership-1", role:"read_only", acceptedAt:new Date("2026-11-02T12:00:00Z") } : null),
      count: vi.fn(async () => input.used),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    },
  };
  const repo = { $transaction: vi.fn(async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx)) } as unknown as OrganizationSeatClaimRepo;
  return { repo, tx };
}

describe("claimOrganizationSeat", () => {
  it("never caps members: users are free and unlimited", async () => {
    for (const fixture of [repository({ used: 2 }), repository({ used: 40, tier: "growth", seats: 5 }), repository({ used: 1, tier: "growth", seats: null })]) {
      await expect(claimOrganizationSeat(fixture.repo, { organizationId: "org-1", userId: "user-n", role: "operator" })).resolves.toMatchObject({ ok: true, created: true, limit: null });
      expect(fixture.tx.orgMembership.create).toHaveBeenCalledOnce();
    }
  });

  it("lets an existing member refresh their role without consuming another seat", async () => {
    const { repo, tx } = repository({ used: 2, existing: true });
    await expect(claimOrganizationSeat(repo, { organizationId: "org-1", userId: "user-1", role: "admin" })).resolves.toMatchObject({ ok: true, created: false });
    expect(tx.orgMembership.update).toHaveBeenCalled();
    expect(tx.orgMembership.create).not.toHaveBeenCalled();
  });

  it("clears a custom role when the directory makes someone an admin, and keeps it for narrower roles", async () => {
    const admin = repository({ used: 2, existing: true });
    await claimOrganizationSeat(admin.repo, { organizationId: "org-1", userId: "user-1", role: "admin" });
    expect(admin.tx.orgMembership.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ role: "admin", customRoleId: null }) }));
    const operator = repository({ used: 2, existing: true });
    await claimOrganizationSeat(operator.repo, { organizationId: "org-1", userId: "user-1", role: "operator" });
    const data = (operator.tx.orgMembership.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data.role).toBe("operator");
    expect("customRoleId" in data).toBe(false);
  });
});
