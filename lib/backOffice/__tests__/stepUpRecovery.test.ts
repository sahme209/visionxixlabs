import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  challenge: null as null | { id: string; valueHash: string; attempts: number },
  consumed: 0,
  floors: [] as string[],
  revoked: 1,
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    backOfficePasskey: {
      findMany: vi.fn(async () => [{ id: "pk1", credentialId: "c", publicKey: "p", algorithm: -7, signCount: 0, label: "Mac", createdAt: new Date(), lastUsedAt: null }]),
      updateMany: vi.fn(async () => ({ count: db.revoked })),
    },
    backOfficeChallenge: {
      findFirst: vi.fn(async () => db.challenge),
      update: vi.fn(async () => { if (db.challenge) db.challenge.attempts += 1; }),
      updateMany: vi.fn(async () => { db.consumed += 1; return { count: 1 }; }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      create: vi.fn(async (args: { data: { valueHash: string } }) => { db.floors.push(args.data.valueHash); }),
    },
    user: { findUnique: vi.fn(async () => ({ id: "u1", mfaEnabledAt: new Date(), mfaTotpSecret: "x", mfaLastStep: null, mfaRecoveryHashes: [] })) },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  },
}));
vi.mock("@/lib/security/durableRateLimit", () => ({ allowAttempt: vi.fn(async () => true) }));
vi.mock("@/lib/supportAgent/tools.server", () => ({ sendSupportEmail: vi.fn(async () => true) }));
vi.mock("@/lib/auth/mfaSignIn", () => ({ checkSecondStep: vi.fn(async (_db: unknown, _u: unknown, code: string | null) => (code === "123456" ? { ok: true, method: "totp" } : { ok: false, error: "MfaCodeRequired" })) }));
const audit = vi.hoisted(() => vi.fn());
vi.mock("../backOfficeGate.server", () => ({ alertOwner: vi.fn(), auditBackOffice: audit, passkeyRelyingParty: () => ({ origin: "https://example.test", rpId: "example.test" }) }));

import { createHmac } from "node:crypto";
import { backOfficeSigningKey, verifyStepUpToken } from "../backOfficeKernel";
import { finishRecovery, lockEverywhere, removePasskey } from "../stepUp.server";

const email = "owner@example.com";
const facts = { ip: "203.0.113.5", userAgent: "UA", secure: true };

beforeEach(() => {
  process.env.NEXTAUTH_SECRET = "a-long-test-nextauth-secret-value-123";
  delete process.env.BACK_OFFICE_RECOVERY;
  const key = backOfficeSigningKey(process.env)!;
  db.challenge = { id: "ch1", attempts: 0, valueHash: createHmac("sha256", key).update("12345678").digest("base64url") };
  db.consumed = 0;
  db.floors = [];
  db.revoked = 1;
  audit.mockClear();
});

describe("back office recovery and locking", () => {
  it("keeps the emailed code when the authenticator code is missing, then accepts both", async () => {
    expect(await finishRecovery(email, "1234 5678", null, facts)).toEqual({ ok: false, error: "authenticator_code_required" });
    expect(db.consumed).toBe(0);
    const ok = await finishRecovery(email, "12345678", "123456", facts);
    expect(ok.ok).toBe(true);
    expect(db.consumed).toBe(1);
  });

  it("refuses a wrong emailed code before the authenticator code is looked at", async () => {
    expect(await finishRecovery(email, "00000000", "123456", facts)).toEqual({ ok: false, error: "code_invalid" });
    expect(db.consumed).toBe(0);
    expect(db.challenge?.attempts).toBe(1);
  });

  it("removing a passkey raises the floor and hands this browser an unlock above it", async () => {
    const r = await removePasskey(email, "pk1", "passkey", facts);
    expect(r.ok).toBe(true);
    const floor = Number(db.floors[0]);
    const kept = r.ok ? verifyStepUpToken(backOfficeSigningKey(process.env), r.token, { email, userAgent: "UA", nowMs: Date.now(), minutes: 30 }) : { ok: false as const };
    expect(kept.ok && kept.expiresAtMs > floor * 1000).toBe(true);
    expect(audit).toHaveBeenCalledWith("passkey_removed", facts, expect.objectContaining({ othersLocked: true }));
  });

  it("Lock every browser raises the floor and is audited", async () => {
    expect(await lockEverywhere(email, facts)).toEqual({ ok: true });
    expect(Number(db.floors[0])).toBeGreaterThan(Date.now() / 1000);
    expect(audit).toHaveBeenCalledWith("locked_everywhere", facts, { outcome: "ok", email });
  });
});
