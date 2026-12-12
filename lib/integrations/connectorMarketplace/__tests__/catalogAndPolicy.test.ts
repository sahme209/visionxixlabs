// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CONNECTOR_CATALOG, CONNECTOR_CATEGORIES, connectorForRemoteUrl, findConnector, searchConnectors } from "../catalog";
import { approvedAfterCheck, canManageConnectors, connectorPolicyKey, decideToolCall, defaultModeFor, readOnlyToolNames, toolRuleOf } from "../connectorPolicy";

describe("connector catalog", () => {
  it("has unique ids, known categories and honest labels", () => {
    const ids = CONNECTOR_CATALOG.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(CONNECTOR_CATALOG.length).toBeGreaterThanOrEqual(120);
    const cats = new Set(CONNECTOR_CATEGORIES.map((c) => c.id));
    for (const e of CONNECTOR_CATALOG) {
      expect(cats.has(e.category)).toBe(true);
      expect(e.summary.length).toBeGreaterThan(10);
      // "Tested" only for V19's own live-tested connections, or a hosted server V19's live check passed.
      if (e.status === "tested" && e.connection.kind !== "native") {
        expect(e.connection.kind).toBe("remote");
        expect(e.verified?.at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(e.verified?.how.length).toBeGreaterThan(20);
      }
      if (e.verified) expect(e.status).toBe("tested");
      // Code that runs on the user's computer is never presented as vendor-run.
      if (e.connection.kind === "local") expect(e.status).toBe("community");
    }
  });
  it("remote servers use https addresses copied from the registry, and via entries point at a real connector", () => {
    for (const e of CONNECTOR_CATALOG) {
      if (e.connection.kind === "remote") {
        const url = new URL(e.connection.url);
        expect(url.protocol).toBe("https:");
        expect(url.username + url.password).toBe("");
        expect(e.connection.registryName).toMatch(/^[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+$/);
      }
      if (e.connection.kind === "via") expect(findConnector(e.connection.via)?.connection.kind).toBe("remote");
    }
  });
  it("search finds the obvious service first", () => {
    expect(searchConnectors("jira ticket").slice(0, 2).map((e) => e.id)).toEqual(expect.arrayContaining(["atlassian", "jira"]));
    expect(searchConnectors("gmail").map((e) => e.id)).toContain("gmail");
    expect(searchConnectors("sentry errors")[0].name.toLowerCase()).toContain("sentry");
    expect(searchConnectors("", { category: "design" }).every((e) => e.category === "design")).toBe(true);
    expect(searchConnectors("zzzz-nothing")).toEqual([]);
    expect(connectorForRemoteUrl("https://mcp.linear.app/mcp")?.id).toBe("linear");
  });
});

describe("connector policy", () => {
  it("marketplace and custom servers default to reads only; older cockpit servers keep per-tool approval", () => {
    expect(defaultModeFor({ catalogId: "linear", registryName: "catalog/linear" })).toBe("reads");
    expect(defaultModeFor({ catalogId: null, registryName: "custom/mcp.example.com/mcp" })).toBe("reads");
    expect(defaultModeFor({ catalogId: null, registryName: "com.microsoft/microsoft-learn-mcp" })).toBe("allowed");
    expect(connectorPolicyKey({ catalogId: null, registryName: "custom/x" })).toBe("mcp:custom/x");
  });
  it("reads are detected from annotations, else from the tool name", () => {
    expect(readOnlyToolNames([{ name: "delete_page", annotations: { readOnlyHint: true } }, { name: "get_page", annotations: { readOnlyHint: false } }])).toEqual(["delete_page"]);
    expect(readOnlyToolNames([{ name: "list_issues" }, { name: "searchDocs" }, { name: "create_issue" }, { name: "getaway" }])).toEqual(["list_issues", "searchDocs"]);
  });
  it("decides run / needs approval / blocked", () => {
    const ro = ["list_issues"];
    expect(decideToolCall({ mode: "allowed", tool: "create_issue", readOnlyTools: ro })).toBe("run");
    expect(decideToolCall({ mode: "reads", tool: "list_issues", readOnlyTools: ro })).toBe("run");
    expect(decideToolCall({ mode: "reads", tool: "create_issue", readOnlyTools: ro })).toBe("needs_approval");
    expect(decideToolCall({ mode: "ask", tool: "list_issues", readOnlyTools: ro })).toBe("needs_approval");
    expect(decideToolCall({ mode: "blocked", tool: "list_issues", readOnlyTools: ro })).toBe("blocked");
    expect(canManageConnectors("admin")).toBe(true);
    expect(canManageConnectors("operator")).toBe(false);
  });
  it("a tool set to Ask waits for a person in every mode but Blocked", () => {
    const ro = ["list_issues"], ask = ["list_issues"];
    expect(decideToolCall({ mode: "allowed", tool: "list_issues", readOnlyTools: ro, askTools: ask })).toBe("needs_approval");
    expect(decideToolCall({ mode: "reads", tool: "list_issues", readOnlyTools: ro, askTools: ask })).toBe("needs_approval");
    expect(decideToolCall({ mode: "blocked", tool: "list_issues", readOnlyTools: ro, askTools: ask })).toBe("blocked");
    expect(decideToolCall({ mode: "allowed", tool: "create_issue", readOnlyTools: ro, askTools: ask })).toBe("run");
    expect(toolRuleOf({ allowedTools: ["a", "b"], askTools: ["b"] }, "a")).toBe("on");
    expect(toolRuleOf({ allowedTools: ["a", "b"], askTools: ["b"] }, "b")).toBe("ask");
    expect(toolRuleOf({ allowedTools: ["a"], askTools: [] }, "c")).toBe("off");
    expect(approvedAfterCheck(null, ["a", "b"])).toEqual(["a", "b"]);
    expect(approvedAfterCheck({ toolNames: ["a", "b"], allowedTools: ["a"] }, ["a", "b", "c"])).toEqual(["a", "c"]);
  });
});
