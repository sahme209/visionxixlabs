import { afterEach, describe, expect, it, vi } from "vitest";
import { automaticTopUpModeAllowed } from "../automaticTopUpMode";
import { automaticTopUpSetupPublishableKey } from "../automaticTopUpSetupPage";

afterEach(() => vi.unstubAllEnvs());

describe("automatic top-up mode", () => {
  it("always allows test mode and allows live only with the owner's switch", () => {
    expect(automaticTopUpModeAllowed(false)).toBe(true);
    expect(automaticTopUpModeAllowed(true)).toBe(false);
    vi.stubEnv("AXIOM_LIVE_AUTO_TOPUP_APPROVED", "true");
    expect(automaticTopUpModeAllowed(true)).toBe(true);
  });
  it("offers the live setup page only with approved live billing, the switch and a live publishable key", () => {
    vi.stubEnv("AXIOM_STRIPE_MODE", "live");
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "pk_live_fixture");
    expect(automaticTopUpSetupPublishableKey()).toBeNull();
    vi.stubEnv("AXIOM_LIVE_BILLING_APPROVED", "true");
    expect(automaticTopUpSetupPublishableKey()).toBeNull();
    vi.stubEnv("AXIOM_LIVE_AUTO_TOPUP_APPROVED", "true");
    expect(automaticTopUpSetupPublishableKey()).toBe("pk_live_fixture");
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "pk_test_fixture");
    expect(automaticTopUpSetupPublishableKey()).toBeNull();
  });
});
