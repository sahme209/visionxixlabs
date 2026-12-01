import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { issuePasswordResetToken, issueRefundConfirmToken, resetTokenUserId, verifyPasswordResetToken, verifyRefundConfirmToken, verifySvixSignature } from "../tokens";

const secret = "test-secret-that-is-long-enough";
const now = new Date("2026-12-01T12:00:00Z");

describe("password reset tokens", () => {
  const user = { id: "u1", passwordHash: "$2a$12$abc" };
  const token = issuePasswordResetToken(secret, user, now);
  it("verifies while the password is unchanged", () => {
    expect(resetTokenUserId(token)).toBe("u1");
    expect(verifyPasswordResetToken(secret, token, () => ({ passwordHash: user.passwordHash }), now)).toBe("u1");
  });
  it("dies once the password changes (single use)", () => {
    expect(verifyPasswordResetToken(secret, token, () => ({ passwordHash: "$2a$12$new" }), now)).toBeNull();
  });
  it("expires after an hour and rejects tampering or another secret", () => {
    expect(verifyPasswordResetToken(secret, token, () => user, new Date(now.getTime() + 61 * 60_000))).toBeNull();
    expect(verifyPasswordResetToken("another-secret-long-enough", token, () => user, now)).toBeNull();
    expect(verifyPasswordResetToken(secret, token.slice(0, -2) + "xx", () => user, now)).toBeNull();
  });
  it("cannot be used as a refund confirmation", () => {
    expect(verifyRefundConfirmToken(secret, token, now)).toBeNull();
  });
});

describe("refund confirmation tokens", () => {
  it("round-trips its claims and expires after a day", () => {
    const claims = { leadId: "l1", purchaseId: "p1", organizationId: "o1", userId: "u1", amountCents: 4_900 };
    const t = issueRefundConfirmToken(secret, claims, now);
    expect(verifyRefundConfirmToken(secret, t, now)).toEqual(claims);
    expect(verifyRefundConfirmToken(secret, t, new Date(now.getTime() + 25 * 3_600_000))).toBeNull();
  });
});

describe("svix signatures", () => {
  const key = Buffer.from("whsec-test-key-bytes");
  const whsec = `whsec_${key.toString("base64")}`;
  const ts = String(Math.floor(now.getTime() / 1000));
  const body = '{"type":"email.received"}';
  const sig = createHmac("sha256", key).update(`msg_1.${ts}.${body}`).digest("base64");
  it("accepts a valid signature among several", () => {
    expect(verifySvixSignature({ secret: whsec, id: "msg_1", timestamp: ts, signature: `v1,bogus v1,${sig}`, body, now })).toBe(true);
  });
  it("rejects a changed body, a stale timestamp or missing headers", () => {
    expect(verifySvixSignature({ secret: whsec, id: "msg_1", timestamp: ts, signature: `v1,${sig}`, body: body + " ", now })).toBe(false);
    expect(verifySvixSignature({ secret: whsec, id: "msg_1", timestamp: ts, signature: `v1,${sig}`, body, now: new Date(now.getTime() + 10 * 60_000) })).toBe(false);
    expect(verifySvixSignature({ secret: whsec, id: null, timestamp: ts, signature: `v1,${sig}`, body, now })).toBe(false);
  });
});
