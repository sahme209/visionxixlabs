import { expect, it } from "vitest";
import { AGENT_PROFILES, profileToolNames, resolveAgentProfile } from "../agentProfiles";
import { TOOL_REGISTRY } from "../tools";
it("uses registered tools only and preserves general/omitted behavior", () => {
  const registered = TOOL_REGISTRY.map(tool => tool.name);
  expect(resolveAgentProfile()).toEqual(resolveAgentProfile("general"));
  expect(profileToolNames(resolveAgentProfile()!, registered)).toEqual(registered);
  for (const profile of AGENT_PROFILES) {
    for (const tool of profile.allowedTools ?? []) expect(registered).toContain(tool);
    expect(profileToolNames(profile, [])).toEqual([]);
  }
});
it("keeps every review profile capability read-only", () => {
  for (const name of resolveAgentProfile("code_review")!.allowedTools!) expect(TOOL_REGISTRY.find(tool => tool.name === name)?.riskLevel).toBe("low");
});
it.each([null, 1, {}, "constructor", "__proto__", "unknown"])("refuses non-catalog profile %j", value => {
  expect(resolveAgentProfile(value)).toBeNull();
});

it("offers pull request and history reads wherever repository file reads are allowed, and nowhere else", () => {
  const general = resolveAgentProfile()!;
  expect(profileToolNames(general, ["read_github_file", "list_environments"])).toEqual(["read_github_file", "list_environments", "read_github_pull_request", "read_github_history"]);
  expect(profileToolNames(general, ["list_environments"])).toEqual(["list_environments"]);
  expect(profileToolNames(general, ["read_github_file", "read_github_history"])).toEqual(["read_github_file", "read_github_history", "read_github_pull_request"]);
  expect(profileToolNames(resolveAgentProfile("automation")!, ["read_github_file"])).toEqual([]);
  expect(profileToolNames(resolveAgentProfile("code_review")!, ["read_github_file"])).toContain("read_github_pull_request");
});
