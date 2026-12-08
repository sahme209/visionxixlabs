import { describe, expect, it, vi } from "vitest";
import { dueForExpiryNotice, expiryNoticeEmail, keyHealth, parseRotationOverlap, planRotation } from "../apiKeyRotation";
import { createApiKeyExpiryNotices } from "../apiKeyExpiryNotices";

const DAY = 86_400_000;
const now = new Date("2026-12-06T12:00:00Z");
const at = (days: number) => new Date(now.getTime() + days * DAY);
const key = (o: Partial<{ createdAt: Date; expiresAt: Date | null; revokedAt: Date | null; rotatedAt: Date | null; lastUsedAt: Date | null; expiryNoticeAt: Date | null }> = {}) =>
  ({ createdAt: at(-20), expiresAt: at(10), revokedAt: null, rotatedAt: null, lastUsedAt: at(-1), expiryNoticeAt: null, ...o });

describe("planRotation", () => {
  it("gives the replacement the original lifetime and ends the old key after the overlap", () => {
    const p = planRotation(key(), 24, now);
    expect(p).toMatchObject({ ok: true, lifetimeDays: 30, revokeOldNow: false });
    if (!p.ok) throw new Error();
    expect(p.newExpiresAt.getTime()).toBe(at(30).getTime());
    expect(p.oldExpiresAt.getTime()).toBe(now.getTime() + 24 * 3_600_000);
  });
  it("never extends the old key past its own expiry", () => {
    const p = planRotation(key({ expiresAt: new Date(now.getTime() + 2 * 3_600_000) }), 168, now);
    if (!p.ok) throw new Error();
    expect(p.oldExpiresAt.getTime()).toBe(now.getTime() + 2 * 3_600_000);
  });
  it("revokes at once with no overlap", () => {
    expect(planRotation(key(), 0, now)).toMatchObject({ ok: true, revokeOldNow: true });
  });
  it("clamps the lifetime to 1–90 days", () => {
    const long = planRotation(key({ createdAt: at(-200), expiresAt: at(5) }), 0, now);
    expect(long).toMatchObject({ lifetimeDays: 90 });
    const short = planRotation(key({ createdAt: new Date(now.getTime() - 3_600_000), expiresAt: new Date(now.getTime() + 3_600_000) }), 0, now);
    expect(short).toMatchObject({ lifetimeDays: 1 });
  });
  it("refuses revoked, expired, already rotated keys and unknown overlaps", () => {
    expect(planRotation(key({ revokedAt: at(-1) }), 0, now)).toEqual({ ok: false, error: "key_revoked" });
    expect(planRotation(key({ expiresAt: at(-1) }), 0, now)).toEqual({ ok: false, error: "key_expired" });
    expect(planRotation(key({ rotatedAt: at(-1) }), 0, now)).toEqual({ ok: false, error: "key_already_rotated" });
    for (const v of [12, "24", null, undefined, -1]) expect(planRotation(key(), v, now)).toEqual({ ok: false, error: "overlap_invalid" });
    expect(parseRotationOverlap(168)).toBe(168);
  });
});

describe("keyHealth", () => {
  it("flags keys that expire within 14 days", () => {
    expect(keyHealth(key({ expiresAt: at(3.2) }), now)).toEqual({ state: "expiring_soon", daysLeft: 4 });
  });
  it("flags keys nobody has used for 30 days", () => {
    expect(keyHealth(key({ expiresAt: at(60), lastUsedAt: at(-45) }), now)).toEqual({ state: "unused", days: 45 });
    expect(keyHealth(key({ expiresAt: at(60), createdAt: at(-31), lastUsedAt: null }), now)).toEqual({ state: "unused", days: null });
    expect(keyHealth(key({ expiresAt: at(60), createdAt: at(-5), lastUsedAt: null }), now)).toEqual({ state: "ok" });
  });
  it("names replaced, revoked and expired keys", () => {
    expect(keyHealth(key({ rotatedAt: at(-0.1), expiresAt: at(1) }), now)).toEqual({ state: "replaced", endsAt: at(1) });
    expect(keyHealth(key({ revokedAt: at(-1) }), now)).toEqual({ state: "revoked" });
    expect(keyHealth(key({ expiresAt: at(-1) }), now)).toEqual({ state: "expired" });
  });
});

describe("expiry notices", () => {
  it("is due once, inside 14 days, for keys still in use and not replaced", () => {
    expect(dueForExpiryNotice(key({ expiresAt: at(13) }), now)).toBe(true);
    expect(dueForExpiryNotice(key({ expiresAt: at(15) }), now)).toBe(false);
    expect(dueForExpiryNotice(key({ expiryNoticeAt: at(-1) }), now)).toBe(false);
    expect(dueForExpiryNotice(key({ rotatedAt: at(-1) }), now)).toBe(false);
    expect(dueForExpiryNotice(key({ revokedAt: at(-1) }), now)).toBe(false);
    expect(dueForExpiryNotice(key({ expiresAt: at(-1) }), now)).toBe(false);
  });
  it("writes one plain email with every key and no secrets", () => {
    const e = expiryNoticeEmail({ workspaceName: "Northwind", link: "https://x/control/api-keys", now, keys: [
      { name: "ci-deploy", prefix: "vxlk_live_abcd", expiresAt: at(1), lastUsedAt: at(-1) },
      { name: "siem", prefix: "vxlk_live_efgh", expiresAt: at(9), lastUsedAt: null },
    ] });
    expect(e.subject).toBe("2 API keys expire soon in Northwind");
    expect(e.text).toContain("ci-deploy (vxlk_live_abcd…): expires 2026-12-07, in 1 day; last used 2026-12-05");
    expect(e.text).toContain("siem (vxlk_live_efgh…): expires 2026-12-15, in 9 days; never used");
    expect(e.text).toContain("Rotate");
    expect(expiryNoticeEmail({ workspaceName: "N", link: "l", now, keys: [{ name: "a", prefix: "p", expiresAt: at(2), lastUsedAt: null }] }).subject).toBe('API key "a" expires soon in N');
  });
  it("claims each key before telling anyone, so overlapping runs never notify twice", async () => {
    const rows = [
      { id: "k1", organizationId: "o1", name: "a", prefix: "p1", expiresAt: at(3), lastUsedAt: null },
      { id: "k2", organizationId: "o1", name: "b", prefix: "p2", expiresAt: at(5), lastUsedAt: at(-1) },
      { id: "k3", organizationId: "o2", name: "c", prefix: "p3", expiresAt: at(7), lastUsedAt: null },
    ];
    const updateMany = vi.fn(async (args: { where: { id: string } }) => ({ count: args.where.id === "k3" ? 0 : 1 }));
    const notify = vi.fn(async () => undefined);
    const dispatch = vi.fn(async () => { throw new Error("webhook down"); });
    const svc = createApiKeyExpiryNotices({ apiKey: { findMany: vi.fn(async () => rows), updateMany } }, { notify, dispatch, clock: () => now });
    expect(await svc.runDue()).toEqual({ due: 3, claimed: 2, workspacesNotified: 1 });
    expect(notify).toHaveBeenCalledOnce();
    expect(notify.mock.calls[0]).toMatchObject(["o1", [{ name: "a" }, { name: "b" }], now]);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch.mock.calls[0]).toMatchObject([{ organizationId: "o1", eventKind: "api_key.expiring", data: { apiKeyId: "k1", expiresAt: at(3).toISOString() } }]);
    expect(updateMany.mock.calls[0]![0]).toMatchObject({ where: { id: "k1", expiryNoticeAt: null, rotatedAt: null, revokedAt: null }, data: { expiryNoticeAt: now } });
  });
});
