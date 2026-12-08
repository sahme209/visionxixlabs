import { describe, expect, it } from "vitest";
import { copySource, variableMatrix, type MatrixEnvInput } from "@/lib/hosting/hostingVariableMatrix";

const env = (id: string, name: string, tier: string, over: Partial<MatrixEnvInput> = {}): MatrixEnvInput => ({ environmentId: id, environmentName: name, tier, variables: [], running: null, ...over });

describe("variableMatrix", () => {
  it("layers the environment, the app for all, the app for one, then secrets", () => {
    const m = variableMatrix({
      environments: [env("p", "Production", "prod", { variables: [{ key: "LOG_LEVEL", value: "warn" }, { key: "API_URL", value: "https://api" }] })],
      appVariables: { "*": { LOG_LEVEL: "info" }, p: { LOG_LEVEL: "error" } },
      secrets: [{ key: "API_URL", environmentIds: [""] }],
    });
    const log = m.rows.find((r) => r.key === "LOG_LEVEL")!.cells.p;
    expect(log).toEqual({ source: "app_env", value: "error", overrides: "app_all", next: null });
    const api = m.rows.find((r) => r.key === "API_URL")!.cells.p;
    expect(api).toEqual({ source: "secret", value: null, overrides: "environment", next: null });
  });

  it("puts what production is missing first and says so", () => {
    const m = variableMatrix({
      environments: [env("p", "Production", "prod"), env("s", "Staging", "stage", { variables: [{ key: "STRIPE_KEY", value: "x" }, { key: "A", value: "1" }] }), env("d", "Development", "dev", { variables: [{ key: "A", value: "1" }] })],
      appVariables: {},
      secrets: [],
    });
    expect(m.rows[0]).toMatchObject({ key: "A", missingIn: ["p"] });
    expect(m.rows.find((r) => r.key === "STRIPE_KEY")!.missingIn).toEqual(["p", "d"]);
    expect(m.notes[0]).toBe("Production doesn't have A and STRIPE_KEY, which Staging and Development have.");
    expect(m.notes[1]).toBe("Development doesn't have STRIPE_KEY, which Staging has.");
  });

  it("only counts a secret where it has a value", () => {
    const m = variableMatrix({ environments: [env("p", "Production", "prod"), env("s", "Staging", "stage")], appVariables: {}, secrets: [{ key: "DATABASE_URL", environmentIds: ["s"] }] });
    expect(m.rows[0]).toMatchObject({ key: "DATABASE_URL", missingIn: ["p"] });
  });

  it("marks what the next deploy adds, changes and removes compared with what runs", () => {
    const m = variableMatrix({
      environments: [env("p", "Production", "prod", { variables: [{ key: "A", value: "1" }, { key: "B", value: "new" }], running: [["B", "old"], ["C", "gone"]] })],
      appVariables: {},
      secrets: [],
    });
    const next = Object.fromEntries(m.rows.map((r) => [r.key, r.cells.p.next]));
    expect(next).toEqual({ A: "added", B: "changed", C: "removed" });
    expect(m.environments[0]).toMatchObject({ changesOnNextDeploy: 3, runningKnown: true });
    expect(m.notes).toContain("The next deploy to Production changes 3 variables compared with the version running now.");
  });

  it("doesn't claim changes when nothing runs or the running values aren't known", () => {
    const m = variableMatrix({ environments: [env("p", "Production", "prod", { variables: [{ key: "A", value: "1" }] })], appVariables: {}, secrets: [] });
    expect(m.rows[0].cells.p.next).toBeNull();
    expect(m.notes).toEqual([]);
  });

  it("splits gap sentences from pending changes so each can carry its own action", () => {
    const m = variableMatrix({
      environments: [env("p", "Production", "prod", { running: [["A", "0"]] }), env("s", "Staging", "stage", { variables: [{ key: "A", value: "1" }] })],
      appVariables: {}, secrets: [],
    });
    expect(m.gapNotes).toEqual(["Production doesn't have A, which Staging has."]);
    expect(m.pendingNotes).toEqual([{ environmentId: "p", count: 1, text: "The next deploy to Production changes 1 variable compared with the version running now." }]);
  });

  it("copies a missing value from the nearest environment, never a secret", () => {
    const m = variableMatrix({
      environments: [env("p", "Production", "prod", { variables: [{ key: "A", value: "prod" }, { key: "S", value: "plain" }] }), env("s", "Staging", "stage", { variables: [{ key: "A", value: "stage" }] }), env("d", "Development", "dev")],
      appVariables: {}, secrets: [{ key: "S", environmentIds: ["p"] }],
    });
    expect(copySource(m, "A", "d")).toEqual({ environmentId: "s", environmentName: "Staging", value: "stage" });
    expect(copySource(m, "S", "d")).toBeNull();
    expect(copySource(m, "A", "p")).toBeNull();
    expect(copySource(m, "MISSING", "d")).toBeNull();
  });
});
