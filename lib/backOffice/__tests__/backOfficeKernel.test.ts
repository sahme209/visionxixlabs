import { describe, expect, it } from "vitest";
import {
  backOfficeEntryUrl,
  backOfficePathSecret,
  backOfficeProxyDecision,
  backOfficeSigningKey,
  cronAuthorized,
  isBackOfficePath,
  mintEntryToken,
  mintStepUpToken,
  parseEntryPath,
  stepUpMinutes,
  verifyEntryToken,
  verifyStepUpToken,
  withBackOfficeLinks,
} from "../backOfficeKernel";

const env = { NEXTAUTH_SECRET: "a-long-test-nextauth-secret-value-123", CRON_SECRET: "cron-test-secret" };
const now = Date.UTC(2026, 11, 7, 1, 0, 0);
const UA = "Mozilla/5.0 test";

describe("private entrance", () => {
  it("derives a long unguessable path from NEXTAUTH_SECRET, or uses BACK_OFFICE_PATH_SECRET", () => {
    const derived = backOfficePathSecret(env);
    expect(derived).toMatch(/^[A-Za-z0-9_-]{40}$/);
    expect(backOfficePathSecret({ ...env, NEXTAUTH_SECRET: "another-long-secret-value-xyz-987" })).not.toBe(derived);
    const explicit = "x".repeat(20) + "Y".repeat(20);
    expect(backOfficePathSecret({ ...env, BACK_OFFICE_PATH_SECRET: explicit })).toBe(explicit);
  });

  it("fails closed on a weak explicit path or no secrets at all", () => {
    expect(backOfficePathSecret({ ...env, BACK_OFFICE_PATH_SECRET: "admin" })).toBeNull();
    expect(backOfficePathSecret({})).toBeNull();
    expect(backOfficeSigningKey({})).toBeNull();
  });

  it("only opens founder and admin pages through the secret segment", () => {
    const secret = backOfficePathSecret(env)!;
    expect(parseEntryPath(`/${secret}`, secret)).toBe("/founder");
    expect(parseEntryPath(`/${secret}/founder/workspaces`, secret)).toBe("/founder/workspaces");
    expect(parseEntryPath(`/${secret}/admin/leads`, secret)).toBe("/admin/leads");
    expect(parseEntryPath(`/${secret}/api/founder/activity`, secret)).toBeNull();
    expect(parseEntryPath(`/${secret}/founder/../control`, secret)).toBeNull();
    expect(parseEntryPath(`/${secret}x/founder`, secret)).toBeNull();
    expect(parseEntryPath("/founder", secret)).toBeNull();
  });

  it("covers every back office root", () => {
    for (const p of ["/founder", "/founder/money", "/admin", "/admin/leads", "/api/founder/activity", "/api/admin/env-check", "/back-office", "/api/back-office"]) expect(isBackOfficePath(p)).toBe(true);
    for (const p of ["/", "/founders", "/administer", "/control", "/api/control/x"]) expect(isBackOfficePath(p)).toBe(false);
  });

  it("signs entry cookies and rejects tampering and expiry", () => {
    const key = backOfficeSigningKey(env)!;
    const token = mintEntryToken(key, now);
    expect(verifyEntryToken(key, token, now)).toBe(true);
    expect(verifyEntryToken(key, token.replace(/.$/, (c) => (c === "A" ? "B" : "A")), now)).toBe(false);
    expect(verifyEntryToken(key, token, now + 31 * 24 * 3600 * 1000)).toBe(false);
    expect(verifyEntryToken(backOfficeSigningKey({ ...env, NEXTAUTH_SECRET: "rotated-secret-value-0000000000" }), token, now)).toBe(false);
    expect(verifyEntryToken(key, undefined, now)).toBe(false);
  });
});

describe("passkey step-up cookie", () => {
  const key = backOfficeSigningKey(env)!;
  const minutes = stepUpMinutes(env);
  it("is short-lived by default and capped", () => {
    expect(minutes).toBe(30);
    expect(stepUpMinutes({ BACK_OFFICE_STEP_UP_MINUTES: "600" })).toBe(120);
    expect(stepUpMinutes({ BACK_OFFICE_STEP_UP_MINUTES: "nonsense" })).toBe(30);
  });

  it("is bound to the owner email and the browser", () => {
    const token = mintStepUpToken(key, { email: "Owner@Example.com", userAgent: UA, method: "passkey", nowMs: now, minutes });
    expect(verifyStepUpToken(key, token, { email: "owner@example.com", userAgent: UA, nowMs: now, minutes })).toMatchObject({ ok: true, method: "passkey" });
    expect(verifyStepUpToken(key, token, { email: "someone@example.com", userAgent: UA, nowMs: now, minutes }).ok).toBe(false);
    expect(verifyStepUpToken(key, token, { email: "owner@example.com", userAgent: "other browser", nowMs: now, minutes }).ok).toBe(false);
    expect(verifyStepUpToken(key, token, { email: "owner@example.com", userAgent: UA, nowMs: now + 31 * 60 * 1000, minutes }).ok).toBe(false);
    expect(verifyStepUpToken(key, token.replace(".passkey.", ".recovery."), { email: "owner@example.com", userAgent: UA, nowMs: now, minutes }).ok).toBe(false);
  });
});

describe("proxy decision", () => {
  const base = { env, entryCookie: undefined, authorization: null, networkAllowed: true, nowMs: now, userAgent: UA };
  const secret = backOfficePathSecret(env)!;
  const key = backOfficeSigningKey(env)!;

  it("leaves public paths alone", () => {
    expect(backOfficeProxyDecision({ ...base, pathname: "/pricing" })).toEqual({ kind: "pass" });
  });

  it("hides the back office without the entrance cookie, from other networks, and when unconfigured", () => {
    expect(backOfficeProxyDecision({ ...base, pathname: "/founder" })).toEqual({ kind: "hide", reason: "no_entry" });
    expect(backOfficeProxyDecision({ ...base, pathname: "/admin/leads", entryCookie: mintEntryToken(key, now), networkAllowed: false })).toEqual({ kind: "hide", reason: "network" });
    expect(backOfficeProxyDecision({ ...base, env: {}, pathname: "/founder" })).toEqual({ kind: "hide", reason: "not_configured" });
  });

  it("lets the entrance set the cookie, and then lets pages through", () => {
    const entered = backOfficeProxyDecision({ ...base, pathname: `/${secret}/founder/money` });
    expect(entered).toMatchObject({ kind: "enter", target: "/founder/money" });
    const cookie = entered.kind === "enter" ? entered.entryToken : "";
    expect(backOfficeProxyDecision({ ...base, pathname: "/founder/money", entryCookie: cookie })).toEqual({ kind: "pass" });
    expect(backOfficeProxyDecision({ ...base, pathname: `/${secret}`, networkAllowed: false })).toEqual({ kind: "hide", reason: "network" });
  });

  it("needs a fresh unlock for founder and admin APIs, but not for the unlock API", () => {
    const entryCookie = mintEntryToken(key, now);
    expect(backOfficeProxyDecision({ ...base, pathname: "/api/founder/activity", entryCookie })).toEqual({ kind: "hide", reason: "locked" });
    expect(backOfficeProxyDecision({ ...base, pathname: "/api/back-office", entryCookie })).toEqual({ kind: "pass" });
    const stepUpCookie = mintStepUpToken(key, { email: "owner@example.com", userAgent: UA, method: "passkey", nowMs: now, minutes: 30 });
    expect(backOfficeProxyDecision({ ...base, pathname: "/api/admin/env-check", entryCookie, stepUpCookie })).toEqual({ kind: "pass" });
    expect(backOfficeProxyDecision({ ...base, pathname: "/api/admin/env-check", entryCookie, stepUpCookie, userAgent: "other" })).toEqual({ kind: "hide", reason: "locked" });
  });

  it("refuses cron calls without the bearer secret, and when no secret is configured", () => {
    expect(backOfficeProxyDecision({ ...base, pathname: "/api/cron/seal-audit" })).toEqual({ kind: "hide", reason: "cron_unauthorized" });
    expect(backOfficeProxyDecision({ ...base, pathname: "/api/cron/seal-audit", authorization: "Bearer cron-test-secret" })).toEqual({ kind: "pass" });
    expect(backOfficeProxyDecision({ ...base, env: { NEXTAUTH_SECRET: env.NEXTAUTH_SECRET }, pathname: "/api/cron/seal-audit", authorization: "Bearer " })).toEqual({ kind: "hide", reason: "cron_unauthorized" });
    expect(cronAuthorized("Bearer cron-test-secret ", "cron-test-secret")).toBe(false);
    expect(cronAuthorized(null, undefined)).toBe(false);
  });
});

describe("owner links", () => {
  it("points founder links in owner emails at the private entrance", () => {
    const secret = backOfficePathSecret(env)!;
    expect(withBackOfficeLinks("See https://visionxixlabs.com/founder/support and https://visionxixlabs.com/founders", env)).toBe(`See https://visionxixlabs.com/${secret}/founder/support and https://visionxixlabs.com/founders`);
    expect(backOfficeEntryUrl(env, "/founder", "")).toBe(`/${secret}/founder`);
    expect(backOfficeEntryUrl({}, "/founder")).toBeNull();
  });
});

describe("proxy.ts wiring", () => {
  it("hides /founder, opens the entrance and guards cron through the real proxy", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("../../../proxy");
    const saved = { NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET, CRON_SECRET: process.env.CRON_SECRET };
    process.env.NEXTAUTH_SECRET = env.NEXTAUTH_SECRET;
    process.env.CRON_SECRET = env.CRON_SECRET;
    try {
      const secret = backOfficePathSecret(env)!;
      const hidden = proxy(new NextRequest("https://visionxixlabs.com/founder")) as Response;
      expect(hidden.status).toBe(404);
      expect(hidden.headers.get("x-middleware-rewrite")).toContain("/__v19_not_found");
      const entered = proxy(new NextRequest(`https://visionxixlabs.com/${secret}/founder/money`)) as Response;
      expect(entered.status).toBe(303);
      expect(entered.headers.get("location")).toBe("https://visionxixlabs.com/founder/money");
      expect(entered.headers.get("set-cookie")).toMatch(/^__Host-v19_bo_entry=.*Secure; HttpOnly; SameSite=lax$/i);
      expect(entered.headers.get("referrer-policy")).toBe("no-referrer");
      expect((proxy(new NextRequest("https://visionxixlabs.com/api/cron/seal-audit")) as Response).status).toBe(404);
      expect((proxy(new NextRequest("https://visionxixlabs.com/api/cron/seal-audit", { headers: { authorization: "Bearer cron-test-secret" } })) as Response).headers.get("x-middleware-next")).toBe("1");
      expect((proxy(new NextRequest("https://visionxixlabs.com/pricing")) as Response).headers.get("x-middleware-next")).toBe("1");
    } finally {
      process.env.NEXTAUTH_SECRET = saved.NEXTAUTH_SECRET;
      process.env.CRON_SECRET = saved.CRON_SECRET;
    }
  }, 30_000);
});
