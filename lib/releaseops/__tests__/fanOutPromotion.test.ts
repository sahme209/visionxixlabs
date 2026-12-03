import { describe, expect, it } from "vitest";
import { choosePromotionSource } from "../fanOutPromotion";
import { fanOutStatus } from "../fanOutStatus";

const C = "c".repeat(40);
const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 10, m));
const names = new Map([["stage", "Staging"], ["p1", "Acme prod"], ["p2", "Globex prod"]]);
const policies = [
  { environmentId: "p1", branchPattern: "v*", priority: 1, requirePromotionFromEnvironmentId: "stage" },
  { environmentId: "p1", branchPattern: "*", priority: 2, requirePromotionFromEnvironmentId: null },
  { environmentId: "p2", branchPattern: "v*", priority: 1, requirePromotionFromEnvironmentId: "stage" },
];
const run = (id: string, environmentId: string, m: number, over: Record<string, unknown> = {}) => ({ id, environmentId, status: "completed", conclusion: "success", createdAt: at(m), sourceCommitSha: C, artifactDigest: null as string | null, ...over });

describe("promotion for fan-out (DP08c)", () => {
  it("promotes the most recent successful deployment of the same commit in the required environment, preferring one with a build digest", () => {
    const executions = [run("old", "stage", 1, { artifactDigest: "sha256:aa" }), run("newer-no-digest", "stage", 5), run("other-commit", "stage", 9, { sourceCommitSha: "d".repeat(40) }), run("failed", "stage", 10, { conclusion: "failure" })];
    expect(choosePromotionSource({ environmentId: "p1", sourceRef: "v1.4.0", commitSha: C, policies, executions, environmentNames: names })).toEqual({ fromEnvironmentId: "stage", fromEnvironmentName: "Staging", executionId: "old" });
    const withDigest = [...executions, run("newest", "stage", 7, { artifactDigest: "sha256:bb" })];
    expect(choosePromotionSource({ environmentId: "p1", sourceRef: "v1.4.0", commitSha: C, policies, executions: withDigest, environmentNames: names })?.executionId).toBe("newest");
  });

  it("uses the same policy matching as the deploy route: first enabled policy by priority whose pattern matches", () => {
    expect(choosePromotionSource({ environmentId: "p1", sourceRef: "main", commitSha: C, policies, executions: [], environmentNames: names })).toBeNull();
  });

  it("says which environment to deploy first when it hasn't run the commit", () => {
    expect(choosePromotionSource({ environmentId: "p2", sourceRef: "v1.4.0", commitSha: C, policies, executions: [], environmentNames: names })).toEqual({ fromEnvironmentId: "stage", fromEnvironmentName: "Staging", executionId: null });
  });

  it("marks a production ring waiting (not ready) with a clear message until the source environment ran the commit, then ready with the promotion", () => {
    const envs = [{ id: "stage", name: "Staging", tier: "stage", tags: [] }, { id: "p1", name: "Acme prod", tier: "prod", tags: ["tenant:acme", "ring:0"] }];
    const promotionFor = (executions: ReturnType<typeof run>[]) => (id: string) => choosePromotionSource({ environmentId: id, sourceRef: "v1.4.0", commitSha: C, policies, executions, environmentNames: names });
    const before = fanOutStatus({ environments: envs, selector: "tenant:*", executions: [], commitSha: C, promotionFor: promotionFor([]) });
    expect(before.ok && before.status.rings[0].environments[0]).toMatchObject({ state: "waiting", waitingFor: "promotion_source_missing", detail: expect.stringContaining("Deploy cccccccccccc to Staging successfully first") });
    expect(before.ok && before.status.nextRing).toBe("none");
    const staged = [run("s1", "stage", 1, { artifactDigest: "sha256:aa" })];
    const after = fanOutStatus({ environments: envs, selector: "tenant:*", executions: staged, commitSha: C, promotionFor: promotionFor(staged) });
    expect(after.ok && after.status.rings[0].environments[0]).toMatchObject({ state: "ready", promotion: { fromEnvironmentId: "stage", executionId: "s1" } });
  });
});
