import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { parseScopeInput, scopeAllows, scopeRefusal, scopeSentence, staleScopeIds } from "../environmentScope";
import { createEnvironmentScopeReader, type EnvironmentScopeRepo } from "../environmentScopeServer";

describe("environment scope rules", () => {
  it("accepts only this workspace's environments, deduplicated in workspace order", () => {
    expect(parseScopeInput(["b", "a", "a"], ["a", "b", "c"])).toEqual({ ok: true, environmentIds: ["a", "b"] });
    expect(parseScopeInput([], ["a"])).toEqual({ ok: true, environmentIds: [] });
    expect(parseScopeInput(["x"], ["a"]).ok).toBe(false);
    expect(parseScopeInput("a", ["a"]).ok).toBe(false);
    expect(parseScopeInput(Array.from({ length: 51 }, (_, i) => `e${i}`), Array.from({ length: 60 }, (_, i) => `e${i}`)).ok).toBe(false);
  });
  it("never treats an unreadable scope as every environment", () => {
    expect(scopeAllows({ environmentIds: null }, "prod")).toBe("yes");
    expect(scopeAllows({ environmentIds: ["stg"] }, "prod")).toBe("no");
    expect(scopeAllows("unavailable", "prod")).toBe("unknown");
    expect(scopeRefusal({ environmentIds: ["stg"] }, "stg")).toBeNull();
    expect(scopeRefusal({ environmentIds: ["stg"] }, "prod")).toMatchObject({ status: 403, error: "environment_outside_role" });
    expect(scopeRefusal("unavailable", "stg")).toMatchObject({ status: 503, error: "role_scope_unavailable" });
  });
  it("describes a scope by name", () => {
    const names = { a: "Dev", b: "Staging", c: "QA", d: "Perf" };
    expect(scopeSentence(null, names)).toBe("Every environment");
    expect(scopeSentence(["b"], names)).toBe("Only Staging");
    expect(scopeSentence(["a", "b", "c", "d"], names)).toBe("Only Dev, Staging, QA and 1 more");
    expect(scopeSentence(["gone"], names)).toBe("No environments (the ones it named were removed)");
    expect(staleScopeIds(["a", "gone"], ["a"])).toEqual(["gone"]);
  });
});

describe("reading a member's scope", () => {
  const repo = (membership: unknown, scope: unknown): EnvironmentScopeRepo => ({
    orgMembership: { findUnique: async () => membership as never },
    workspaceCustomRoleScope: { findUnique: async () => { if (scope instanceof Error) throw scope; return scope as never; } },
  });
  it("limits only members whose custom role names environments", async () => {
    expect(await createEnvironmentScopeReader(repo({ role: "operator", customRoleId: "r1" }, { organizationId: "o", environmentIds: ["stg"] }))("o", "u")).toEqual({ environmentIds: ["stg"] });
    expect(await createEnvironmentScopeReader(repo({ role: "operator", customRoleId: null }, null))("o", "u")).toEqual({ environmentIds: null });
    expect(await createEnvironmentScopeReader(repo({ role: "admin", customRoleId: "r1" }, { organizationId: "o", environmentIds: ["stg"] }))("o", "u")).toEqual({ environmentIds: null });
    expect(await createEnvironmentScopeReader(repo({ role: "operator", customRoleId: "r1" }, { organizationId: "other", environmentIds: ["stg"] }))("o", "u")).toEqual({ environmentIds: null });
    expect(await createEnvironmentScopeReader(repo({ role: "operator", customRoleId: "r1" }, { organizationId: "o", environmentIds: [] }))("o", "u")).toEqual({ environmentIds: null });
  });
  it("refuses on a failed read, but a missing table means no limit yet", async () => {
    expect(await createEnvironmentScopeReader(repo({ role: "operator", customRoleId: "r1" }, new Error("down")))("o", "u")).toBe("unavailable");
    expect(await createEnvironmentScopeReader(repo({ role: "operator", customRoleId: "r1" }, Object.assign(new Error("missing"), { code: "P2021" })))("o", "u")).toEqual({ environmentIds: null });
  });
});
