import { describe, expect, it, vi } from "vitest";
import { recordOAuthSignupSource, type SignupSourceDb } from "../recordSignupSource";
import { encodeFirstTouch, SIGNUP_SOURCE_AUDIT_ACTION } from "../firstTouch";

const now = new Date("2026-12-01T12:00:00Z");
const cookie = encodeFirstTouch({ source: "news.ycombinator.com", medium: null, campaign: null, landing: "/compare/harness", channel: "hacker_news", at: "2026-12-01" });

function db(opts: { createdAt?: Date | null; existing?: boolean; fail?: boolean } = {}) {
  const create = vi.fn(async () => (opts.fail ? Promise.reject(new Error("down")) : {}));
  const d: SignupSourceDb = {
    user: { findUnique: vi.fn(async () => (opts.createdAt === null ? null : { createdAt: opts.createdAt ?? new Date(now.getTime() - 60_000) })) },
    auditLog: { findFirst: vi.fn(async () => (opts.existing ? { id: "a1" } : null)), create },
  };
  return { d, create };
}

describe("recordOAuthSignupSource", () => {
  it("records a new Google/GitHub account's first touch once", async () => {
    const { d, create } = db();
    expect(await recordOAuthSignupSource(d, { userId: "u1", cookieValue: cookie, provider: "google", now })).toBe("recorded");
    expect(create).toHaveBeenCalledWith({ data: { action: SIGNUP_SOURCE_AUDIT_ACTION, actor: "system", metadata: expect.objectContaining({ userId: "u1", via: "google", channel: "hacker_news", landing: "/compare/harness" }) } });
  });

  it("skips without consent (no cookie) or a malformed cookie", async () => {
    const { d, create } = db();
    expect(await recordOAuthSignupSource(d, { userId: "u1", cookieValue: undefined, provider: "github", now })).toBe("skipped");
    expect(await recordOAuthSignupSource(d, { userId: "u1", cookieValue: "garbage", provider: "github", now })).toBe("skipped");
    expect(create).not.toHaveBeenCalled();
  });

  it("skips returning users and accounts already attributed", async () => {
    const old = db({ createdAt: new Date(now.getTime() - 60 * 60_000) });
    expect(await recordOAuthSignupSource(old.d, { userId: "u1", cookieValue: cookie, provider: "google", now })).toBe("skipped");
    const dup = db({ existing: true });
    expect(await recordOAuthSignupSource(dup.d, { userId: "u1", cookieValue: cookie, provider: "google", now })).toBe("skipped");
    expect(old.create).not.toHaveBeenCalled();
    expect(dup.create).not.toHaveBeenCalled();
  });

  it("never throws when the audit store is down", async () => {
    const { d } = db({ fail: true });
    expect(await recordOAuthSignupSource(d, { userId: "u1", cookieValue: cookie, provider: "google", now })).toBe("skipped");
  });
});
