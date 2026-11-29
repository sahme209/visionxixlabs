import { describe, expect, it } from "vitest";
import { firstDeploySteps, showFirstDeploySteps } from "../firstDeploySteps";

describe("first deployment steps", () => {
  it("starts with nothing done and points to the importer for environments", () => {
    const steps = firstDeploySteps({ activeIntegrations: 0, environments: 0, deployments: 0, members: 1 });
    expect(steps.map((s) => [s.id, s.done])).toEqual([["connect", false], ["environments", false], ["deploy", false], ["team", false]]);
    expect(steps[1].href).toBe("/control/import");
    expect(showFirstDeploySteps(steps)).toBe(true);
  });
  it("marks each step done only from its record, and hides when all are done", () => {
    const some = firstDeploySteps({ activeIntegrations: 1, environments: 2, deployments: 0, members: 1 });
    expect(some.filter((s) => s.done).map((s) => s.id)).toEqual(["connect", "environments"]);
    const all = firstDeploySteps({ activeIntegrations: 1, environments: 2, deployments: 3, members: 2 });
    expect(showFirstDeploySteps(all)).toBe(false);
  });
});
