import { describe, expect, it } from "vitest";
import { companySignIn, foldSignIns, type CsSignIns } from "../companySignIn";

const members = [
  { id: "m1", email: "owner@acme.com", role: "owner" },
  { id: "m2", email: "dana@acme.com", role: "admin" },
  { id: "m3", email: "lee@acme.com", role: "operator" },
  { id: "m4", email: "sam@gmail.com", role: "read_only" },
  { id: "m5", email: "kim@acme.com", role: "read_only" },
];
const sso = (n = 1): CsSignIns => ({ company: n, other: {}, lastOtherAt: null });
const pw = (): CsSignIns => ({ company: 0, other: { credentials: 2, google: 1 }, lastOtherAt: "2026-12-05T10:00:00.000Z" });

describe("companySignIn", () => {
  it("shows nothing without an active provider that has a verified domain", () => {
    expect(companySignIn({ providers: [], members, signIns: new Map() }).inUse).toBe(false);
    expect(companySignIn({ providers: [{ verifiedDomains: [], enforceSso: true }], members, signIns: new Map() }).inUse).toBe(false);
  });

  it("names who requiring it would stop, people outside the domains and people not seen", () => {
    const s = companySignIn({
      providers: [{ verifiedDomains: ["ACME.com"], enforceSso: false }], members,
      signIns: new Map([["dana@acme.com", sso()], ["lee@acme.com", pw()]]),
    });
    expect(s.required).toBe(false);
    expect(s.covered).toBe(3);
    expect(s.wouldBeStopped).toEqual([{ memberId: "m3", email: "lee@acme.com", methods: ["a password", "Google"] }]);
    expect(s.findings.map((f) => [f.kind, f.memberId])).toEqual([["would_be_stopped", "m3"], ["outside_domains", "m4"], ["not_seen", "m5"]]);
    expect(s.headline).toBe("Requiring company sign-in now would stop 1 person");
    expect(s.findings[0].detail).toContain("2026-12-05");
  });

  it("says it's safe only when everyone on the domains was seen using company sign-in", () => {
    const s = companySignIn({
      providers: [{ verifiedDomains: ["acme.com"], enforceSso: false }], members: members.filter((m) => m.id !== "m4"),
      signIns: new Map([["dana@acme.com", sso()], ["lee@acme.com", sso(3)], ["kim@acme.com", sso()]]),
    });
    expect(s.wouldBeStopped).toEqual([]);
    expect(s.findings).toEqual([]);
    expect(s.headline).toBe("Everyone on your domains already uses company sign-in");
  });

  it("never says nobody would be stopped when sign-ins can't be read", () => {
    const s = companySignIn({ providers: [{ verifiedDomains: ["acme.com"], enforceSso: false }], members, signIns: null });
    expect(s.wouldBeStopped).toBeNull();
    expect(s.sub).toContain("couldn't read recent sign-ins");
    expect(s.findings.every((f) => f.kind === "outside_domains")).toBe(true);
  });

  it("when required, counts who it guards; owners are exempt and outsiders still listed", () => {
    const s = companySignIn({ providers: [{ verifiedDomains: ["acme.com"], enforceSso: true }], members, signIns: new Map([["lee@acme.com", pw()]]) });
    expect(s.required).toBe(true);
    expect(s.headline).toBe("Company sign-in guards 3 of 5 people");
    expect(s.findings.map((f) => f.kind)).toEqual(["outside_domains"]);
    expect(s.sub).toContain("1 owner keeps their usual sign-in");
  });

  it("a domain only some providers enforce isn't required", () => {
    const s = companySignIn({ providers: [{ verifiedDomains: ["acme.com"], enforceSso: true }, { verifiedDomains: ["acme.io"], enforceSso: false }], members: [{ id: "x", email: "a@acme.io", role: "operator" }], signIns: new Map() });
    expect(s.required).toBe(false);
    expect(s.findings.map((f) => f.kind)).toEqual(["not_seen"]);
  });
});

describe("foldSignIns", () => {
  it("counts company and other sign-ins per email and keeps the latest other one", () => {
    const m = foldSignIns([
      { entityRef: "user:Lee@Acme.com", detail: { provider: "sso-ticket" }, createdAt: new Date("2026-12-01T00:00:00Z") },
      { entityRef: "user:lee@acme.com", detail: { provider: "credentials" }, createdAt: new Date("2026-12-02T00:00:00Z") },
      { entityRef: "user:lee@acme.com", detail: { provider: "credentials" }, createdAt: new Date("2026-12-04T00:00:00Z") },
      { entityRef: "user:lee@acme.com", detail: null, createdAt: new Date("2026-12-03T00:00:00Z") },
      { entityRef: "org:x", detail: { provider: "google" }, createdAt: new Date() },
    ]);
    expect(m.get("lee@acme.com")).toEqual({ company: 1, other: { credentials: 2, unknown: 1 }, lastOtherAt: "2026-12-04T00:00:00.000Z" });
    expect(m.size).toBe(1);
  });
});
