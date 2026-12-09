import { describe, expect, it } from "vitest";
import { buildStacks, restackPlan, restackSentence, stackOf, type StackPull } from "../pullStacks";

const pr = (number: number, headRef: string, baseRef: string, over: Partial<StackPull> = {}): StackPull => ({
  number, title: `PR ${number}`, headRef, baseRef, headSha: String(number).repeat(40).slice(0, 40), draft: false, headRepo: "acme/api", ...over,
});

describe("buildStacks", () => {
  it("finds a chain bottom first, with depth and parent", () => {
    const stacks = buildStacks([pr(3, "c", "b"), pr(1, "a", "main"), pr(2, "b", "a"), pr(9, "solo", "main")], "acme/api");
    expect(stacks).toHaveLength(1);
    expect(stacks[0].id).toBe(1);
    expect(stacks[0].landsOn).toBe("main");
    expect(stacks[0].entries.map((e) => [e.number, e.depth, e.parent])).toEqual([[1, 0, null], [2, 1, 1], [3, 2, 2]]);
  });

  it("keeps branches of a stack under their parent", () => {
    const [stack] = buildStacks([pr(1, "a", "main"), pr(2, "b", "a"), pr(4, "d", "a"), pr(3, "c", "b")], "acme/api");
    expect(stack.entries.map((e) => e.number)).toEqual([1, 2, 3, 4]);
    expect(stackOf([stack], 4)?.id).toBe(1);
    expect(stackOf([stack], 99)).toBeNull();
  });

  it("doesn't stack on a branch two pull requests come from, or on a fork's branch", () => {
    expect(buildStacks([pr(1, "a", "main"), pr(5, "a", "dev"), pr(2, "b", "a")], "acme/api")).toEqual([]);
    expect(buildStacks([pr(1, "a", "main", { headRepo: "eve/api" }), pr(2, "b", "a")], "acme/api")).toEqual([]);
  });

  it("ignores a loop with no bottom", () => {
    expect(buildStacks([pr(1, "a", "b"), pr(2, "b", "a")], "acme/api")).toEqual([]);
  });

  it("returns larger stacks first", () => {
    const stacks = buildStacks([pr(1, "a", "main"), pr(2, "b", "a"), pr(5, "x", "main"), pr(6, "y", "x"), pr(7, "z", "y")], "acme/api");
    expect(stacks.map((s) => s.id)).toEqual([5, 1]);
  });
});

describe("restackPlan", () => {
  it("moves the pull requests directly above onto the merged one's target", () => {
    const open = [pr(2, "b", "a"), pr(3, "c", "b"), pr(4, "d", "a"), pr(6, "f", "a", { headRepo: "eve/api" })];
    expect(restackPlan({ headRef: "a", baseRef: "main", headRepo: "acme/api" }, open, "acme/api")).toEqual([{ number: 2, to: "main" }, { number: 4, to: "main" }]);
  });

  it("does nothing for a fork's pull request or one merged into its own branch", () => {
    const open = [pr(2, "b", "a")];
    expect(restackPlan({ headRef: "a", baseRef: "main", headRepo: "eve/api" }, open, "acme/api")).toEqual([]);
    expect(restackPlan({ headRef: "a", baseRef: "a", headRepo: null }, open, "acme/api")).toEqual([]);
  });
});

describe("restackSentence", () => {
  it("says what moved, what conflicts and what couldn't move", () => {
    expect(restackSentence(1, "main", [])).toBe("");
    expect(restackSentence(1, "main", [{ number: 2, ok: true, updatedSha: null }])).toBe("#2 was stacked on #1 and now targets main, brought up to date.");
    expect(restackSentence(1, "main", [
      { number: 2, ok: true, updatedSha: null }, { number: 4, ok: true, updatedSha: null },
      { number: 5, ok: false, error: "has_conflicts" }, { number: 6, ok: false, error: "retarget_failed" },
    ])).toBe("#2 and #4 were stacked on #1 and now target main, brought up to date. #5 now targets main but conflicts with it: update that branch by hand. V19 couldn't move #6 onto main; it still targets the merged branch, which was kept.");
  });

  it("says when a branch was moved but left for its author to sign", () => {
    expect(restackSentence(1, "main", [{ number: 3, ok: false, error: "needs_signed_update" }])).toBe("#3 now targets main, which requires signed commits the server wouldn't sign here, so V19 left its branch as it was: rebase and push signed commits.");
  });
});
