import { describe, expect, it } from "vitest";
import { buildPersonalDataExport, recentlyExported } from "../personalData";
import { privacyRequestKind } from "../kernel";

const input = {
  generatedAt: "2026-12-01T10:00:00.000Z",
  profile: { userId: "u1", email: "a@b.test", name: "A", createdAt: "2026-01-01T00:00:00.000Z", emailVerifiedAt: null, twoStepEnabled: false, signInWithPassword: true },
  signInProviders: [{ provider: "google", linkedAt: "2026-01-02T00:00:00.000Z" }],
  workspaces: [{ organizationId: "org1", role: "owner", joinedAt: null }],
  supportConversations: [],
  activity: [{ at: "2026-11-30T00:00:00.000Z", action: "login" }],
};

describe("buildPersonalDataExport", () => {
  it("counts each section and hashes a stable body", () => {
    const a = buildPersonalDataExport(input);
    const b = buildPersonalDataExport({ ...input });
    expect(a.counts).toEqual({ signInProviders: 1, workspaces: 1, supportConversations: 0, activity: 1 });
    expect(a.integrity.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.integrity.hash).toBe(b.integrity.hash);
    expect(buildPersonalDataExport({ ...input, activity: [] }).integrity.hash).not.toBe(a.integrity.hash);
  });

  it("has no place for secrets", () => {
    const text = JSON.stringify(buildPersonalDataExport(input));
    expect(text).not.toMatch(/"(passwordHash|mfaTotpSecret|mfaRecoveryHashes|stripeCustomerId|stripeSubscriptionId)"/);
  });
});

describe("recentlyExported", () => {
  const now = new Date("2026-12-01T10:00:00Z");
  it("blocks a second copy within 24 hours", () => {
    expect(recentlyExported(new Date("2026-12-01T00:00:00Z"), now)).toBe(true);
    expect(recentlyExported(new Date("2026-11-30T09:00:00Z"), now)).toBe(false);
    expect(recentlyExported(null, now)).toBe(false);
  });
});

describe("privacyRequestKind", () => {
  it.each([
    ["Please send me a copy of my personal data", "export"],
    ["I'd like to download my data", "export"],
    ["This is a subject access request", "export"],
    ["Delete my account", "other"],
    ["Export my data and then erase everything", "other"],
    ["GDPR question", "other"],
  ])("%s → %s", (text, kind) => {
    expect(privacyRequestKind(text)).toBe(kind);
  });
});
