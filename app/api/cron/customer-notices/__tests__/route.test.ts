import { afterEach, describe, expect, it, vi } from "vitest";
const { runBillingNotices, runOnboardingNudges, runActivationNudges } = vi.hoisted(() => ({
  runBillingNotices: vi.fn(async () => [{ organizationId: "o", kind: "trial_ending", sent: true }]),
  runOnboardingNudges: vi.fn(async () => 2),
  runActivationNudges: vi.fn(async () => 3),
}));
vi.mock("@/lib/billing/billingNotices.server", () => ({ runBillingNotices }));
vi.mock("@/lib/onboarding/onboardingNudges.server", () => ({ runOnboardingNudges }));
<<<<<<< HEAD
vi.mock("@/lib/onboarding/activationNudges.server", () => ({ runActivationNudges }));
=======
>>>>>>> 08a166208d96fede73d85230e5246a346239b70c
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
<<<<<<< HEAD
    expect(body).toEqual({ ok: true, billingSent: 1, onboardingSent: 2, activationSent: 3 });
=======
    expect(body).toEqual({ ok: true, billingSent: 1, onboardingSent: 2 });
>>>>>>> 08a166208d96fede73d85230e5246a346239b70c
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "customer_notices_ran", metadata: expect.objectContaining({ trigger: "cron" }) }));
  });
  it("keeps running onboarding when billing fails", async () => {
    process.env.CRON_SECRET = "s";
    runBillingNotices.mockRejectedValueOnce(new Error("db"));
    const body = await (await GET(req("Bearer s"))).json();
<<<<<<< HEAD
    expect(body).toMatchObject({ ok: false, billingSent: null, onboardingSent: 2, activationSent: 3 });
    expect(logAudit).not.toHaveBeenCalled();
  });
  it("keeps the other notices running when activation nudges fail", async () => {
    process.env.CRON_SECRET = "s";
    runActivationNudges.mockRejectedValueOnce(new Error("db"));
    const body = await (await GET(req("Bearer s"))).json();
    expect(body).toMatchObject({ ok: false, billingSent: 1, onboardingSent: 2, activationSent: null });
=======
    expect(body).toMatchObject({ ok: false, billingSent: null, onboardingSent: 2 });
>>>>>>> 08a166208d96fede73d85230e5246a346239b70c
    expect(logAudit).not.toHaveBeenCalled();
  });
});
