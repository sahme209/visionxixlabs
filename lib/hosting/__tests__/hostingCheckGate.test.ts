import { describe, expect, it } from "vitest";
import { CHECK_WAIT_LIMIT_MS, NO_CHECKS_GRACE_MS, checkGateVerdict, checkItems, isOwnCheck } from "../hostingCheckGate";

const SHA = "abcdef1234567890abcdef1234567890abcdef12";
const run = (name: string, status: string, conclusion: string | null = null) => ({ name, status, conclusion });

describe("checkItems", () => {
  it("joins check runs and statuses, leaving out V19's own", () => {
    const items = checkItems({
      checks: [run("Typecheck", "completed", "success"), run("Tests", "in_progress"), run("v19/tests", "completed", "failure")],
      statuses: [{ context: "ci/circleci", state: "success" }, { context: "V19 Hosting / web (production)", state: "pending" }, { context: "v19/merge-check", state: "failure" }],
    });
    expect(items).toEqual([{ name: "Typecheck", state: "passed" }, { name: "Tests", state: "running" }, { name: "ci/circleci", state: "passed" }]);
  });
  it("counts neutral and skipped as passed, cancelled and timed out as failed, and a repeated name by its worst result", () => {
    const items = checkItems({ checks: [run("lint", "completed", "skipped"), run("e2e", "completed", "cancelled"), run("matrix", "completed", "success"), run("matrix", "completed", "timed_out")], statuses: [{ context: "deploy/check", state: "error" }] });
    expect(items.find((i) => i.name === "lint")?.state).toBe("passed");
    expect(items.find((i) => i.name === "e2e")?.state).toBe("failed");
    expect(items.find((i) => i.name === "matrix")?.state).toBe("failed");
    expect(items.find((i) => i.name === "deploy/check")?.state).toBe("failed");
  });
  it("knows V19's own contexts", () => {
    expect(isOwnCheck("v19/merge-check")).toBe(true);
    expect(isOwnCheck("V19 Hosting / api (preview)")).toBe(true);
    expect(isOwnCheck("Build v19/thing")).toBe(false);
  });
});

describe("checkGateVerdict", () => {
  it("holds and names the failed checks, even while others still run", () => {
    const v = checkGateVerdict([{ name: "Tests", state: "failed" }, { name: "Build", state: "running" }], SHA, 1000);
    expect(v).toMatchObject({ kind: "hold", failed: ["Tests"] });
    expect(v.note).toBe("Not deployed: Tests failed on abcdef1");
  });
  it("lists at most three failed checks by name", () => {
    const v = checkGateVerdict(["a", "b", "c", "d", "e"].map((name) => ({ name, state: "failed" as const })), SHA, 0);
    expect(v.note).toBe("Not deployed: a, b, c and 2 more failed on abcdef1");
  });
  it("waits with a count while checks run", () => {
    const v = checkGateVerdict([{ name: "a", state: "passed" }, { name: "b", state: "running" }, { name: "c", state: "running" }], SHA, 60_000);
    expect(v).toEqual({ kind: "wait", done: 1, total: 3, note: "Waiting for checks on abcdef1: 1 of 3 done" });
  });
  it("deploys when every check passed", () => {
    expect(checkGateVerdict([{ name: "a", state: "passed" }, { name: "b", state: "passed" }], SHA, 5)).toEqual({ kind: "deploy", checked: 2, note: "All 2 checks passed on abcdef1" });
    expect(checkGateVerdict([{ name: "a", state: "passed" }], SHA, 5).note).toBe("The one check passed on abcdef1");
  });
  it("waits for checks to appear, then deploys a commit with none and says so", () => {
    expect(checkGateVerdict([], SHA, NO_CHECKS_GRACE_MS - 1)).toMatchObject({ kind: "wait", note: "Waiting for checks to start on abcdef1" });
    expect(checkGateVerdict([], SHA, NO_CHECKS_GRACE_MS)).toEqual({ kind: "deploy", checked: 0, note: "GitHub reported no checks for abcdef1" });
  });
  it("gives up after the limit instead of deploying unchecked code", () => {
    const v = checkGateVerdict([{ name: "slow", state: "running" }, { name: "a", state: "passed" }], SHA, CHECK_WAIT_LIMIT_MS);
    expect(v).toEqual({ kind: "give_up", note: "Not deployed: slow still running on abcdef1 after 2 hours" });
  });
});
