import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/security/fieldEncryption", () => ({ decryptField: (v: string) => v.replace(/^enc:/, "") }));
import { checkSecondStep, type MfaUserRow } from "../mfaSignIn";
import { base32Encode, hashRecoveryCode, totpAt } from "@/lib/security/totp";

const secret = base32Encode(Buffer.from("12345678901234567890"));
const now = 1_800_000_000_000;
const step = Math.floor(now / 30_000);
const user = (over: Partial<MfaUserRow> = {}): MfaUserRow => ({ id: "u1", mfaTotpSecret: `enc:${secret}`, mfaEnabledAt: new Date(0), mfaLastStep: null, mfaRecoveryHashes: [hashRecoveryCode("abcde-fghij")], ...over });
const db = (count = 1) => ({ user: { updateMany: vi.fn(async () => ({ count })) } });

describe("two-step sign-in", () => {
  it("is skipped for accounts without it", async () => {
    expect(await checkSecondStep(db(), user({ mfaEnabledAt: null }), undefined, now)).toEqual({ ok: true, method: "none" });
  });
  it("asks for a code, accepts the current one once, and refuses a replay", async () => {
    expect(await checkSecondStep(db(), user(), "", now)).toEqual({ ok: false, error: "MfaCodeRequired" });
    const d = db();
    expect(await checkSecondStep(d, user(), totpAt(secret, step), now)).toEqual({ ok: true, method: "totp" });
    expect(d.user.updateMany).toHaveBeenCalledWith({ where: { id: "u1", mfaLastStep: null }, data: { mfaLastStep: step } });
    expect(await checkSecondStep(db(), user({ mfaLastStep: step }), totpAt(secret, step), now)).toEqual({ ok: false, error: "MfaCodeInvalid" });
    // Two sign-ins racing with the same code: only the one that records the step wins.
    expect(await checkSecondStep(db(0), user(), totpAt(secret, step), now)).toEqual({ ok: false, error: "MfaCodeInvalid" });
  });
  it("accepts a recovery code once and uses it up", async () => {
    const d = db();
    expect(await checkSecondStep(d, user(), "ABCDE-FGHIJ", now)).toEqual({ ok: true, method: "recovery" });
    expect(d.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { mfaRecoveryHashes: [] } }));
    expect(await checkSecondStep(db(), user(), "zzzzz-zzzzz", now)).toEqual({ ok: false, error: "MfaCodeInvalid" });
  });
});
