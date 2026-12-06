import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { workerClaimsOk } from "../workerAuth.server";
import { RECURRING_JOBS, jobsByOwner } from "../../recurringWork";
import { automationSummary } from "../../automationLog";
import { escapeLinkedIn } from "../publishers.server";

describe("V19 AI worker identity", () => {
  const ok = { repository: "sahme209/visionxixlabs", ref: "refs/heads/main", job_workflow_ref: "sahme209/visionxixlabs/.github/workflows/v19-ai-worker.yml@refs/heads/main" };
  it("accepts only the worker workflow on main of V19's repository", () => {
    expect(workerClaimsOk(ok)).toBe(true);
    expect(workerClaimsOk({ ...ok, repository: "someone/fork" })).toBe(false);
    expect(workerClaimsOk({ ...ok, ref: "refs/heads/feature" })).toBe(false);
    expect(workerClaimsOk({ ...ok, job_workflow_ref: "sahme209/visionxixlabs/.github/workflows/test.yml@refs/heads/main" })).toBe(false);
    expect(workerClaimsOk({ ...ok, job_workflow_ref: "sahme209/visionxixlabs/.github/workflows/v19-ai-worker.yml@refs/pull/1/merge" })).toBe(false);
  });
});

describe("recurring work inventory", () => {
  it("has unique ids and every job in exactly one owner group", () => {
    expect(new Set(RECURRING_JOBS.map((j) => j.id)).size).toBe(RECURRING_JOBS.length);
    const g = jobsByOwner();
    expect(Object.values(g).flat()).toHaveLength(RECURRING_JOBS.length);
    expect(g.v19.map((j) => j.id)).toContain("social-posts");
  });
});

describe("marketing in the automation log", () => {
  it("describes posts without customer data and flags failures", () => {
    const now = new Date("2026-12-08T20:00:00Z");
    const s = automationSummary([
      { action: "marketing.post_published", createdAt: "2026-12-08T18:24:00Z", metadata: { channel: "linkedin", writer: "v19-ai" } },
      { action: "marketing.post_failed", createdAt: "2026-12-08T18:24:00Z", metadata: { channel: "x" } },
    ], now);
    expect(s.byArea.marketing).toEqual({ last7: 2, last30: 2, failed7: 1 });
    expect(s.entries.map((e) => e.text)).toContain("Posted on LinkedIn, written by V19 AI.");
  });
});

describe("LinkedIn text", () => {
  it("escapes the characters LinkedIn treats as markup", () => {
    expect(escapeLinkedIn("Start (free) @v19 #DevOps")).toBe("Start \\(free\\) \\@v19 #DevOps");
  });
});
