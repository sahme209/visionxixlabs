import { describe, expect, it } from "vitest";
import {
  CHECK_TIMEOUT_MS,
  checksOutcome,
  MAX_TESTING,
  NO_CHECKS_GRACE_MS,
  planQueue,
  queueBranchName,
  queueLine,
  queuePlace,
  type EntryFacts,
  type QueueEntry,
} from "../mergeQueue";
import { protectionRuleMatches } from "../forgejoCodeClient";

const T0 = new Date("2026-12-09T10:00:00Z");
const sha = (n: number) => String(n).repeat(40).slice(0, 40);
const entry = (number: number, over: Partial<QueueEntry> = {}): QueueEntry => ({
  id: `e${number}`, number, headSha: sha(number), state: "queued", testBranch: null, testSha: null, testedOnEntryId: null, testStartedAt: null,
  enqueuedAt: new Date(T0.getTime() + number * 1000), ...over,
});
const testing = (number: number, on: number | null): QueueEntry => entry(number, { state: "testing", testBranch: queueBranchName("main", number), testSha: sha(number + 50), testedOnEntryId: on === null ? null : `e${on}`, testStartedAt: T0 });
const open = (e: QueueEntry, checks?: EntryFacts["checks"]): [string, EntryFacts] => [e.id, { pull: { state: "open", headSha: e.headSha }, ...(checks ? { checks } : {}) }];
const running = { kind: "running" as const, waitingFor: ["ci/test"] };
const passed = { kind: "passed" as const, contexts: ["ci/test"] };

describe("checksOutcome", () => {
  const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

  it("waits for every required check, ignoring others and V19's own merge check", () => {
    const statuses = [{ context: "ci/test", state: "success" }, { context: "lint", state: "failure" }, { context: "v19/merge-check", state: "failure" }];
    expect(checksOutcome(statuses, ["ci/test", "v19/merge-check"], T0, at(1))).toEqual({ kind: "passed", contexts: ["ci/test"] });
    expect(checksOutcome([{ context: "ci/test", state: "pending" }], ["ci/test", "ci/build"], T0, at(1))).toEqual({ kind: "running", waitingFor: ["ci/build", "ci/test"] });
  });

  it("reads only the newest status of each check (statuses come newest first)", () => {
    const statuses = [{ context: "ci/test", state: "success" }, { context: "ci/test", state: "failure" }];
    expect(checksOutcome(statuses, ["ci/test"], T0, at(1)).kind).toBe("passed");
  });

  it("fails on a failing or erroring required check, naming it", () => {
    expect(checksOutcome([{ context: "ci/test", state: "error" }], ["ci/test"], T0, at(1))).toEqual({ kind: "failed", contexts: ["ci/test"] });
  });

  it("without required checks, every check that reported must pass", () => {
    expect(checksOutcome([{ context: "a", state: "success" }, { context: "b", state: "pending" }], null, T0, at(1))).toEqual({ kind: "running", waitingFor: ["b"] });
    expect(checksOutcome([{ context: "a", state: "success" }], null, T0, at(1))).toEqual({ kind: "passed", contexts: ["a"] });
    expect(checksOutcome([{ context: "a", state: "failure" }], [], T0, at(1)).kind).toBe("failed");
  });

  it("passes without checks only after the grace period, and says so", () => {
    expect(checksOutcome([], null, T0, new Date(T0.getTime() + NO_CHECKS_GRACE_MS - 1))).toEqual({ kind: "running", waitingFor: [] });
    expect(checksOutcome([], null, T0, new Date(T0.getTime() + NO_CHECKS_GRACE_MS))).toEqual({ kind: "passed_without_checks" });
    // Required checks that never report are never "without checks": they time out.
    expect(checksOutcome([], ["ci/test"], T0, new Date(T0.getTime() + NO_CHECKS_GRACE_MS)).kind).toBe("running");
    expect(checksOutcome([], ["ci/test"], T0, new Date(T0.getTime() + CHECK_TIMEOUT_MS))).toEqual({ kind: "timed_out", waitingFor: ["ci/test"] });
  });
});

describe("planQueue", () => {
  it("starts the first test on the base branch", () => {
    const a = entry(1);
    expect(planQueue([a], new Map([open(a)]))).toEqual([{ kind: "start", id: "e1", onEntryId: null }]);
  });

  it("tests the next one on top of the one ahead (speculatively), one new test per tick", () => {
    const a = testing(1, null), b = entry(2), c = entry(3);
    expect(planQueue([a, b, c], new Map([open(a, running), open(b), open(c)]))).toEqual([{ kind: "start", id: "e2", onEntryId: "e1" }]);
  });

  it("merges only the first entry once its test passed; later passes wait their turn", () => {
    const a = testing(1, null), b = testing(2, 1);
    expect(planQueue([a, b], new Map([open(a, running), open(b, passed)]))).toEqual([{ kind: "mark_passed", id: "e2", withoutChecks: false }]);
    expect(planQueue([a, b], new Map([open(a, passed), open(b, running)]))).toEqual([{ kind: "mark_passed", id: "e1", withoutChecks: false }, { kind: "merge", id: "e1" }]);
    const done = entry(1, { state: "passed", testSha: sha(51) });
    expect(planQueue([done], new Map([open(done)]))).toEqual([{ kind: "merge", id: "e1" }]);
  });

  it("a failure takes the entry out and sends every test behind it back to waiting", () => {
    const a = testing(1, null), b = testing(2, 1), c = testing(3, 2);
    const actions = planQueue([a, b, c], new Map([open(a, { kind: "failed", contexts: ["ci/test"] }), open(b, passed), open(c, running)]));
    expect(actions).toEqual([
      { kind: "fail", id: "e1", reason: "checks_failed", contexts: ["ci/test"] },
      { kind: "requeue", id: "e2" },
      { kind: "requeue", id: "e3" },
      { kind: "start", id: "e2", onEntryId: null },
    ]);
  });

  it("a timeout names the checks that never finished", () => {
    const a = testing(1, null);
    expect(planQueue([a], new Map([open(a, { kind: "timed_out", waitingFor: ["ci/build"] })]))[0]).toEqual({ kind: "fail", id: "e1", reason: "checks_timed_out", contexts: ["ci/build"] });
  });

  it("takes out pull requests that were closed, merged elsewhere or pushed to, and rebuilds those behind", () => {
    const a = testing(1, null), b = testing(2, 1);
    const pushed = new Map<string, EntryFacts>([["e1", { pull: { state: "open", headSha: sha(9) } }], open(b, running)]);
    expect(planQueue([a, b], pushed).slice(0, 2)).toEqual([{ kind: "remove", id: "e1", reason: "new_commits" }, { kind: "requeue", id: "e2" }]);
    expect(planQueue([a], new Map([["e1", { pull: { state: "merged", headSha: a.headSha } }]]))).toEqual([{ kind: "remove", id: "e1", reason: "merged_elsewhere" }]);
    expect(planQueue([a], new Map([["e1", { pull: null }]]))).toEqual([{ kind: "remove", id: "e1", reason: "closed" }]);
  });

  it("never tests more than MAX_TESTING at once", () => {
    const tested = Array.from({ length: MAX_TESTING }, (_, i) => testing(i + 1, i === 0 ? null : i));
    const waiting = entry(MAX_TESTING + 1);
    const facts = new Map([...tested.map((e) => open(e, running)), open(waiting)]);
    expect(planQueue([...tested, waiting], facts)).toEqual([]);
  });

  it("ignores entries that already left the queue", () => {
    const gone = entry(1, { state: "merged" }), b = entry(2);
    expect(planQueue([gone, b], new Map([open(b)]))).toEqual([{ kind: "start", id: "e2", onEntryId: null }]);
  });
});

describe("queuePlace and queueLine", () => {
  it("counts the position within the same target branch only", () => {
    const rows = [{ ...testing(1, null), baseRef: "main" }, { ...entry(2), baseRef: "release" }, { ...entry(3), baseRef: "main" }];
    expect(queuePlace(rows, 3)).toEqual({ state: "queued", position: 2, total: 2, line: "Waiting: 2 of 2 in the queue." });
    expect(queuePlace(rows, 2)?.position).toBe(1);
    expect(queuePlace(rows, 7)).toBeNull();
  });

  it("says plainly what is happening", () => {
    expect(queueLine(testing(1, null), 1, 3)).toBe("Being tested on the latest base.");
    expect(queueLine(testing(2, 1), 2, 3)).toBe("Being tested together with the 1 ahead of it.");
    expect(queueLine(entry(1, { state: "passed" }), 2, 3)).toBe("Passed; merges after the 1 ahead of it.");
    expect(queueLine(entry(1), 1, 1)).toBe("Next to be tested.");
  });
});

describe("protectionRuleMatches", () => {
  it("matches exact names and globs like the server does", () => {
    expect(protectionRuleMatches("main", "main")).toBe(true);
    expect(protectionRuleMatches("main", "mainline")).toBe(false);
    expect(protectionRuleMatches("release/*", "release/1.2")).toBe(true);
    expect(protectionRuleMatches("release/*", "release/1/hotfix")).toBe(false);
    expect(protectionRuleMatches("release/**", "release/1/hotfix")).toBe(true);
    expect(protectionRuleMatches("", "main")).toBe(false);
  });
});
