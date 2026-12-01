import { describe, expect, it } from "vitest";
import {
  projectForgejoActionRun,
  projectForgejoCombinedStatus,
  projectForgejoPullRequest,
  projectForgejoRelease,
  projectForgejoRunStatus,
  type ForgejoActionRunPayload,
  type ForgejoPullRequestPayload,
} from "../providers/forgejoProjectors";

const CTX = { organizationId: "o", repositoryId: "repo_1" };

function makePr(over: Partial<ForgejoPullRequestPayload> = {}): ForgejoPullRequestPayload {
  return {
    number: 17,
    title: "Add retry banner",
    body: "Fixes AXIOM-1023 under CHG00012345.",
    state: "open",
    merged: false,
    head: { ref: "feat/retry", sha: "abc1234" },
    base: { ref: "main" },
    html_url: "https://git.example.test/acme/app/pulls/17",
    labels: [{ name: "PAY-9" }, { name: "INC00001234" }, { name: "ui" }],
    approvalsRequiredCount: 2,
    approvalsObservedCount: 1,
    headCombinedStatus: "pending",
    ...over,
  };
}

describe("projectForgejoPullRequest", () => {
  it("maps an open PR with stories, tickets and approvals", () => {
    const row = projectForgejoPullRequest(makePr(), CTX);
    expect(row).toMatchObject({
      organizationId: "o",
      repositoryId: "repo_1",
      number: 17,
      state: "open",
      sourceBranch: "feat/retry",
      targetBranch: "main",
      commitShaHead: "abc1234",
      mergedAt: null,
      approvalsRequiredCount: 2,
      approvalsObservedCount: 1,
      codeownersApproved: false,
      ciStatus: "pending",
    });
    expect(row.linkedStories.sort()).toEqual(["AXIOM-1023", "PAY-9"]);
    expect(row.linkedTickets.sort()).toEqual(["CHG00012345", "INC00001234"]);
  });

  it("treats merged=true or merged_at as merged even when state is closed", () => {
    expect(projectForgejoPullRequest(makePr({ state: "closed", merged: true }), CTX).state).toBe("merged");
    const viaTime = projectForgejoPullRequest(
      makePr({ state: "closed", merged: false, merged_at: "2026-12-01T00:00:00Z", merged_by: { login: "rev" } }),
      CTX,
    );
    expect(viaTime.state).toBe("merged");
    expect(viaTime.mergedByUserId).toBe("rev");
    expect(viaTime.mergedAt?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("maps an unmerged closed PR to closed", () => {
    expect(projectForgejoPullRequest(makePr({ state: "closed" }), CTX).state).toBe("closed");
  });

  it("defaults missing optional fields safely", () => {
    const row = projectForgejoPullRequest(
      makePr({ body: null, labels: undefined, approvalsRequiredCount: undefined,
        approvalsObservedCount: undefined, headCombinedStatus: undefined }),
      CTX,
    );
    expect(row.linkedStories).toEqual([]);
    expect(row.linkedTickets).toEqual([]);
    expect(row.approvalsRequiredCount).toBe(0);
    expect(row.ciStatus).toBe("not_run");
  });
});

describe("projectForgejoCombinedStatus", () => {
  it("never reports warning or pending as passing", () => {
    expect(projectForgejoCombinedStatus("success")).toBe("passing");
    expect(projectForgejoCombinedStatus("failure")).toBe("failing");
    expect(projectForgejoCombinedStatus("error")).toBe("failing");
    expect(projectForgejoCombinedStatus("warning")).toBe("pending");
    expect(projectForgejoCombinedStatus("pending")).toBe("pending");
    expect(projectForgejoCombinedStatus(null)).toBe("not_run");
  });
});

describe("projectForgejoRelease", () => {
  it("maps a release with a resolved commit SHA", () => {
    const row = projectForgejoRelease(
      {
        tag_name: "v1.4.0",
        commitSha: "deadbeefcafe",
        created_at: "2026-11-30T10:00:00Z",
        published_at: "2026-11-30T11:00:00Z",
        body: "Notes",
        author: { login: "releaser" },
        prListSincePrevious: ["17", "18"],
      },
      CTX,
    );
    expect(row).toMatchObject({
      tagName: "v1.4.0",
      commitSha: "deadbeefcafe",
      taggerUserId: "releaser",
      prListJson: ["17", "18"],
      commitListJson: null,
      notes: "Notes",
    });
    expect(row.createdAt.toISOString()).toBe("2026-11-30T11:00:00.000Z");
  });

  it("refuses a branch name in place of a commit SHA", () => {
    expect(() => projectForgejoRelease({ tag_name: "v1", commitSha: "main" }, CTX)).toThrow(/resolved commit SHA/);
  });
});

describe("projectForgejoActionRun", () => {
  function makeRun(over: Partial<ForgejoActionRunPayload> = {}): ForgejoActionRunPayload {
    return {
      id: 901,
      path: ".forgejo/workflows/deploy.yml",
      name: "Deploy production",
      head_sha: "abc1234",
      head_branch: "main",
      status: "success",
      started_at: "2026-12-01T01:00:00Z",
      completed_at: "2026-12-01T01:05:00Z",
      html_url: "https://git.example.test/acme/app/actions/runs/901",
      ...over,
    };
  }

  it("maps a finished deploy run", () => {
    const row = projectForgejoActionRun(makeRun(), CTX);
    expect(row).toMatchObject({
      externalRunId: "901",
      workflowName: "Deploy production",
      status: "completed",
      conclusion: "success",
      runKind: "deploy",
      commitSha: "abc1234",
      ref: "main",
    });
  });

  it("falls back to the workflow path when the run has no name", () => {
    expect(projectForgejoActionRun(makeRun({ name: "  " }), CTX).workflowName).toBe(".forgejo/workflows/deploy.yml");
  });

  it("never treats unknown, waiting or blocked runs as finished", () => {
    for (const s of ["unknown", "waiting", "blocked", "queued"] as const) {
      expect(projectForgejoRunStatus(s)).toEqual(["queued", null]);
    }
    expect(projectForgejoRunStatus("running")).toEqual(["in_progress", null]);
    expect(projectForgejoRunStatus("failure")).toEqual(["completed", "failure"]);
    expect(projectForgejoRunStatus("cancelled")).toEqual(["completed", "cancelled"]);
    expect(projectForgejoRunStatus("skipped")).toEqual(["completed", "skipped"]);
  });
});
