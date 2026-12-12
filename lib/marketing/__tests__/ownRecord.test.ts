import { describe, expect, it } from "vitest";
import { outcomeOf, shapeOwnRecord, summarizeOwnRecord, OWN_PUBLIC_REPOSITORY, type OwnDeployRow } from "../ownRecord";

const sha = "a".repeat(40);
function row(over: Partial<OwnDeployRow>): OwnDeployRow {
  return {
    id: "e1", repositoryFullName: OWN_PUBLIC_REPOSITORY, environmentName: "production", sourceCommitSha: sha,
    status: "completed", conclusion: "success",
    workflowUrl: `https://github.com/${OWN_PUBLIC_REPOSITORY}/actions/runs/1`, createdAt: new Date("2026-12-07T10:00:00Z"),
    ...over,
  };
}

describe("own release record", () => {
  it("maps outcomes", () => {
    expect(outcomeOf("completed", "success")).toBe("succeeded");
    expect(outcomeOf("completed", "timed_out")).toBe("failed");
    expect(outcomeOf("in_progress", null)).toBe("running");
    expect(outcomeOf("tracking_unavailable", null)).toBe("unknown");
  });

  it("shows only the public repository and keeps failed deploys", () => {
    const out = shapeOwnRecord(
      [row({ id: "a" }), row({ id: "b", repositoryFullName: "someone/private" }), row({ id: "c", conclusion: "failure" })],
      [],
    );
    expect(out).toHaveLength(2);
    expect(out.map((d) => d.outcome).sort()).toEqual(["failed", "succeeded"]);
  });

  it("counts distinct approvers and never exposes who they are", () => {
    const [d] = shapeOwnRecord([row({ id: "a" })], [
      { usedByExecutionId: "a", approvals: [{ userId: "u1", at: "x" }, { userId: "u1", at: "y" }, { userId: "u2", at: "z" }] },
    ]);
    expect(d.approvers).toBe(2);
    expect(JSON.stringify(d)).not.toContain("u1");
    expect(shapeOwnRecord([row({ id: "b" })], [])[0].approvers).toBeNull();
  });

  it("drops links that don't point at the public repository", () => {
    const [d] = shapeOwnRecord([row({ workflowUrl: "https://evil.example/runs/1", sourceCommitSha: "nope" })], []);
    expect(d.runUrl).toBeNull();
    expect(d.commit).toBeNull();
    expect(d.commitUrl).toBeNull();
  });

  it("summarizes", () => {
    const s = summarizeOwnRecord(shapeOwnRecord(
      [row({ id: "a" }), row({ id: "b", conclusion: "failure", environmentName: "staging" })],
      [{ usedByExecutionId: "a", approvals: [{ userId: "u1" }] }],
    ));
    expect(s).toEqual({ total: 2, succeeded: 1, failed: 1, approvedByPeople: 1, environments: ["production", "staging"] });
  });
});
