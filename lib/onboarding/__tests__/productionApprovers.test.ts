import { describe, expect, it } from "vitest";
import {
  approverCandidates, approversOtherThan, letApproveErrorMessage, planLetApproveProduction, productionApproverPool, productionEnvironmentOf,
} from "../productionApprovers";

const members = [
  { userId: "owner", role: "owner", name: "Riley" },
  { userId: "admin", role: "admin", name: "Morgan" },
  { userId: "rev", role: "security_reviewer", name: "Jo" },
  { userId: "dev", role: "operator", name: "Sam" },
];
const prod = (id: string, approverGroupId: string | null = null, slug = id) => ({ id, name: id === "production" ? "Production" : id, tier: "prod", slug, approverGroupId });

describe("who can approve Production", () => {
  it("is Production's group when it names one, otherwise owners and admins; accepted members only", () => {
    expect(productionApproverPool({ groupMembers: null, members })).toEqual(["owner", "admin"]);
    expect(productionApproverPool({ groupMembers: ["rev", "gone", "rev"], members })).toEqual(["rev"]);
    expect(productionApproverPool({ groupMembers: [], members })).toEqual([]);
  });

  it("never counts the person deploying", () => {
    expect(approversOtherThan(["owner", "admin"], "owner")).toEqual(["admin"]);
    expect(approversOtherThan(["owner"], "dev")).toEqual(["owner"]);
  });

  it("offers members who joined as approvers and are not in the pool yet", () => {
    expect(approverCandidates(members, ["owner", "admin"]).map((m) => m.userId)).toEqual(["rev"]);
    expect(approverCandidates(members, ["owner", "rev"])).toEqual([]);
  });

  it("finds Production among prod-tier environments, preferring the one called Production", () => {
    expect(productionEnvironmentOf([{ id: "eu", name: "EU", tier: "prod", approverGroupId: null }, prod("production")])?.id).toBe("production");
    expect(productionEnvironmentOf([{ id: "s", name: "Staging", tier: "stage", approverGroupId: null }])).toBeNull();
  });
});

describe("letting someone approve Production", () => {
  it("makes Production approvers from today's owners and admins plus them, so nobody loses approval", () => {
    const plan = planLetApproveProduction({ environments: [prod("production"), { id: "staging", name: "Staging", tier: "stage", approverGroupId: null }], groups: [], ownersAndAdmins: ["owner", "admin"], userId: "rev" });
    expect(plan).toEqual({ ok: true, groups: [{ id: null, slug: "production-approvers", name: "Production approvers", before: null, after: ["owner", "admin", "rev"] }], assign: ["production"], unchanged: false });
  });

  it("adds them to the group Production already uses and leaves its other members alone", () => {
    const plan = planLetApproveProduction({ environments: [prod("production", "g_cab")], groups: [{ id: "g_cab", slug: "cab", name: "CAB", memberUserIds: ["b1"] }], ownersAndAdmins: ["owner"], userId: "rev" });
    expect(plan).toEqual({ ok: true, groups: [{ id: "g_cab", slug: "cab", name: "CAB", before: ["b1"], after: ["b1", "rev"] }], assign: [], unchanged: false });
  });

  it("tops up an existing Production approvers group for a prod environment without one", () => {
    const plan = planLetApproveProduction({ environments: [prod("production")], groups: [{ id: "g1", slug: "production-approvers", name: "Production approvers", memberUserIds: ["owner"] }], ownersAndAdmins: ["owner", "admin"], userId: "rev" });
    expect(plan).toMatchObject({ ok: true, groups: [{ id: "g1", before: ["owner"], after: ["owner", "admin", "rev"] }], assign: ["production"] });
  });

  it("changes nothing when they can already approve, and refuses with no Production or a full group", () => {
    expect(planLetApproveProduction({ environments: [prod("production", "g1")], groups: [{ id: "g1", slug: "x", name: "X", memberUserIds: ["rev"] }], ownersAndAdmins: [], userId: "rev" })).toEqual({ ok: true, groups: [], assign: [], unchanged: true });
    expect(planLetApproveProduction({ environments: [], groups: [], ownersAndAdmins: [], userId: "rev" })).toEqual({ ok: false, error: "no_production" });
    const full = Array.from({ length: 50 }, (_, i) => `m${i}`);
    expect(planLetApproveProduction({ environments: [prod("production", "g1")], groups: [{ id: "g1", slug: "x", name: "X", memberUserIds: full }], ownersAndAdmins: [], userId: "rev" })).toEqual({ ok: false, error: "group_full" });
  });

  it("leaves a dangling group reference for the owner instead of guessing", () => {
    expect(planLetApproveProduction({ environments: [prod("production", "gone")], groups: [], ownersAndAdmins: ["owner"], userId: "rev" })).toEqual({ ok: true, groups: [], assign: [], unchanged: true });
  });

  it("explains refusals in plain words", () => {
    expect(letApproveErrorMessage("workspace_owner_required")).toMatch(/Only an owner/);
    expect(letApproveErrorMessage("no_production")).toMatch(/Create Staging and Production/);
    expect(letApproveErrorMessage(undefined)).toMatch(/Nothing changed/);
  });
});
