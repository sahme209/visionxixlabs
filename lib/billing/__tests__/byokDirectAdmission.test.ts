import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ reserve: vi.fn(), release: vi.fn(), claim: vi.fn(), v2Claim: vi.fn(), transaction: vi.fn(), settle: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { $transaction: m.transaction } }));
vi.mock("../aiCreditReservation", () => ({ reserveAICredits: m.reserve, releaseAICreditReservation: m.release, claimLegacyAICreditDispatch: m.claim }));
vi.mock("../newTestSubscription/usageAllocationIO", () => ({ claimNewTestBillableDispatch: m.v2Claim }));
vi.mock("../reconcileGatewayUsage", async (importOriginal) => ({ ...(await importOriginal<typeof import("../reconcileGatewayUsage")>()), settleGatewayGenerationInTransaction: m.settle }));

import { admitByokDirectExtract, consumeByokDirectAdmission, consumeGovernedExtractAdmission } from "../governedExtractAdmission";
import { gatewayCustomerBilledCents } from "../reconcileGatewayUsage";

const scope = { organizationId: "org", userId: "member", correlationId: "request:0" };
const receipt = { messageId: "msg_01abc", gatewayModel: "anthropic/claude-sonnet-5.5", inputTokens: 10_000, outputTokens: 500, cacheReadTokens: 0, listCostCents: 3 };
function transaction() {
  const tx = {
    $queryRawUnsafe: vi.fn(async () => [{ id: "hold", organizationId: "org", status: "dispatch_unknown", usageEventId: null }]),
    usageEvent: { findUnique: vi.fn(async () => null), create: vi.fn(async (args: { data: { metadata: unknown } }) => ({ id: "usage", metadata: args.data.metadata })) },
    aIUsageReservation: { updateMany: vi.fn(async () => ({ count: 1 })) },
  };
  m.transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(tx));
  return tx;
}

describe("direct BYOK admission", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    m.reserve.mockResolvedValue({ ok: true, reused: false, reservation: { id: "hold" } });
    m.claim.mockResolvedValue(true);
    m.settle.mockResolvedValue(undefined);
  });

  it("reserves exactly the fee hold and records and settles the receipt in one transaction", async () => {
    const tx = transaction();
    const capability = await admitByokDirectExtract(scope, 4);
    expect(m.reserve.mock.calls[0][1]).toMatchObject({ organizationId: "org", reservedCents: 4 });
    expect(capability).toBeDefined();
    const authority = consumeByokDirectAdmission(capability!, { organizationId: "org", correlationId: "request:0" });
    await authority.record(receipt);
    expect(tx.usageEvent.create.mock.calls[0][0].data).toMatchObject({ provider: "anthropic_byok", externalUsageId: "msg_01abc", billingStatus: "pending", costCents: 0 });
    expect(tx.aIUsageReservation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: "pending_settlement", usageEventId: "usage" } }));
    const [, event, generation] = m.settle.mock.calls[0];
    expect(event).toMatchObject({ id: "usage", externalUsageId: "msg_01abc" });
    expect(generation).toMatchObject({ id: "msg_01abc", totalCost: 0, isByok: true, upstreamInferenceCost: 0.03 });
    // The wallet pays only the 10% fee of the 3¢ list price, V19's provider cost is zero.
    expect(gatewayCustomerBilledCents(generation)).toEqual({ providerCostCents: 0, billedCents: 1 });
    await expect(authority.record(receipt)).rejects.toThrow();
  });

  it("can't be spent on the Gateway path, and the Gateway admission can't be spent here", async () => {
    transaction();
    const capability = await admitByokDirectExtract(scope, 2);
    expect(() => consumeGovernedExtractAdmission(capability!, { organizationId: "org", correlationId: "request:0" })).toThrow();
    expect(() => consumeByokDirectAdmission(capability!, { organizationId: "org", correlationId: "request:0" })).toThrow();
  });

  it("releases the hold and steps aside on the test allocation ledger", async () => {
    m.reserve.mockResolvedValue({ ok: true, reused: false, reservation: { id: "hold" }, allocationPolicy: "axiom_test_anniversary_v2" });
    await expect(admitByokDirectExtract(scope, 2)).resolves.toBeUndefined();
    expect(m.release).toHaveBeenCalledWith(expect.anything(), "org", "hold");
    expect(m.claim).not.toHaveBeenCalled();
  });

  it("refuses with the credit reason when the fee can't be held", async () => {
    m.reserve.mockResolvedValue({ ok: false, error: "ai_credit_pool_exhausted" });
    await expect(admitByokDirectExtract(scope, 2)).rejects.toMatchObject({ name: "AICreditAdmissionRefusal" });
  });

  it("rejects a receipt that isn't an Anthropic message id", async () => {
    transaction();
    const capability = await admitByokDirectExtract(scope, 2);
    const authority = consumeByokDirectAdmission(capability!, { organizationId: "org", correlationId: "request:0" });
    await expect(authority.record({ ...receipt, messageId: "gen_123" })).rejects.toThrow();
    expect(m.settle).not.toHaveBeenCalled();
  });
});
