import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const findFirst = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: { codeMergeQueueEntry: { findFirst: (...args: unknown[]) => findFirst(...args) } } }));

import { decideFreshness, freshnessFrom, freshnessLine, QUEUE_FRESHNESS, UNREADABLE_FRESHNESS, UP_TO_DATE_TAG, upToDateRuleOn, withUpToDateTag } from "../upToDateRule";
import { loadFreshnessEvidence } from "../upToDateEvidenceServer";
import { decideMergeCheck, type MergeCheckInput } from "../mergeCheck";
import { mergePlanFor, requirementsFor } from "../mergeRequirements";
import { createForgejoMergeCheckClient, evaluatePull } from "../forgejoMergeCheckClient";
import { isRuleTag } from "@/lib/releaseops/environmentTags";

const HEAD = "a".repeat(40);
const rule = { branchPattern: "main", environmentName: "Production", requireChangeTicket: false, requireTestsPassing: false, requiredCheckNames: [], requireUpToDate: true };

function input(overrides: Partial<MergeCheckInput> = {}): MergeCheckInput {
  return {
    targetBranch: "main", headSha: HEAD, authorLogin: "dana", title: "Fix", body: "", labels: [],
    reviews: [{ reviewerLogin: "lee", state: "APPROVED", commitId: HEAD, dismissed: false }],
    statuses: [], rules: [rule], ...overrides,
  };
}

describe("up to date rule tag", () => {
  it("switches on and off without touching other tags, and is a rule tag", () => {
    expect(upToDateRuleOn(["slo:99.9"])).toBe(false);
    const on = withUpToDateTag(["slo:99.9"], true);
    expect(on).toEqual(["slo:99.9", UP_TO_DATE_TAG]);
    expect(upToDateRuleOn(on)).toBe(true);
    expect(withUpToDateTag(on, true)).toEqual(on);
    expect(withUpToDateTag(on, false)).toEqual(["slo:99.9"]);
    expect(isRuleTag(UP_TO_DATE_TAG)).toBe(true);
  });
});

describe("freshness evidence", () => {
  it("reads the server's comparison and never calls a missing or odd answer up to date", () => {
    expect(freshnessFrom({ totalCommits: 0 })).toEqual({ complete: true, behind: 0 });
    expect(freshnessFrom({ totalCommits: 3 })).toEqual({ complete: true, behind: 3 });
    expect(freshnessFrom(null)).toEqual(UNREADABLE_FRESHNESS);
    expect(freshnessFrom({ totalCommits: -1 })).toEqual(UNREADABLE_FRESHNESS);
    expect(freshnessFrom({ totalCommits: 1.5 })).toEqual(UNREADABLE_FRESHNESS);
    expect(decideFreshness(null)).toBe("unverifiable");
    expect(decideFreshness(UNREADABLE_FRESHNESS)).toBe("unverifiable");
    expect(decideFreshness({ complete: true, behind: 2 })).toBe("behind");
    expect(decideFreshness({ complete: true, behind: 0 })).toBe("up_to_date");
    expect(decideFreshness(QUEUE_FRESHNESS)).toBe("up_to_date");
  });

  it("says where the branch stands in plain words", () => {
    expect(freshnessLine({ complete: true, behind: 1 }, "main")).toBe("1 commit behind main");
    expect(freshnessLine({ complete: true, behind: 4 }, "main")).toBe("4 commits behind main");
    expect(freshnessLine({ complete: true, behind: 0 }, "main")).toBe("Has every commit on main");
    expect(freshnessLine(QUEUE_FRESHNESS, "main")).toBe("The merge queue tests it on top of the latest main");
    expect(freshnessLine(UNREADABLE_FRESHNESS, "main")).toMatch(/couldn't compare/);
  });
});

describe("decideMergeCheck with the up to date rule", () => {
  it("waits while the branch is behind and names how far", () => {
    const verdict = decideMergeCheck(input({ freshness: { complete: true, behind: 3 } }));
    expect(verdict.state).toBe("pending");
    expect(verdict.reasons).toEqual(["branch_behind"]);
    expect(verdict.behindBy).toBe(3);
    expect(verdict.description).toContain("3 commit(s) behind main");
  });

  it("passes when up to date or in the merge queue, fails when it can't tell", () => {
    expect(decideMergeCheck(input({ freshness: { complete: true, behind: 0 } })).state).toBe("success");
    expect(decideMergeCheck(input({ freshness: QUEUE_FRESHNESS })).state).toBe("success");
    const unknown = decideMergeCheck(input({ freshness: UNREADABLE_FRESHNESS }));
    expect(unknown.state).toBe("failure");
    expect(unknown.reasons).toEqual(["freshness_unverifiable"]);
    expect(decideMergeCheck(input({})).reasons).toEqual(["freshness_unverifiable"]);
  });

  it("ignores freshness when no matching rule asks for it", () => {
    const off = decideMergeCheck(input({ rules: [{ ...rule, requireUpToDate: false }], freshness: { complete: true, behind: 9 } }));
    expect(off.state).toBe("success");
    const otherBranch = decideMergeCheck(input({ targetBranch: "develop", freshness: { complete: true, behind: 9 } }));
    expect(otherBranch.reasons).toEqual([]);
  });

  it("shows on the checklist and in the plan for a new pull request", () => {
    const behind = decideMergeCheck(input({ freshness: { complete: true, behind: 1 } }));
    const row = requirementsFor({ rules: [rule], verdict: behind, environments: ["Production"] }).find((item) => item.label === "Up to date");
    expect(row).toMatchObject({ state: "waiting" });
    expect(row?.detail).toMatch(/^1 commit behind/);
    const ok = decideMergeCheck(input({ freshness: { complete: true, behind: 0 } }));
    expect(requirementsFor({ rules: [rule], verdict: ok, environments: ["Production"] }).find((item) => item.label === "Up to date")?.state).toBe("ok");
    expect(mergePlanFor([rule], "main").upToDate).toBe(true);
    expect(mergePlanFor([{ ...rule, requireUpToDate: false }], "main").upToDate).toBe(false);
  });
});

describe("evaluatePull compares the branches only when a rule needs it", () => {
  const credential = { baseUrl: "https://code.example.com", token: "tok" };
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const fetchImpl = (async (url: URL | string) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/pulls/7/reviews")) return json([{ user: { login: "lee" }, state: "APPROVED", commit_id: HEAD, dismissed: false, stale: false }]);
    if (path.endsWith("/pulls/7/commits")) return json([{ sha: HEAD, author: { login: "dana" }, committer: { login: "dana" }, commit: { author: { email: "d@a.test" }, committer: { email: "d@a.test" } } }]);
    if (path.endsWith(`/commits/${HEAD}/status`)) return json({ state: "success", statuses: [] });
    return new Response(null, { status: 404 });
  }) as unknown as typeof fetch;
  const pull = { number: 7, title: "Fix", body: "", htmlUrl: "", authorLogin: "dana", authorEmail: "d@a.test", open: true, headSha: HEAD, targetBranch: "main", labels: [] as string[] };

  it("uses the reader, never passes without one, and doesn't read when the rule is off", async () => {
    const client = createForgejoMergeCheckClient(credential, { owner: "acme", name: "api" }, { fetchImpl });
    const reader = vi.fn(async () => ({ complete: true, behind: 2 }));
    const read = await evaluatePull(client, pull, [rule], { freshness: reader });
    expect(reader).toHaveBeenCalledOnce();
    expect(read.verdict.reasons).toEqual(["branch_behind"]);
    expect(read.freshness).toEqual({ complete: true, behind: 2 });

    const failing = await evaluatePull(client, pull, [rule], { freshness: async () => { throw new Error("down"); } });
    expect(failing.verdict.reasons).toEqual(["freshness_unverifiable"]);
    expect((await evaluatePull(client, pull, [rule], {})).verdict.reasons).toEqual(["freshness_unverifiable"]);

    const unused = vi.fn(async () => ({ complete: true, behind: 2 }));
    const off = await evaluatePull(client, pull, [{ ...rule, requireUpToDate: false }], { freshness: unused });
    expect(unused).not.toHaveBeenCalled();
    expect(off.freshness).toBeNull();
    expect(off.verdict.state).toBe("success");
  });
});

describe("loadFreshnessEvidence", () => {
  const target = { number: 7, headSha: HEAD, targetBranch: "main" };
  beforeEach(() => findFirst.mockReset());

  it("counts a pull request in the merge queue on this head as up to date, without comparing", async () => {
    findFirst.mockResolvedValue({ id: "mq_1" });
    const compare = vi.fn();
    expect(await loadFreshnessEvidence("org", { compare }, "repo", target)).toEqual(QUEUE_FRESHNESS);
    expect(compare).not.toHaveBeenCalled();
    const where = findFirst.mock.calls[0]![0].where;
    expect(where).toMatchObject({ organizationId: "org", repositoryId: "repo", number: 7, headSha: HEAD, baseRef: "main" });
    expect(where.OR).toEqual([{ state: { in: ["queued", "testing", "passed"] } }, { state: "waiting", reason: "via_queue" }]);
  });

  it("counts a pull request being added to the queue as up to date", async () => {
    const compare = vi.fn();
    expect(await loadFreshnessEvidence("org", { compare }, "repo", target, { joiningQueue: true })).toEqual(QUEUE_FRESHNESS);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it("otherwise asks the server which target commits the head lacks", async () => {
    findFirst.mockResolvedValue(null);
    const compare = vi.fn(async () => ({ totalCommits: 2, commits: [] }));
    expect(await loadFreshnessEvidence("org", { compare }, "repo", target)).toEqual({ complete: true, behind: 2 });
    expect(compare).toHaveBeenCalledWith(HEAD, "main");
  });

  it("falls back to comparing when the queue can't be read, and is unreadable when the server fails", async () => {
    findFirst.mockRejectedValue(new Error("db down"));
    expect(await loadFreshnessEvidence("org", { compare: async () => ({ totalCommits: 0, commits: [] }) }, "repo", target)).toEqual({ complete: true, behind: 0 });
    findFirst.mockResolvedValue(null);
    expect(await loadFreshnessEvidence("org", { compare: async () => { throw new Error("500"); } }, "repo", target)).toEqual(UNREADABLE_FRESHNESS);
    expect(await loadFreshnessEvidence("org", { compare: async () => null }, "repo", target)).toEqual(UNREADABLE_FRESHNESS);
  });
});
