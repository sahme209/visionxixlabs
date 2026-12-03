import { describe, expect, it, vi } from "vitest";
import { checkFeedTrigger, describeFeedTriggerOutcome, feedTriggerIdempotencyKey, gitTagCandidates, newestMatching, runFeedTriggers, tagMatches, validateFeedTrigger, type FeedRunDeps, type FeedTriggerRow } from "../feedDeployTriggers";

const d = (n: string) => `sha256:${n.repeat(64).slice(0, 64)}`;
const SHA_A = "a".repeat(40), SHA_B = "b".repeat(40);
const versions = [
  { tags: ["1.3.0-rc1"], digest: d("3"), pushedAt: "2026-12-03T10:00:00Z" },
  { tags: ["v1.2.0", "latest"], digest: d("2"), pushedAt: "2026-12-02T10:00:00Z" },
  { tags: ["v1.1.0"], digest: d("1"), pushedAt: "2026-12-01T10:00:00Z" },
];
const row = (over: Partial<FeedTriggerRow> = {}): FeedTriggerRow => ({ id: "t1", organizationId: "org1", feedId: "f1", tagPattern: "v*", repositoryFullName: "acme/api", environmentId: "env1", apiKeyId: "k1", lastDigest: d("1"), ...over });

describe("tag patterns", () => {
  it("matches * as any run of characters and nothing else as special", () => {
    expect(tagMatches("v*", "v1.2.0")).toBe(true);
    expect(tagMatches("v*", "1.2.0")).toBe(false);
    expect(tagMatches("1.*", "1.2.0")).toBe(true);
    expect(tagMatches("1.*", "1x2")).toBe(false); // the dot is literal
    expect(tagMatches("*", "latest")).toBe(true);
    expect(tagMatches("release-*-prod", "release-42-prod")).toBe(true);
  });
  it("refuses unsafe patterns and explains them", () => {
    expect(tagMatches("v(.*)", "v1")).toBe(false);
    expect(tagMatches("**", "v1")).toBe(false);
    expect(validateFeedTrigger({ tagPattern: "v*" })).toEqual([]);
    expect(validateFeedTrigger({ tagPattern: "v[0-9]" })[0]).toMatch(/tag pattern/);
  });
  it("picks the newest version with a matching tag and its git tag names", () => {
    expect(newestMatching(versions, "v*")).toEqual({ digest: d("2"), tag: "v1.2.0" });
    expect(newestMatching(versions, "*")).toEqual({ digest: d("3"), tag: "1.3.0-rc1" });
    expect(newestMatching(versions, "2.*")).toBeNull();
    expect(gitTagCandidates("1.2.0")).toEqual(["1.2.0", "v1.2.0"]);
    expect(gitTagCandidates("v1.2.0")).toEqual(["v1.2.0"]);
    expect(feedTriggerIdempotencyKey("t1", d("2"))).toBe(`feed-trigger:t1:${d("2")}`);
  });
});

describe("checkFeedTrigger", () => {
  const deps = () => ({
    builtFrom: vi.fn(async () => SHA_A as string | null),
    gitTagCommit: vi.fn(async () => ({ tag: "v1.2.0", commitSha: SHA_A }) as { tag: string; commitSha: string } | null | "unavailable"),
    deploy: vi.fn(async () => ({ outcome: "dispatched", executionId: "e1", commitSha: SHA_A })),
  });

  it("deploys a new CI-built version by its matching git tag, once per digest", async () => {
    const x = deps();
    const r = await checkFeedTrigger(row(), versions, x);
    expect(r).toEqual({ outcome: "dispatched", digest: d("2"), tag: "v1.2.0", commitSha: SHA_A, executionId: "e1", attempted: true });
    expect(x.gitTagCommit).toHaveBeenCalledWith("org1", "acme/api", ["v1.2.0"]);
    expect(x.deploy).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }), "v1.2.0", `feed-trigger:t1:${d("2")}`);
  });

  it("records a baseline on the first check and never deploys what is already there", async () => {
    const x = deps();
    expect(await checkFeedTrigger(row({ lastDigest: null }), versions, x)).toEqual({ outcome: "baseline", digest: d("2"), tag: "v1.2.0", attempted: false });
    expect(await checkFeedTrigger(row({ lastDigest: d("2") }), versions, x)).toEqual({ outcome: "up_to_date", attempted: false });
    expect(x.deploy).not.toHaveBeenCalled();
  });

  it("refuses images CI didn't report and tags that point elsewhere, without consuming the digest", async () => {
    const x = deps();
    x.builtFrom.mockResolvedValueOnce(null);
    expect(await checkFeedTrigger(row(), versions, x)).toMatchObject({ outcome: "not_built_by_ci", attempted: false });
    x.gitTagCommit.mockResolvedValueOnce({ tag: "v1.2.0", commitSha: SHA_B });
    const mismatch = await checkFeedTrigger(row(), versions, x);
    expect(mismatch).toMatchObject({ outcome: "git_tag_mismatch", attempted: false });
    expect(mismatch.digest).toBeUndefined();
    x.gitTagCommit.mockResolvedValueOnce(null);
    expect(await checkFeedTrigger(row(), versions, x)).toMatchObject({ outcome: "git_tag_missing" });
    x.gitTagCommit.mockResolvedValueOnce("unavailable");
    expect(await checkFeedTrigger(row(), versions, x)).toMatchObject({ outcome: "github_unavailable" });
    expect(await checkFeedTrigger(row(), null, x)).toMatchObject({ outcome: "feed_unreadable" });
    expect(await checkFeedTrigger(row({ tagPattern: "9.*" }), versions, x)).toMatchObject({ outcome: "no_matching_tag" });
    expect(x.deploy).not.toHaveBeenCalled();
  });

  it("records gate refusals as attempted and survives a throwing deploy", async () => {
    const x = deps();
    x.deploy.mockResolvedValueOnce({ outcome: "deploy_approval_required" } as never);
    expect(await checkFeedTrigger(row(), versions, x)).toMatchObject({ outcome: "deploy_approval_required", digest: d("2"), attempted: true });
    x.deploy.mockRejectedValueOnce(new Error("boom"));
    expect(await checkFeedTrigger(row(), versions, x)).toMatchObject({ outcome: "deploy_failed", attempted: true });
    expect(describeFeedTriggerOutcome("not_built_by_ci")).toMatch(/CI/);
    expect(describeFeedTriggerOutcome(null)).toBe("Not checked yet");
    expect(describeFeedTriggerOutcome("ring_order_violation")).toBe("Refused: ring order violation");
  });
});

describe("runFeedTriggers", () => {
  it("reads each feed once per run and records every trigger", async () => {
    const recorded: string[] = [];
    const deps: FeedRunDeps = {
      dueTriggers: async () => [row(), row({ id: "t2", environmentId: "env2", lastDigest: null })],
      readFeed: vi.fn(async () => versions),
      builtFrom: async () => SHA_A,
      gitTagCommit: async () => ({ tag: "v1.2.0", commitSha: SHA_A }),
      deploy: async () => ({ outcome: "dispatched" }),
      record: async (t, r) => { recorded.push(`${t.id}:${r.outcome}`); },
      now: () => new Date("2026-12-03T12:00:00Z"),
    };
    expect(await runFeedTriggers(deps)).toEqual({ checked: 2, attempted: 1 });
    expect(deps.readFeed).toHaveBeenCalledTimes(1);
    expect(recorded).toEqual(["t1:dispatched", "t2:baseline"]);
  });
  it("never throws when storage fails", async () => {
    const deps = { dueTriggers: async () => { throw new Error("db"); } } as unknown as FeedRunDeps;
    expect(await runFeedTriggers(deps)).toEqual({ checked: 0, attempted: 0 });
  });
});
