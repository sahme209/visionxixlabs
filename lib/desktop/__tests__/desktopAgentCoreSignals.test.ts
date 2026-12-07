import { describe, expect, it } from "vitest";
import { agentCoreAbilities } from "../../../desktop/src/lib/agentCoreSignals";

describe("agentCoreAbilities", () => {
  it("lights nothing for an empty or unrelated draft", () => {
    expect(agentCoreAbilities("")).toEqual([]);
    expect(agentCoreAbilities("hello there")).toEqual([]);
  });
  it("lights tools for build and ship words", () => {
    expect(agentCoreAbilities("Add a health check and ship it to dev")).toEqual(["tools"]);
  });
  it("lights watching for schedules and watches", () => {
    expect(agentCoreAbilities("tell me every morning if it fails")).toContain("watching");
    expect(agentCoreAbilities("Watch production")).toContain("watching");
  });
  it("lights several abilities at once, in a stable order", () => {
    expect(agentCoreAbilities("Review all repos, open a Jira ticket and deploy daily")).toEqual(["tools", "connectors", "helpers", "watching"]);
  });
  it("matches whole words only", () => {
    expect(agentCoreAbilities("the prefix is shipment-ready")).toEqual([]);
  });
});
