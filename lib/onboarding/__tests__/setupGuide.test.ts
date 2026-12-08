import { describe, expect, it } from "vitest";
import { buildSetupGuide, environmentCreateError, missingStarterEnvironments, type SetupDetails } from "../setupGuide";

const empty: SetupDetails = { source: null, environments: [], lastDeploy: null, members: 1, approvers: 1 };

describe("setup guide", () => {
  it("starts at Connect GitHub with nothing done and no summaries", () => {
    const g = buildSetupGuide({ sourceConnections: 0, environments: 0, deployments: 0, approvers: 1 }, empty);
    expect(g.currentId).toBe("connect");
    expect(g.done).toBe(0);
    expect(g.complete).toBe(false);
    expect(g.steps.map((s) => s.current)).toEqual([true, false, false, false]);
    expect(g.steps.every((s) => s.summary === null)).toBe(true);
  });

  it("moves to the first open step and summarizes the real records", () => {
    const details: SetupDetails = { source: { kind: "github", account: "acme", allRepositories: false }, environments: [{ name: "Staging", tier: "stage" }, { name: "Production", tier: "prod" }], lastDeploy: null, members: 1, approvers: 1 };
    const g = buildSetupGuide({ sourceConnections: 1, environments: 2, deployments: 0, approvers: 1 }, details);
    expect(g.currentId).toBe("deploy");
    expect(g.steps[0].summary).toBe("GitHub connected as acme, selected repositories.");
    expect(g.steps[1].summary).toBe("Staging, Production.");
  });

  it("warns when only one person can approve production", () => {
    const g = buildSetupGuide({ sourceConnections: 1, environments: 1, deployments: 1, approvers: 1 }, { ...empty, members: 2, approvers: 1, lastDeploy: { repository: "acme/api", environment: "Staging", status: "succeeded", at: "2026-12-05T00:00:00Z" } });
    expect(g.currentId).toBe("team");
    expect(g.steps[2].summary).toBe("Last deploy: acme/api to Staging, succeeded.");
    expect(g.steps[3].summary).toMatch(/nobody besides the person deploying can approve Production \(owners and admins\)/);
    const done = buildSetupGuide({ sourceConnections: 1, environments: 1, deployments: 1, approvers: 2 }, { ...empty, members: 3, approvers: 2 });
    expect(done.complete).toBe(true);
    expect(done.steps[3].summary).toBe("2 people can approve Production (owners and admins).");
  });

  it("counts Production's approver group, never the person deploying", () => {
    // Two in the group, one of them is the viewer: one other approver, so the step is done.
    const facts = { sourceConnections: 1, environments: 2, deployments: 1, approvers: 2, otherApprovers: 1 };
    const g = buildSetupGuide(facts, { ...empty, members: 3, approvers: 2, otherApprovers: 1, approverGroup: "Production approvers" });
    expect(g.steps[3].done).toBe(true);
    expect(g.steps[3].summary).toBe("2 people can approve Production (members of Production approvers), 1 besides you.");
    // The viewer is the only one who can approve: not done, whatever the raw count.
    const alone = buildSetupGuide({ ...facts, approvers: 1, otherApprovers: 0 }, { ...empty, members: 2, approvers: 1, otherApprovers: 0, approverGroup: "Production approvers" });
    expect(alone.steps[3].done).toBe(false);
    expect(alone.steps[3].summary).toMatch(/nobody besides the person deploying can approve Production \(members of Production approvers\)/);
  });

  it("offers to let someone who joined as an approver approve Production", () => {
    const g = buildSetupGuide({ sourceConnections: 1, environments: 2, deployments: 1, approvers: 1, otherApprovers: 0 }, { ...empty, members: 2, approvers: 1, otherApprovers: 0, candidates: [{ userId: "u2", name: "Morgan Lee" }, { userId: "u3", name: "Sam" }] });
    expect(g.steps[3].done).toBe(false);
    expect(g.steps[3].summary).toBe("Morgan Lee joined as an approver. 1 more did too. Let them approve Production: an owner puts them in a Production approver group, and they still can't deploy or change settings.");
  });

  it("shows a pending approver invitation without counting it as an approver", () => {
    const facts = { sourceConnections: 1, environments: 1, deployments: 1, approvers: 1 };
    const one = buildSetupGuide(facts, { ...empty, pendingApprovers: 1 });
    expect(one.steps[3].done).toBe(false);
    expect(one.currentId).toBe("team");
    expect(one.steps[3].summary).toBe("An approver invitation is waiting to be accepted. This step is done once someone accepts.");
    expect(buildSetupGuide(facts, { ...empty, pendingApprovers: 2 }).steps[3].summary).toMatch(/^2 approver invitations are waiting/);
  });

  it("never marks a step done without its fact, even when details are missing", () => {
    const g = buildSetupGuide({ sourceConnections: 0, environments: 0, deployments: 0, approvers: 1 }, null);
    expect(g.steps.some((s) => s.done)).toBe(false);
  });
});

describe("starter environments", () => {
  it("offers only the missing ones, matching names case-insensitively", () => {
    expect(missingStarterEnvironments([]).map((e) => e.name)).toEqual(["Staging", "Production"]);
    expect(missingStarterEnvironments(["staging"]).map((e) => e.tier)).toEqual(["prod"]);
    expect(missingStarterEnvironments(["Staging", "PRODUCTION"])).toEqual([]);
  });
  it("explains refusals in plain words", () => {
    expect(environmentCreateError("forbidden_role")).toMatch(/owner or admin/);
    expect(environmentCreateError(undefined)).toMatch(/Nothing was changed/);
  });

  it("tells a company owner who is still alone to invite a second approver", () => {
    const facts = { sourceConnections: 1, environments: 2, deployments: 1, approvers: 1, soloOwner: true, company: true };
    const details = { source: null, environments: [], lastDeploy: null, members: 1, approvers: 1 };
    const team = buildSetupGuide(facts, details).steps.find((s) => s.id === "team")!;
    expect(team.done).toBe(false);
    expect(team.summary).toMatch(/^Only you so far\..*Invite an approver/);
    expect(buildSetupGuide(facts, { ...details, pendingApprovers: 1 }).steps.find((s) => s.id === "team")!.summary).toMatch(/waiting to be accepted/);
  });
});

