import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ consents: vi.fn(), prepare: vi.fn(), dispatch: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("stripe", () => ({ default: class {} }));
vi.mock("@/lib/db", () => ({ prisma: { automaticAICreditTopUpConsent: { findMany: m.consents } } }));
vi.mock("../automaticAICreditTopUpPreparation", () => ({ prepareAutomaticAICreditTopUp: m.prepare }));
vi.mock("../automaticAICreditTopUpDispatchService", () => ({ makeAutomaticTopUpTestDispatcher: () => m.dispatch }));
vi.mock("../isolatedApplication/runtime", () => ({ isolatedRuntimeRequested: () => false }));
import { runAutomaticTopUps } from "../automaticTopUpRun";

const testEnv = () => { vi.stubEnv("AXIOM_PUBLIC_BILLING_POLICY", "axiom_public_anniversary_v1"); vi.stubEnv("AXIOM_STRIPE_ACCOUNT_ID", "acct_test1"); vi.stubEnv("AXIOM_STRIPE_MODE", "test"); vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fixture"); };
beforeEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); m.consents.mockResolvedValue([{ organizationId: "ws_a" }, { organizationId: "ws_b" }]); });

describe("automatic top-up trigger", () => {
  it("prepares each enabled workspace and dispatches only prepared top-ups", async () => {
    testEnv();
    m.prepare.mockImplementation(async (_r: unknown, org: string) => (org === "ws_a" ? { kind: "prepared", intentId: "i1", periodMonth: "2026-11", amountCents: 1000 } : { kind: "balance_sufficient" }));
    m.dispatch.mockResolvedValue({ kind: "sent" });
    const r = await runAutomaticTopUps();
    expect(m.consents).toHaveBeenCalledWith(expect.objectContaining({ where: { enabled: true, accountId: "acct_test1", livemode: false } }));
    expect(m.dispatch).toHaveBeenCalledExactlyOnceWith({ organizationId: "ws_a", intentId: "i1" });
    expect(r).toMatchObject({ considered: 2, dispatched: 1, outcomes: { balance_sufficient: 1, sent: 1 } });
  });
  it("does nothing in live mode without the owner's switch, or with a key of the wrong mode", async () => {
    testEnv(); vi.stubEnv("AXIOM_STRIPE_MODE", "live"); vi.stubEnv("AXIOM_LIVE_BILLING_APPROVED", "true");
    expect(await runAutomaticTopUps()).toMatchObject({ considered: 0 });
    vi.stubEnv("AXIOM_LIVE_AUTO_TOPUP_APPROVED", "true");
    expect(await runAutomaticTopUps()).toMatchObject({ considered: 0 });
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_fixture");
    m.prepare.mockResolvedValue({ kind: "off" });
    expect(await runAutomaticTopUps()).toMatchObject({ considered: 2 });
    expect(m.consents).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ livemode: true }) }));
  });
});
