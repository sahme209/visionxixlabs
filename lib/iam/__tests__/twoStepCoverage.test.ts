import { expect, it } from "vitest";
import { twoStepCoverage, type TsMember } from "@/lib/iam/twoStepCoverage";
import type { CsSignIns } from "@/lib/iam/companySignIn";

const member = (email: string, over: Partial<TsMember> = {}): TsMember => ({ id: email.split("@")[0], email, role: "member", hasPassword: true, twoStepOn: false, ...over });
const sign = (other: Record<string, number>, company = 0): CsSignIns => ({ company, other, lastOtherAt: "2026-12-01T00:00:00.000Z" });

it("names who signs in with only a password first, then unused passwords", () => {
  const s = twoStepCoverage({
    required: false,
    members: [member("ann@acme.com"), member("bob@acme.com"), member("cat@acme.com", { twoStepOn: true }), member("dan@acme.com", { hasPassword: false })],
    signIns: new Map([["bob@acme.com", sign({ credentials: 2 })], ["ann@acme.com", sign({ google: 4 })]]),
  });
  expect(s.findings.map((f) => [f.kind, f.email])).toEqual([["password_only", "bob@acme.com"], ["password_unused", "ann@acme.com"]]);
  expect(s.wouldBeStopped).toEqual([{ memberId: "bob", email: "bob@acme.com", signIns: 2 }]);
  expect(s.tone).toBe("bad");
  expect(s.headline).toBe("Requiring two-step sign-in would stop 1 person today");
  expect(s.guarded).toBe(2);
});

it("counts owners like everyone else, since the requirement applies to them", () => {
  const s = twoStepCoverage({ required: false, members: [member("o@acme.com", { role: "owner" })], signIns: new Map([["o@acme.com", sign({ credentials: 1 })]]) });
  expect(s.wouldBeStopped).toHaveLength(1);
});

it("never says nobody would be stopped when sign-ins can't be read", () => {
  const s = twoStepCoverage({ required: false, members: [member("ann@acme.com")], signIns: null });
  expect(s.wouldBeStopped).toBeNull();
  expect(s.findings).toEqual([]);
  expect(s.tone).toBe("wait");
  expect(s.headline).toBe("V19 can't tell who would be stopped");
});

it("is ready only when every password has two-step", () => {
  const s = twoStepCoverage({ required: false, members: [member("a@acme.com", { twoStepOn: true }), member("b@acme.com", { hasPassword: false })], signIns: new Map() });
  expect(s).toMatchObject({ tone: "ok", headline: "Everyone is ready for two-step sign-in", findings: [], wouldBeStopped: [] });
});

it("says nobody would be stopped but passwords still open the workspace", () => {
  const s = twoStepCoverage({ required: false, members: [member("a@acme.com")], signIns: new Map() });
  expect(s.tone).toBe("wait");
  expect(s.headline).toBe("Nobody would be stopped, but 1 person can get in with only a password");
});

it("once required, lists only people being turned away", () => {
  const s = twoStepCoverage({
    required: true,
    members: [member("ann@acme.com"), member("bob@acme.com")],
    signIns: new Map([["bob@acme.com", sign({ credentials: 1 })]]),
  });
  expect(s.findings.map((f) => f.email)).toEqual(["bob@acme.com"]);
  expect(s.findings[0].title).toContain("asked to sign in again");
  expect(s.headline).toBe("1 person signing in with only a password is being turned away");
  const ok = twoStepCoverage({ required: true, members: [member("ann@acme.com")], signIns: new Map() });
  expect(ok).toMatchObject({ tone: "ok", headline: "Two-step sign-in guards every password in this workspace" });
});

it("can't confirm a required policy is clean without the records", () => {
  const s = twoStepCoverage({ required: true, members: [member("ann@acme.com")], signIns: null });
  expect(s.tone).toBe("wait");
  expect(s.headline).toContain("can't read recent sign-ins");
});
