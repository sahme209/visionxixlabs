import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FIRST_DEPLOY_STEP_MINUTES, firstDeploySteps, nextFirstDeployStep, showFirstDeploySteps, STARTING_POINTS } from "../firstDeploySteps";

describe("first deployment steps", () => {
  it("starts with nothing done and links every step to its part of the setup guide", () => {
    const steps = firstDeploySteps({ sourceConnections: 0, environments: 0, deployments: 0, approvers: 1 });
    expect(steps.map((s) => [s.id, s.done])).toEqual([["connect", false], ["environments", false], ["deploy", false], ["team", false]]);
    expect(steps.map((s) => s.href)).toEqual(["/control/setup#connect", "/control/setup#environments", "/control/setup#deploy", "/control/setup#team"]);
    expect(showFirstDeploySteps(steps)).toBe(true);
  });
  it("marks each step done only from its record, and hides when all are done", () => {
    const some = firstDeploySteps({ sourceConnections: 1, environments: 2, deployments: 0, approvers: 1 });
    expect(some.filter((s) => s.done).map((s) => s.id)).toEqual(["connect", "environments"]);
    const all = firstDeploySteps({ sourceConnections: 1, environments: 2, deployments: 3, approvers: 2 });
    expect(showFirstDeploySteps(all)).toBe(false);
  });
  it("counts the approver step as done for a one-person workspace, where the owner self-approves", () => {
    const solo = firstDeploySteps({ sourceConnections: 1, environments: 2, deployments: 1, approvers: 1, soloOwner: true });
    const team = solo.find((s) => s.id === "team")!;
    expect(team).toMatchObject({ title: "Approve your own deploys", done: true });
    expect(showFirstDeploySteps(solo)).toBe(false);
    // A team of two where only one can approve still needs a second approver.
    expect(firstDeploySteps({ sourceConnections: 1, environments: 2, deployments: 1, approvers: 1, soloOwner: false }).find((s) => s.id === "team")).toMatchObject({ title: "Add an approver", done: false });
  });
  it("is done once someone other than the person looking can approve Production", () => {
    const base = { sourceConnections: 1, environments: 2, deployments: 1 };
    // The viewer is one of two approvers: one other, done.
    expect(firstDeploySteps({ ...base, approvers: 2, otherApprovers: 1 }).find((s) => s.id === "team")!.done).toBe(true);
    // The viewer is the group's only member: nobody else can approve.
    expect(firstDeploySteps({ ...base, approvers: 1, otherApprovers: 0 }).find((s) => s.id === "team")!.done).toBe(false);
    // The viewer is not an approver (an operator deploying): one approver is someone else.
    expect(firstDeploySteps({ ...base, approvers: 1, otherApprovers: 1 }).find((s) => s.id === "team")!.done).toBe(true);
    expect(firstDeploySteps({ ...base, approvers: 1 }).find((s) => s.id === "team")!.detail).toMatch(/who can approve but not deploy or change settings/);
  });

  it("keeps Add an approver open in a company workspace until a second owner or admin exists", () => {
    const company = firstDeploySteps({ sourceConnections: 1, environments: 2, deployments: 1, approvers: 1, soloOwner: true, company: true });
    expect(company.find((s) => s.id === "team")).toMatchObject({ title: "Add an approver", done: false });
    expect(showFirstDeploySteps(company)).toBe(true);
    expect(firstDeploySteps({ sourceConnections: 1, environments: 2, deployments: 1, approvers: 2, company: true }).find((s) => s.id === "team")).toMatchObject({ done: true });
  });
});

describe("next step", () => {
  it("is the first open step in order, and null once all are done", () => {
    expect(nextFirstDeployStep(firstDeploySteps({ sourceConnections: 0, environments: 0, deployments: 0, approvers: 1 }))?.id).toBe("connect");
    // Steps done out of order still point at the earliest open one.
    expect(nextFirstDeployStep(firstDeploySteps({ sourceConnections: 0, environments: 2, deployments: 0, approvers: 2 }))?.id).toBe("connect");
    expect(nextFirstDeployStep(firstDeploySteps({ sourceConnections: 1, environments: 2, deployments: 0, approvers: 1 }))?.id).toBe("deploy");
    expect(nextFirstDeployStep(firstDeploySteps({ sourceConnections: 1, environments: 2, deployments: 3, approvers: 2 }))).toBeNull();
  });
  it("has a time for every step", () => {
    for (const s of firstDeploySteps({ sourceConnections: 0, environments: 0, deployments: 0, approvers: 1 })) expect(FIRST_DEPLOY_STEP_MINUTES[s.id]).toBeGreaterThan(0);
  });
});

describe("starting points", () => {
  it("offers the three change-safety starting points, each linking to a real guide section", () => {
    expect(STARTING_POINTS.map((p) => p.id)).toEqual(["agent", "approve", "watch"]);
    for (const p of STARTING_POINTS) {
      const [path, anchor] = p.href.split("#");
      const page = readFileSync(`app${path}/page.tsx`, "utf8");
      expect(page).toMatch(new RegExp(`id="${anchor}"`));
    }
  });
});
