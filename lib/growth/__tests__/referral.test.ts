import { describe, expect, it, vi } from "vitest";
import { REFERRAL, decideReferralReward, isReferralCode, referralCodeFromBytes, settledPaidCents } from "../referral";
import { recordReferralAcceptance, referralCodeFor, referrerFor, type ReferralDb } from "../referralStore";
import { deriveWorkspaceIdFromEmail } from "@/lib/auth/workspaceId";

const now = new Date("2026-12-02T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

describe("referral codes", () => {
  it("makes 8-character codes from an unambiguous alphabet", () => {
    const code = referralCodeFromBytes(new Uint8Array([0, 1, 2, 3, 4, 30, 31, 255]));
    expect(isReferralCode(code)).toBe(true);
    expect(code).not.toMatch(/[01ilo]/);
    expect(isReferralCode("abc")).toBe(false);
    expect(isReferralCode("ABCDEFGH")).toBe(false);
    expect(() => referralCodeFromBytes(new Uint8Array(4))).toThrow();
  });
});

describe("settledPaidCents", () => {
  it("counts only paid, unrefunded money held past the 30-day hold", () => {
    expect(settledPaidCents([
      { sku: "ai_credits_medium", pricePaidCents: 4000, refundedAmountCents: 0, status: "paid", appliedAt: daysAgo(31) },
      { sku: "ai_credits_small", pricePaidCents: 1000, refundedAmountCents: 0, status: "paid", appliedAt: daysAgo(5) },
      { sku: "ai_credits_small", pricePaidCents: 1000, refundedAmountCents: 1000, status: "refunded", appliedAt: daysAgo(40) },
      { sku: "ai_credits_small", pricePaidCents: 1000, refundedAmountCents: 0, status: "pending", appliedAt: null },
    ], now)).toBe(4000);
  });
});

describe("decideReferralReward", () => {
  const base = { referredOrganizationId: "ws_a", referrerOrganizationId: "ws_b", sameCompanyDomain: false, settledPaidCents: 4000, referredAlreadyRewarded: false, referrerAlreadyRewardedForThis: false, referrerRewardCount: 0 };
  it("rewards both sides once the new workspace has paid $40", () => {
    expect(decideReferralReward(base)).toEqual({ grant: true, referred: true, referrer: true });
  });
  it("waits until paid, refuses self and same-company referrals", () => {
    expect(decideReferralReward({ ...base, settledPaidCents: 3999 })).toEqual({ grant: false, reason: "not_paid_yet" });
    expect(decideReferralReward({ ...base, referrerOrganizationId: "ws_a" })).toEqual({ grant: false, reason: "same_workspace" });
    expect(decideReferralReward({ ...base, sameCompanyDomain: true })).toEqual({ grant: false, reason: "same_company" });
  });
  it("caps the inviter at 10 rewards but still rewards the new workspace", () => {
    expect(decideReferralReward({ ...base, referrerRewardCount: REFERRAL.maxRewardsPerReferrer })).toEqual({ grant: true, referred: true, referrer: false });
    expect(decideReferralReward({ ...base, referredAlreadyRewarded: true, referrerAlreadyRewardedForThis: true })).toEqual({ grant: false, reason: "already_rewarded" });
  });
});

function memoryDb(createdAt: Date = daysAgo(0)) {
  const rows: Array<{ action: string; metadata: Record<string, unknown> }> = [];
  const db: ReferralDb = {
    auditLog: {
      findFirst: vi.fn(async ({ where }) => rows.find((r) => r.action === where.action && r.metadata[where.metadata.path[0]] === where.metadata.equals) ?? null),
      create: vi.fn(async ({ data }) => { rows.push({ action: data.action, metadata: data.metadata }); return {}; }),
    },
    user: { findUnique: vi.fn(async () => ({ createdAt })) },
  };
  return { db, rows };
}

describe("referral store", () => {
  it("issues one stable code per workspace and resolves it back", async () => {
    const { db, rows } = memoryDb();
    const code = await referralCodeFor(db, "ws_inviter");
    expect(await referralCodeFor(db, "ws_inviter")).toBe(code);
    expect(rows.filter((r) => r.action === REFERRAL.codeAuditAction)).toHaveLength(1);
    expect(await referrerFor(db, code)).toBe("ws_inviter");
    expect(await referrerFor(db, "zzzzzzzz")).toBeNull();
  });

  it("links a new account to the inviting workspace once", async () => {
    const { db, rows } = memoryDb(new Date(now.getTime() - 60_000));
    const code = await referralCodeFor(db, "ws_inviter");
    expect(await recordReferralAcceptance(db, { userId: "u1", email: "new@acme.test", cookieValue: code, now })).toBe("recorded");
    expect(await recordReferralAcceptance(db, { userId: "u1", email: "new@acme.test", cookieValue: code, now })).toBe("skipped");
    const accepted = rows.filter((r) => r.action === REFERRAL.acceptedAuditAction);
    expect(accepted).toEqual([{ action: REFERRAL.acceptedAuditAction, metadata: { userId: "u1", organizationId: String(deriveWorkspaceIdFromEmail("new@acme.test")), referrerOrganizationId: "ws_inviter", code } }]);
  });

  it("skips no cookie, unknown codes, returning users and self-invites", async () => {
    const fresh = memoryDb(new Date(now.getTime() - 60_000));
    const code = await referralCodeFor(fresh.db, String(deriveWorkspaceIdFromEmail("me@acme.test")));
    expect(await recordReferralAcceptance(fresh.db, { userId: "u1", email: "x@acme.test", cookieValue: undefined, now })).toBe("skipped");
    expect(await recordReferralAcceptance(fresh.db, { userId: "u1", email: "x@acme.test", cookieValue: "zzzzzzzz", now })).toBe("skipped");
    expect(await recordReferralAcceptance(fresh.db, { userId: "u1", email: "me@acme.test", cookieValue: code, now })).toBe("skipped");
    const old = memoryDb(daysAgo(3));
    const oldCode = await referralCodeFor(old.db, "ws_inviter");
    expect(await recordReferralAcceptance(old.db, { userId: "u2", email: "y@acme.test", cookieValue: oldCode, now })).toBe("skipped");
  });
});
