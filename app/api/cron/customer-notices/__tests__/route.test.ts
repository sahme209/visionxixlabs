import { afterEach, describe, expect, it, vi } from "vitest";
const { runBillingNotices, runOnboardingNudges, runActivationNudges } = vi.hoisted(() => ({
  runBillingNotices: vi.fn(async () => [{ organizationId: "o", kind: "trial_ending", sent: true }]),
  runOnboardingNudges: vi.fn(async () => 2),
  runActivationNudges: vi.fn(async () => 3),
}));
vi.mock("@/lib/billing/billingNotices.server", () => ({ runBillingNotices }));
vi.mock("@/lib/onboarding/onboardingNudges.server", () => ({ runOnboardingNudges }));
vi.mock("@/lib/onboarding/activationNudges.server", () => ({ runActivationNudges }));
const { runWeeklyChangeRecords } = vi.hoisted(() => ({ runWeeklyChangeRecords: vi.fn(async () => 4) }));
vi.mock("@/lib/changes/weeklyChangeRecord.server", () => ({ runWeeklyChangeRecords }));
const { runCreditRunwayNotices } = vi.hoisted(() => ({ runCreditRunwayNotices: vi.fn(async () => [{ organizationId: "o", kind: "credit_runs_out_soon", sent: true }, { organizationId: "p", kind: "credit_used_up", sent: false }]) }));
vi.mock("@/lib/billing/creditRunwayNotice.server", () => ({ runCreditRunwayNotices }));
const { logAudit } = vi.hoisted(() => ({ logAudit: vi.fn(async () => {}) }));
vi.mock("@/lib/security/auditLog", () => ({ logAudit }));
import { GET } from "../route";

const req = (auth?: string) => new Request("https://x/api/cron/customer-notices", { headers: auth ? { authorization: auth } : {} }) as never;
afterEach(() => { delete process.env.CRON_SECRET; vi.clearAllMocks(); });

describe("customer notices cron", () => {
  it("refuses without the cron secret", async () => {
    expect((await GET(req("Bearer x"))).status).toBe(401);
    expect(runBillingNotices).not.toHaveBeenCalled();
  });
  it("runs billing notices, onboarding nudges and activation nudges", async () => {
    process.env.CRON_SECRET = "s";
    const body = await (await GET(req("Bearer s"))).json();
    expect(body).toEqual({ ok: true, billingSent: 1, onboardingSent: 2, activationSent: 3, changeRecordsSent: 4, creditRunwaySent: 1 });
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "customer_notices_ran", metadata: expect.objectContaining({ trigger: "cron" }) }));
  });
  it("keeps running onboarding when billing fails", async () => {
    process.env.CRON_SECRET = "s";
    runBillingNotices.mockRejectedValueOnce(new Error("db"));
    const body = await (await GET(req("Bearer s"))).json();
    expect(body).toMatchObject({ ok: false, billingSent: null, onboardingSent: 2, activationSent: 3 });
    expect(logAudit).not.toHaveBeenCalled();
  });
  it("keeps the other notices running when activation nudges fail", async () => {
    process.env.CRON_SECRET = "s";
    runActivationNudges.mockRejectedValueOnce(new Error("db"));
    const body = await (await GET(req("Bearer s"))).json();
    expect(body).toMatchObject({ ok: false, billingSent: 1, onboardingSent: 2, activationSent: null });
    expect(logAudit).not.toHaveBeenCalled();
  });
  it("a failed weekly change record never marks the daily notices as missed", async () => {
    process.env.CRON_SECRET = "s";
    runWeeklyChangeRecords.mockRejectedValueOnce(new Error("db"));
    const body = await (await GET(req("Bearer s"))).json();
    expect(body).toMatchObject({ ok: true, changeRecordsSent: null });
  });
  it("a failed credit runway pass never marks the daily notices as missed", async () => {
    process.env.CRON_SECRET = "s";
    runCreditRunwayNotices.mockRejectedValueOnce(new Error("db"));
    const body = await (await GET(req("Bearer s"))).json();
    expect(body).toMatchObject({ ok: true, creditRunwaySent: null });
  });
});
