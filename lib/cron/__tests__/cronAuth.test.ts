import { afterEach, describe, expect, it } from "vitest";
import { cronBearerMatches, cronSecretFromEnv, isCronRequestAuthorized } from "../cronAuth";

const req = (authorization?: string) => ({ headers: { get: (n: string) => (n === "authorization" ? authorization ?? null : null) } });

describe("cron authorization", () => {
  const original = process.env.CRON_SECRET;
  afterEach(() => { if (original === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = original; });

  it("fails closed when no secret is configured", () => {
    delete process.env.CRON_SECRET;
    expect(cronSecretFromEnv()).toBeUndefined();
    expect(isCronRequestAuthorized(req("Bearer "))).toBe(false);
    expect(isCronRequestAuthorized(req("Bearer undefined"))).toBe(false);
    process.env.CRON_SECRET = "   ";
    expect(isCronRequestAuthorized(req("Bearer    "))).toBe(false);
  });

  it("accepts only the exact bearer value", () => {
    process.env.CRON_SECRET = "s3cret-value";
    expect(isCronRequestAuthorized(req("Bearer s3cret-value"))).toBe(true);
    expect(isCronRequestAuthorized(req("Bearer s3cret-valu"))).toBe(false);
    expect(isCronRequestAuthorized(req("Bearer s3cret-value2"))).toBe(false);
    expect(isCronRequestAuthorized(req("bearer s3cret-value"))).toBe(false);
    expect(isCronRequestAuthorized(req("s3cret-value"))).toBe(false);
    expect(isCronRequestAuthorized(req())).toBe(false);
  });

  it("trims a secret saved with a trailing newline", () => {
    process.env.CRON_SECRET = "abc\n";
    expect(isCronRequestAuthorized(req("Bearer abc"))).toBe(true);
    expect(cronBearerMatches("Bearer abc", " abc ")).toBe(true);
    expect(cronBearerMatches(null, "abc")).toBe(false);
    expect(cronBearerMatches("Bearer abc", undefined)).toBe(false);
  });
});
