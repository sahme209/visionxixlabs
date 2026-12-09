import { describe, expect, it } from "vitest";
import { companySignInHealth, type CshProvider } from "../companySignInHealth";

const now = new Date("2026-12-09T12:00:00Z");
const days = (n: number) => new Date(now.getTime() + n * 86_400_000);
const saml = (o: Partial<CshProvider> = {}): CshProvider => ({ protocol: "saml", status: "active", createdAt: days(-200), managedDomains: ["acme.com"], verifiedDomains: ["acme.com"], enforceSso: false, certEnds: [days(400)], ...o });
const oidc = (o: Partial<CshProvider> = {}): CshProvider => ({ ...saml(), protocol: "oidc", certEnds: null, ...o });

describe("companySignInHealth", () => {
  it("is quiet when connections are on, readable and far from a certificate change", () => {
    const s = companySignInHealth({ providers: [saml(), oidc({ enforceSso: true })] }, now);
    expect(s.tone).toBe("ok");
    expect(s.needs).toEqual([]);
    expect(s.sub).toContain("required for verified domains");
  });

  it("is quiet with no connection at all", () => {
    expect(companySignInHealth({ providers: [] }, now)).toMatchObject({ tone: "ok", sub: expect.stringContaining("No company sign-in is on") });
  });

  it("calls a connection switched off after a secret change red, saying enforcement lapses too", () => {
    const s = companySignInHealth({ providers: [oidc({ status: "needs_attention", enforceSso: true })] }, now);
    expect(s.tone).toBe("bad");
    expect(s.needs[0]).toMatchObject({ kind: "needs_attention", tone: "bad", href: "/docs/sso-setup#finish" });
    expect(s.needs[0].detail).toContain("doesn't apply either");
  });

  it("flags SAML metadata that can't be read", () => {
    expect(companySignInHealth({ providers: [saml({ certEnds: null })] }, now).needs[0]).toMatchObject({ kind: "metadata_unreadable", tone: "bad" });
  });

  it("never judges OIDC by certificates", () => {
    expect(companySignInHealth({ providers: [oidc({ certEnds: null })] }, now).tone).toBe("ok");
  });

  it("uses the latest-ending certificate, so a rollover in progress isn't flagged", () => {
    expect(companySignInHealth({ providers: [saml({ certEnds: [days(-3), days(300)] })] }, now).tone).toBe("ok");
  });

  it("calls an ended certificate red", () => {
    const n = companySignInHealth({ providers: [saml({ certEnds: [days(-2)] })] }, now).needs[0];
    expect(n).toMatchObject({ kind: "cert_ended", tone: "bad" });
    expect(n.title).toContain("2026-12-07");
  });

  it("warns 30 days ahead and turns red within 7", () => {
    expect(companySignInHealth({ providers: [saml({ certEnds: [days(31)] })] }, now).tone).toBe("ok");
    expect(companySignInHealth({ providers: [saml({ certEnds: [days(20)] })] }, now).needs[0]).toMatchObject({ kind: "cert_ending", tone: "wait", title: "SAML signing certificate ends in 20 days" });
    expect(companySignInHealth({ providers: [saml({ certEnds: [days(5)] })] }, now).needs[0]).toMatchObject({ kind: "cert_ending", tone: "bad" });
  });

  it("doesn't judge a certificate whose date couldn't be read", () => {
    expect(companySignInHealth({ providers: [saml({ certEnds: [] })] }, now).tone).toBe("ok");
  });

  it("names unverified domains only when company sign-in is required", () => {
    const p = { managedDomains: ["acme.com", "acme.io"], verifiedDomains: ["acme.com"] };
    expect(companySignInHealth({ providers: [saml(p)] }, now).tone).toBe("ok");
    const n = companySignInHealth({ providers: [saml({ ...p, enforceSso: true })] }, now).needs[0];
    expect(n).toMatchObject({ kind: "required_unverified", tone: "wait", title: "Company sign-in isn't required on acme.io yet" });
  });

  it("names a connection left pending for a week, not a new one", () => {
    expect(companySignInHealth({ providers: [saml({ status: "pending", createdAt: days(-2) })] }, now).tone).toBe("ok");
    expect(companySignInHealth({ providers: [saml({ status: "pending", createdAt: days(-10) })] }, now).needs[0]).toMatchObject({ kind: "pending_long", title: expect.stringContaining("10 days ago") });
  });

  it("ignores revoked connections and puts red lines first", () => {
    const s = companySignInHealth({ providers: [saml({ status: "revoked", certEnds: null }), oidc({ status: "pending", createdAt: days(-30) }), saml({ certEnds: [days(-1)] })] }, now);
    expect(s.needs.map((n) => n.kind)).toEqual(["cert_ended", "pending_long"]);
    expect(s.headline).toBe("2 company sign-in problems to look at");
  });
});
